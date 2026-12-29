import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { Composio } from '@composio/core';

const APP_ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.DESKTOP_DATA_DIR?.trim() || process.cwd());

// Load .env from standard server cwd plus desktop app locations without overriding OS env vars.
const envCandidates = Array.from(
  new Set([
    path.resolve(process.cwd(), '.env'),
    ...(process.env.DESKTOP_ENV_DIR?.trim()
      ? [path.resolve(process.env.DESKTOP_ENV_DIR.trim(), '.env')]
      : []),
    ...(process.env.DESKTOP_DATA_DIR?.trim()
      ? [path.resolve(process.env.DESKTOP_DATA_DIR.trim(), '.env')]
      : []),
  ])
);
for (const envPath of envCandidates) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));

// Basic safe headers without blocking AI Studio iframe embedding
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---------------------------------------------------------------------------
// SSRF validation helpers
// ---------------------------------------------------------------------------

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.toLowerCase();
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      const v4 = ip.slice(7);
      if (net.isIPv4(v4)) return isPrivateIpv4(v4);
    }
    if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('ff')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not permitted.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    throw new Error('Connections to local or internal hosts are blocked.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Connections to private or loopback IP addresses are blocked.');
    }
    return parsed;
  }

  let records: { address: string }[];
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve host "${host}".`);
  }
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error('Target host resolves to a private or restricted IP address.');
  }

  return parsed;
}

function sanitizeHeaders(input: unknown): Record<string, string> {
  const blocked = new Set([
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'keep-alive',
    'proxy-authorization',
    'proxy-connection',
    'te',
    'trailer',
    'upgrade',
  ]);
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = String(k).trim();
    if (!key || blocked.has(key.toLowerCase())) continue;
    if (!/^[a-zA-Z0-9-]+$/.test(key)) continue;
    out[key] = String(v ?? '').slice(0, 4096);
  }
  return out;
}

async function safeFetchPublic(
  rawUrl: string,
  init: RequestInit,
  maxBytes = 2 * 1024 * 1024
): Promise<{ response: globalThis.Response; finalUrl: string; text: string }> {
  let currentUrl = rawUrl;
  let hops = 0;

  while (hops <= 3) {
    const parsed = await assertSafePublicUrl(currentUrl);
    const response = await fetch(parsed.toString(), {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) break;
      currentUrl = new URL(location, parsed).toString();
      hops += 1;
      continue;
    }

    const reader = response.body?.getReader();
    let total = 0;
    const chunks: Uint8Array[] = [];
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      }
    }
    const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    return {
      response,
      finalUrl: parsed.toString(),
      text: merged.toString('utf8'),
    };
  }
  throw new Error('Too many redirects.');
}

// ---------------------------------------------------------------------------
// OpenRouter live free-model cache
// ---------------------------------------------------------------------------

interface CachedModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  bestFor: string;
  contextLength: number;
  maxCompletionTokens: number;
  modality: string;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  promptPrice: string;
  completionPrice: string;
  created: number;
  rank: number;
  customGateway?: boolean;
  freeAiGateway?: boolean;
  apinexGateway?: boolean;
  pollinationsGateway?: boolean;
  experientialGateway?: boolean;
}

let modelCache: { fetchedAt: number; models: CachedModel[] } | null = null;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

const TOP_FREE_IDS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'openrouter/free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'z-ai/glm-5.3:free',
  'prime-intellect/intellect-4:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'particle-ai/particle-1:free',
  'liquid/lfm-3-1.7b:free',
];

const MODEL_BEST_FOR: Record<string, string> = {
  'nvidia/nemotron-3-ultra-550b-a55b:free': 'Deep reasoning, system architecture & complex coding',
  'openrouter/free': 'Auto-picks an available free model matching your tools',
  'z-ai/glm-5.3:free': 'Long-context research, agentic tool calling & synthesis',
  'nvidia/nemotron-3.5-super-vl:free': 'UI screenshots, diagrams, video & multimodal coding',
  'prime-intellect/intellect-4:free': 'Hard math, formal logic & extended reasoning chains',
  'google/gemma-4-31b-it:free': 'Balanced everyday coding, writing & vision chat',
  'nvidia/nemotron-3.5-lightning:free': 'Fast replies, quick refactors & terminal workflows',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free': 'Reasoning with audio, image & text inputs',
  'google/gemma-4-26b-a4b-it:free': 'Lightweight MoE speed, summaries & quick tool calls',
  'particle-ai/particle-1:free': 'Vision analysis & structured tool-calling tasks',
  'liquid/lfm-3-1.7b:free': 'Compact extraction, tagging & quick lookups',
};

function inferBestFor(m: {
  id: string;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  contextLength: number;
}): string {
  if (MODEL_BEST_FOR[m.id]) return MODEL_BEST_FOR[m.id];
  const idLower = m.id.toLowerCase();
  if (/lyria/i.test(idLower)) return 'AI music & audio composition';
  if (/safety|guard|moderat/i.test(idLower)) return 'Safety checks & content moderation';
  if (/toolcall|function/i.test(idLower)) return 'Structured JSON & tool calling';
  if (/code|coder|devstral|starcoder/i.test(idLower)) return 'Code generation, debugging & refactoring';
  if (m.supportsReasoning && m.supportsVision) return 'Multimodal reasoning & visual problem solving';
  if (m.supportsReasoning && m.supportsTools) return 'Step-by-step reasoning & tool-assisted workflows';
  if (m.supportsReasoning) return 'Logic, planning & multi-step reasoning';
  if (m.supportsVision && m.supportsTools) return 'Image understanding & tool calling';
  if (m.supportsVision) return 'Image & diagram understanding';
  if (m.contextLength >= 500000 && m.supportsTools) return 'Large codebase & document analysis with tools';
  if (m.contextLength >= 500000) return 'Long documents & large codebase context';
  if (m.supportsTools) return 'Everyday chat, writing & tool calling';
  return 'General chat, drafting & summarization';
}

const CURATED_ROUTER_FALLBACK: CachedModel = {
  id: 'openrouter/free',
  name: 'Free Models Router',
  provider: 'openrouter',
  description:
    'Automatically routes each request to an available zero-cost OpenRouter model matching required capabilities such as tool calling or vision.',
  bestFor: MODEL_BEST_FOR['openrouter/free'],
  contextLength: 200000,
  maxCompletionTokens: 16384,
  modality: 'text+image->text',
  supportsTools: true,
  supportsVision: true,
  supportsReasoning: true,
  promptPrice: '0',
  completionPrice: '0',
  created: Math.floor(Date.now() / 1000),
  rank: 990,
};

const PREFERRED_FAMILIES = [
  'nvidia/nemotron-3-ultra',
  'nvidia/nemotron-3.5',
  'google/gemma-4',
  'deepseek',
  'qwen',
  'meta-llama',
  'google/gemma',
  'mistralai',
  'nvidia',
  'openai/gpt-oss',
  'moonshotai',
  'z-ai',
  'allenai',
];

function scoreModelForRanking(m: Omit<CachedModel, 'rank'>): number {
  const pinnedIdx = TOP_FREE_IDS.indexOf(m.id);
  if (pinnedIdx !== -1) {
    return 1000 - pinnedIdx * 10;
  }
  let score = 0;
  const idLower = m.id.toLowerCase();
  if (m.supportsTools) score += 30;
  if (m.supportsReasoning) score += 20;
  if (m.supportsVision) score += 10;
  score += Math.min(40, Math.log2(Math.max(1024, m.contextLength)) * 2.2);
  const famIndex = PREFERRED_FAMILIES.findIndex((p) => idLower.includes(p));
  if (famIndex !== -1) {
    score += 35 - famIndex * 2;
  }
  // Prefer newer models slightly
  const ageDays = Math.max(0, (Date.now() / 1000 - m.created) / 86400);
  if (ageDays < 180) score += 15;
  else if (ageDays < 365) score += 8;
  return score;
}

function isFreeModelId(id: string, cached?: CachedModel[]): boolean {
  const trimmed = id.trim();
  if (trimmed === 'openrouter/free' || trimmed.endsWith(':free')) return true;
  if (cached) {
    const found = cached.find((m) => m.id === trimmed);
    if (found && Number(found.promptPrice) === 0 && Number(found.completionPrice) === 0) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Optional custom OpenAI-compatible gateway (configured via Settings -> Secrets)
// ---------------------------------------------------------------------------

const DEFAULT_CUSTOM_REEL_MODELS = ['claude-fable-5.2', 'gpt-6.2-astra', 'glm-5.4'];

const CUSTOM_MODEL_LABELS: Record<string, { name: string; bestFor: string }> = {
  'claude-fable-5.2': {
    name: 'Claude Fable 5.2',
    bestFor: 'Third-party gateway model (experiment only — do not send private data)',
  },
  'gpt-6.2-astra': {
    name: 'GPT-6.2 Astra',
    bestFor: 'Third-party gateway model (experiment only — do not send private data)',
  },
  'glm-5.4': {
    name: 'GLM 5.4',
    bestFor: 'Third-party gateway model (experiment only — do not send private data)',
  },
};

let customModelCache: { fetchedAt: number; baseUrl: string; models: CachedModel[] } | null = null;

function normalizeCustomBaseUrl(raw: string): { baseUrl: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { baseUrl: null };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { baseUrl: null, error: 'CUSTOM_LLM_BASE_URL must be a valid HTTPS URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { baseUrl: null, error: 'CUSTOM_LLM_BASE_URL must use https://.' };
  }
  if (parsed.username || parsed.password) {
    return { baseUrl: null, error: 'Embedded credentials in CUSTOM_LLM_BASE_URL are not permitted.' };
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/(chat\/completions|models)$/i, '');
  if (!pathname || pathname === '/') {
    pathname = '/v1';
  }
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return { baseUrl: parsed.toString().replace(/\/+$/, '') };
}

function getCustomGatewayConfig(): {
  configured: boolean;
  apiKey: string;
  baseUrl: string | null;
  error?: string;
  configuredModels: string[];
} {
  const apiKey = (process.env.CUSTOM_LLM_API_KEY || '').trim();
  const rawBaseUrl = (process.env.CUSTOM_LLM_BASE_URL || '').trim();
  const rawModels = (process.env.CUSTOM_LLM_MODELS || '').trim();
  const configuredModels = rawModels
    ? Array.from(
        new Set(
          rawModels
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        )
      )
    : [];

  if (!apiKey || !rawBaseUrl) {
    return { configured: false, apiKey: '', baseUrl: null, configuredModels };
  }
  const normalized = normalizeCustomBaseUrl(rawBaseUrl);
  if (!normalized.baseUrl) {
    return {
      configured: false,
      apiKey: '',
      baseUrl: null,
      error: normalized.error,
      configuredModels,
    };
  }
  return {
    configured: true,
    apiKey,
    baseUrl: normalized.baseUrl,
    configuredModels,
  };
}

function inferMakerFromModelId(modelId: string): string {
  const slug = modelId.trim().toLowerCase().replace(/^[^/]+\//, '');
  if (slug.startsWith('aion')) return 'experiential';
  if (slug.startsWith('claude') || slug.startsWith('fable')) return 'anthropic';
  if (slug.startsWith('gpt') || slug.startsWith('astra') || /^(o1|o3|o4)\b/.test(slug)) return 'openai';
  if (slug.startsWith('glm') || slug.startsWith('chatglm')) return 'z-ai';
  if (slug.startsWith('gemini') || slug.startsWith('gemma')) return 'google';
  if (slug.startsWith('deepseek')) return 'deepseek';
  if (slug.startsWith('kimi') || /^k[23](\.|$|-)/.test(slug)) return 'moonshotai';
  if (slug.startsWith('minimax')) return 'minimax';
  if (slug.startsWith('qwen')) return 'qwen';
  if (slug.startsWith('grok')) return 'x-ai';
  if (slug.startsWith('llama') || slug.startsWith('muse')) return 'meta';
  if (
    slug.startsWith('mistral') ||
    slug.startsWith('mixtral') ||
    slug.startsWith('devstral') ||
    slug.startsWith('codestral')
  ) {
    return 'mistralai';
  }
  if (slug.startsWith('nemotron')) return 'nvidia';
  if (slug.startsWith('hy4') || slug.startsWith('hy-') || slug.startsWith('hunyuan')) return 'tencent';
  if (slug.startsWith('mimo')) return 'xiaomi';
  if (slug.startsWith('drex')) return 'nace';
  if (slug.startsWith('beam')) return 'beam';
  return 'custom';
}

function formatCustomModelName(id: string): string {
  const preset = CUSTOM_MODEL_LABELS[id.toLowerCase()];
  if (preset) return preset.name;
  const tail = (id.includes('/') ? id.split('/').pop() || id : id)
    .replace(/^qwen(\d)/i, 'qwen-$1');
  const wordMap: Record<string, string> = {
    gpt: 'GPT',
    glm: 'GLM',
    llm: 'LLM',
    api: 'API',
    vl: 'VL',
    pro: 'Pro',
    deepseek: 'DeepSeek',
    minimax: 'MiniMax',
    openai: 'OpenAI',
    qwen: 'Qwen',
  };
  return tail
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const low = part.toLowerCase();
      if (wordMap[low]) return wordMap[low];
      if (/^\d/.test(part)) return part;
      return part[0].toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function buildCustomCachedModel(
  id: string,
  index: number,
  raw?: Record<string, unknown>
): CachedModel {
  const preset = CUSTOM_MODEL_LABELS[id.toLowerCase()];
  const contextLength = Number(raw?.context_length ?? raw?.contextLength ?? 128000);
  const maxCompletionTokens = Number(raw?.max_completion_tokens ?? raw?.max_tokens ?? 8192);
  const lower = id.toLowerCase();
  return {
    id,
    name: formatCustomModelName(id),
    provider: inferMakerFromModelId(id),
    description: 'Configured via custom OpenAI-compatible gateway.',
    bestFor:
      preset?.bestFor || 'Third-party gateway model (experiment only — do not send private data)',
    contextLength: Number.isFinite(contextLength) && contextLength > 0 ? contextLength : 128000,
    maxCompletionTokens:
      Number.isFinite(maxCompletionTokens) && maxCompletionTokens > 0 ? maxCompletionTokens : 8192,
    modality: lower.includes('vision') || lower.includes('vl') ? 'text+image->text' : 'text->text',
    supportsTools: true,
    supportsVision: lower.includes('vision') || lower.includes('vl'),
    supportsReasoning: /claude|gpt|glm|deepseek|o1|o3|o4|reasoning/.test(lower),
    promptPrice: '0',
    completionPrice: '0',
    created: Number(raw?.created ?? Math.floor(Date.now() / 1000)) || Math.floor(Date.now() / 1000),
    rank: 10000 - index,
    customGateway: true,
  };
}

async function resolveCustomGatewayModelId(id: string): Promise<string | null> {
  const cfg = getCustomGatewayConfig();
  if (!cfg.configured || !cfg.baseUrl) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (customModelCache && customModelCache.baseUrl === cfg.baseUrl) {
    const cached = customModelCache.models.find((m) => m.id.toLowerCase() === lower);
    if (cached) return cached.id;
  }

  const configuredMatch = cfg.configuredModels.find((m) => m.toLowerCase() === lower);
  if (configuredMatch) {
    if (customModelCache && customModelCache.baseUrl === cfg.baseUrl) {
      const canonical = customModelCache.models.find((m) => m.id.toLowerCase() === lower);
      if (canonical) return canonical.id;
    }
    return configuredMatch;
  }

  const reelMatch = DEFAULT_CUSTOM_REEL_MODELS.find((m) => m.toLowerCase() === lower);
  if (reelMatch) return reelMatch;

  // Cold-start safety: refresh /models cache if missing or stale before rejecting
  if (
    !customModelCache ||
    customModelCache.baseUrl !== cfg.baseUrl ||
    Date.now() - customModelCache.fetchedAt >= MODEL_CACHE_TTL_MS
  ) {
    const discovered = await fetchCustomGatewayModels(false).catch(() => []);
    const found = discovered.find((m) => m.id.toLowerCase() === lower);
    if (found) return found.id;
  }

  return null;
}

async function fetchCustomGatewayModels(force = false): Promise<CachedModel[]> {
  const cfg = getCustomGatewayConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    customModelCache = null;
    return [];
  }
  if (
    !force &&
    customModelCache &&
    customModelCache.baseUrl === cfg.baseUrl &&
    Date.now() - customModelCache.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return customModelCache.models;
  }

  const fallbackIds =
    cfg.configuredModels.length > 0 ? cfg.configuredModels : DEFAULT_CUSTOM_REEL_MODELS;
  let models: CachedModel[] = [];

  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const res = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        data?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(payload?.data) ? payload.data : [];
      const byId = new Map<string, Record<string, unknown>>();
      for (const item of items) {
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (id) byId.set(id, item);
      }

      if (byId.size > 0) {
        const lowerToCanonical = new Map<string, string>();
        for (const id of byId.keys()) {
          lowerToCanonical.set(id.toLowerCase(), id);
        }
        const pinnedCanonical = cfg.configuredModels.map(
          (id) => lowerToCanonical.get(id.toLowerCase()) || id
        );
        const orderedIds: string[] = [];
        const seenLower = new Set<string>();
        for (const id of [
          ...pinnedCanonical,
          ...DEFAULT_CUSTOM_REEL_MODELS.filter((id) => lowerToCanonical.has(id.toLowerCase())).map(
            (id) => lowerToCanonical.get(id.toLowerCase()) || id
          ),
          ...Array.from(byId.keys()),
        ]) {
          const low = id.toLowerCase();
          if (seenLower.has(low)) continue;
          seenLower.add(low);
          orderedIds.push(id);
        }
        models = orderedIds.slice(0, 100).map((id, idx) =>
          buildCustomCachedModel(id, idx, byId.get(id))
        );
      } else if (cfg.configuredModels.length > 0) {
        models = cfg.configuredModels.map((id, idx) =>
          buildCustomCachedModel(id, idx)
        );
      }
    }
  } catch {
    // Preserve previous live cache on transient failure before falling back
    if (
      customModelCache &&
      customModelCache.baseUrl === cfg.baseUrl &&
      customModelCache.models.length > fallbackIds.length
    ) {
      return customModelCache.models;
    }
  }

  if (!models.length) {
    models = fallbackIds.map((id, idx) => buildCustomCachedModel(id, idx));
  }

  customModelCache = {
    fetchedAt: Date.now(),
    baseUrl: cfg.baseUrl,
    models,
  };
  return models;
}

const DEFAULT_FREEAI_BASE_URL = 'https://www.freeai.com/api/v1';
let freeAiModelCache: { fetchedAt: number; baseUrl: string; models: CachedModel[] } | null = null;

function getFreeAiConfig(): {
  configured: boolean;
  apiKey: string;
  baseUrl: string | null;
  error?: string;
  configuredModels: string[];
} {
  const stored = loadCustomStoredKeys().find(
    (k) => (k.provider === 'freeai' || k.apiKey.startsWith('fai_')) && k.status === 'active'
  );
  let apiKey = (
    process.env.FREEAI_API_KEY ||
    process.env['Free-ai-api'] ||
    process.env['free-ai-api'] ||
    process.env.FREE_AI_API_KEY ||
    stored?.apiKey ||
    ''
  ).trim();

  if (!apiKey) {
    for (const [k, v] of Object.entries(process.env)) {
      if ((v && typeof v === 'string' && v.startsWith('fai_')) || (/free.?ai/i.test(k) && v)) {
        apiKey = String(v).trim();
        break;
      }
    }
  }

  const rawBaseUrl = (
    process.env.FREEAI_BASE_URL ||
    stored?.baseUrl ||
    DEFAULT_FREEAI_BASE_URL
  ).trim();
  const rawModels = (process.env.FREEAI_MODELS || '').trim();
  const configuredModels = rawModels
    ? Array.from(
        new Set(
          rawModels
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        )
      )
    : [];

  if (!apiKey) {
    return { configured: false, apiKey: '', baseUrl: null, configuredModels };
  }
  const normalized = normalizeCustomBaseUrl(rawBaseUrl);
  if (!normalized.baseUrl) {
    return {
      configured: false,
      apiKey: '',
      baseUrl: null,
      error: normalized.error?.replace('CUSTOM_LLM_BASE_URL', 'FREEAI_BASE_URL'),
      configuredModels,
    };
  }
  return {
    configured: true,
    apiKey,
    baseUrl: normalized.baseUrl,
    configuredModels,
  };
}

const FREEAI_MODEL_LABELS: Record<
  string,
  {
    name: string;
    provider: string;
    bestFor: string;
    supportsReasoning?: boolean;
    supportsTools?: boolean;
  }
> = {
  'auto/coding:free': {
    name: 'FreeAI Auto Coding',
    provider: 'freeai',
    bestFor: 'Auto-routed free model optimized for coding, tests, and debugging',
    supportsReasoning: true,
    supportsTools: true,
  },
  'auto/chat:free': {
    name: 'FreeAI Auto Chat',
    provider: 'freeai',
    bestFor: 'Auto-routed free model optimized for fast everyday chat',
    supportsReasoning: true,
    supportsTools: true,
  },
  'auto/reasoning:free': {
    name: 'FreeAI Auto Reasoning',
    provider: 'freeai',
    bestFor: 'Auto-routed free model optimized for deeper multi-step reasoning',
    supportsReasoning: true,
    supportsTools: true,
  },
  'cheaperinference/nemotron-3.5-lightning-free': {
    name: 'Nemotron 3.5 Lightning (FreeAI)',
    provider: 'nvidia',
    bestFor: 'Fast 1M-context reasoning & chat model via FreeAI',
    supportsReasoning: true,
    supportsTools: true,
  },
  'cheaperinference/glyph-cluster': {
    name: 'Glyph Cluster (FreeAI)',
    provider: 'glyph',
    bestFor: '256k-context general chat model via FreeAI',
    supportsTools: true,
  },
  'cheaperinference/beam-contributor': {
    name: 'Beam Contributor (FreeAI)',
    provider: 'beam',
    bestFor: '1M-context long-window chat model via FreeAI',
    supportsTools: true,
  },
  'cheaperinference/flint-v1.1': {
    name: 'Flint v1.1 (FreeAI)',
    provider: 'recursive',
    bestFor: 'Fast 262k-context chat model via FreeAI',
    supportsTools: true,
  },
  'cheaperinference/toolcall': {
    name: 'Toolcall (FreeAI)',
    provider: 'scaledown',
    bestFor: 'Specialized tool-calling model (requires function tools & non-streaming)',
    supportsTools: true,
  },
};

function inferFreeAiProvider(cleanId: string): string {
  const lower = cleanId.toLowerCase();
  if (FREEAI_MODEL_LABELS[lower]) return FREEAI_MODEL_LABELS[lower].provider;
  if (lower.startsWith('auto/')) return 'freeai';
  if (lower.includes('flint')) return 'recursive';
  if (lower.includes('toolcall')) return 'scaledown';
  if (lower.includes('glyph')) return 'glyph';
  if (lower.includes('beam')) return 'beam';
  const inferred = inferMakerFromModelId(cleanId);
  return inferred === 'custom' ? 'freeai' : inferred;
}

function formatFreeAiModelName(cleanId: string): string {
  const preset = FREEAI_MODEL_LABELS[cleanId.toLowerCase()];
  if (preset) return preset.name;
  const normalized = cleanId.replace(/:free$/i, '').replace(/-free$/i, '');
  if (/^auto\//i.test(normalized)) {
    const task = normalized.slice(5).replace(/[-_]+/g, ' ');
    return `FreeAI Auto ${task.replace(/\b\w/g, (c) => c.toUpperCase())}`;
  }
  return `${formatCustomModelName(normalized)} (FreeAI)`;
}

function buildFreeAiCachedModel(
  rawId: string,
  index: number,
  raw?: Record<string, unknown>
): CachedModel {
  const cleanId = rawId.trim().replace(/^freeai\//i, '');
  const preset = FREEAI_MODEL_LABELS[cleanId.toLowerCase()];
  const contextLength = Number(raw?.context_length ?? raw?.contextLength ?? 128000);
  const maxCompletionTokens = Number(raw?.max_completion_tokens ?? raw?.max_tokens ?? 8192);
  const lower = cleanId.toLowerCase();
  return {
    id: `freeai/${cleanId}`,
    name: formatFreeAiModelName(cleanId),
    provider: inferFreeAiProvider(cleanId),
    description: 'Configured via FreeAI OpenAI-compatible gateway.',
    bestFor: preset?.bestFor || 'FreeAI API model',
    contextLength: Number.isFinite(contextLength) && contextLength > 0 ? contextLength : 128000,
    maxCompletionTokens:
      Number.isFinite(maxCompletionTokens) && maxCompletionTokens > 0 ? maxCompletionTokens : 8192,
    modality: lower.includes('vision') || lower.includes('vl') ? 'text+image->text' : 'text->text',
    supportsTools: preset?.supportsTools ?? true,
    supportsVision: lower.includes('vision') || lower.includes('vl'),
    supportsReasoning:
      preset?.supportsReasoning ??
      /claude|gpt|glm|deepseek|o1|o3|o4|qwen|nemotron|reasoning/.test(lower),
    promptPrice: '0',
    completionPrice: '0',
    created: Number(raw?.created ?? Math.floor(Date.now() / 1000)) || Math.floor(Date.now() / 1000),
    rank: 9500 - index,
    customGateway: true,
    freeAiGateway: true,
  };
}

async function resolveFreeAiModelId(id: string): Promise<string | null> {
  const cfg = getFreeAiConfig();
  if (!cfg.configured || !cfg.baseUrl) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  const hasPrefix = /^freeai\//i.test(trimmed);
  const stripped = trimmed.replace(/^freeai\//i, '');
  const lower = stripped.toLowerCase();

  if (freeAiModelCache && freeAiModelCache.baseUrl === cfg.baseUrl) {
    const cached = freeAiModelCache.models.find(
      (m) => m.id.replace(/^freeai\//i, '').toLowerCase() === lower
    );
    if (cached) return cached.id.replace(/^freeai\//i, '');
  }

  const configuredMatch = cfg.configuredModels.find(
    (m) => m.replace(/^freeai\//i, '').toLowerCase() === lower
  );
  if (configuredMatch) return configuredMatch.replace(/^freeai\//i, '');

  if (
    !freeAiModelCache ||
    freeAiModelCache.baseUrl !== cfg.baseUrl ||
    Date.now() - freeAiModelCache.fetchedAt >= MODEL_CACHE_TTL_MS
  ) {
    const discovered = await fetchFreeAiModels(false).catch(() => []);
    const found = discovered.find(
      (m) => m.id.replace(/^freeai\//i, '').toLowerCase() === lower
    );
    if (found) return found.id.replace(/^freeai\//i, '');
  }

  // If the caller explicitly prefixed with freeai/, allow forwarding to FreeAI so users can test any model ID
  if (hasPrefix && stripped) return stripped;
  return null;
}

async function fetchFreeAiModels(force = false): Promise<CachedModel[]> {
  const cfg = getFreeAiConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    freeAiModelCache = null;
    return [];
  }
  if (
    !force &&
    freeAiModelCache &&
    freeAiModelCache.baseUrl === cfg.baseUrl &&
    Date.now() - freeAiModelCache.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return freeAiModelCache.models;
  }

  let models: CachedModel[] = [];
  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const res = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        data?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(payload?.data) ? payload.data : [];
      const byId = new Map<string, Record<string, unknown>>();
      for (const item of items) {
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (id) byId.set(id, item);
      }
      if (byId.size > 0) {
        const lowerToCanonical = new Map<string, string>();
        for (const id of byId.keys()) lowerToCanonical.set(id.toLowerCase(), id);
        const orderedIds: string[] = [];
        const seenLower = new Set<string>();
        for (const id of [
          ...cfg.configuredModels.map((m) => lowerToCanonical.get(m.toLowerCase()) || m),
          ...Array.from(byId.keys()),
        ]) {
          const low = id.toLowerCase();
          if (seenLower.has(low)) continue;
          seenLower.add(low);
          orderedIds.push(id);
        }
        models = orderedIds.slice(0, 100).map((id, idx) =>
          buildFreeAiCachedModel(id, idx, byId.get(id))
        );
      } else if (cfg.configuredModels.length > 0) {
        models = cfg.configuredModels.map((id, idx) => buildFreeAiCachedModel(id, idx));
      }
    }
  } catch {
    if (
      freeAiModelCache &&
      freeAiModelCache.baseUrl === cfg.baseUrl &&
      freeAiModelCache.models.length > 0
    ) {
      return freeAiModelCache.models;
    }
  }

  if (!models.length && cfg.configuredModels.length > 0) {
    models = cfg.configuredModels.map((id, idx) => buildFreeAiCachedModel(id, idx));
  }

  freeAiModelCache = {
    fetchedAt: Date.now(),
    baseUrl: cfg.baseUrl,
    models,
  };
  return models;
}

// ---------------------------------------------------------------------------
// APInex OpenAI-compatible gateway (APINEX_API_KEY -> https://api.apinex.bond/v1)
// ---------------------------------------------------------------------------

const DEFAULT_APINEX_BASE_URL = 'https://api.apinex.bond/v1';
const DEFAULT_APINEX_MODELS = [
  'free/gemini-3.8-flash',
  'free/deepseek-v4-flash',
  'free/glm-5.3-flash',
];
let apinexModelCache: { fetchedAt: number; baseUrl: string; models: CachedModel[] } | null = null;

function getApinexConfig(): {
  configured: boolean;
  apiKey: string;
  baseUrl: string | null;
  error?: string;
  configuredModels: string[];
} {
  const stored = loadCustomStoredKeys().find(
    (k) => (k.provider === 'apinex' || k.apiKey.startsWith('sk-apx')) && k.status === 'active'
  );
  let apiKey = (
    process.env.APINEX_API_KEY ||
    process.env.Apinex ||
    process.env.apinex ||
    stored?.apiKey ||
    ''
  ).trim();

  if (!apiKey) {
    for (const [k, v] of Object.entries(process.env)) {
      if ((v && typeof v === 'string' && v.startsWith('sk-apx')) || (/apinex/i.test(k) && v)) {
        apiKey = String(v).trim();
        break;
      }
    }
  }

  const rawBaseUrl = (
    process.env.APINEX_BASE_URL ||
    stored?.baseUrl ||
    DEFAULT_APINEX_BASE_URL
  ).trim();
  const rawModels = (process.env.APINEX_MODELS || '').trim();
  const configuredModels = rawModels
    ? Array.from(new Set(rawModels.split(',').map((m) => m.trim()).filter(Boolean)))
    : [];

  if (!apiKey) {
    return { configured: false, apiKey: '', baseUrl: null, configuredModels };
  }
  const normalized = normalizeCustomBaseUrl(rawBaseUrl);
  if (!normalized.baseUrl) {
    return {
      configured: false,
      apiKey: '',
      baseUrl: null,
      error: normalized.error?.replace('CUSTOM_LLM_BASE_URL', 'APINEX_BASE_URL'),
      configuredModels,
    };
  }
  return {
    configured: true,
    apiKey,
    baseUrl: normalized.baseUrl,
    configuredModels,
  };
}

function buildApinexCachedModel(
  rawId: string,
  index: number,
  raw?: Record<string, unknown>
): CachedModel {
  const cleanId = rawId.trim().replace(/^apinex\//i, '');
  const contextLength = Number(raw?.context_length ?? raw?.contextLength ?? 128000);
  const maxCompletionTokens = Number(raw?.max_completion_tokens ?? raw?.max_tokens ?? 16384);
  const lower = cleanId.toLowerCase();
  const inferred = inferMakerFromModelId(cleanId.replace(/^free\//i, ''));
  return {
    id: `apinex/${cleanId}`,
    name: `${formatCustomModelName(cleanId.replace(/^free\//i, ''))} (APInex)`,
    provider: inferred === 'custom' ? 'apinex' : inferred,
    description: 'Served via APInex API (APINEX_API_KEY).',
    bestFor: 'APInex unified gateway model',
    contextLength: Number.isFinite(contextLength) && contextLength > 0 ? contextLength : 128000,
    maxCompletionTokens:
      Number.isFinite(maxCompletionTokens) && maxCompletionTokens > 0 ? maxCompletionTokens : 16384,
    modality: lower.includes('vision') || lower.includes('vl') || lower.includes('gemini') ? 'text+image->text' : 'text->text',
    supportsTools: true,
    supportsVision: lower.includes('vision') || lower.includes('vl') || lower.includes('gemini'),
    supportsReasoning: /claude|gpt|glm|deepseek|gemini|o1|o3|o4|qwen|kimi|reason/i.test(lower),
    promptPrice: '0',
    completionPrice: '0',
    created: Number(raw?.created ?? Math.floor(Date.now() / 1000)) || Math.floor(Date.now() / 1000),
    rank: 9600 - index,
    customGateway: true,
    apinexGateway: true,
  };
}

async function resolveApinexModelId(id: string): Promise<string | null> {
  const cfg = getApinexConfig();
  if (!cfg.configured || !cfg.baseUrl) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  const hasPrefix = /^apinex\//i.test(trimmed);
  const stripped = trimmed.replace(/^apinex\//i, '');
  const lower = stripped.toLowerCase();

  if (apinexModelCache && apinexModelCache.baseUrl === cfg.baseUrl) {
    const cached = apinexModelCache.models.find(
      (m) => m.id.replace(/^apinex\//i, '').toLowerCase() === lower
    );
    if (cached) return cached.id.replace(/^apinex\//i, '');
  }

  const configuredMatch = cfg.configuredModels.find(
    (m) => m.replace(/^apinex\//i, '').toLowerCase() === lower
  );
  if (configuredMatch) return configuredMatch.replace(/^apinex\//i, '');

  if (
    !apinexModelCache ||
    apinexModelCache.baseUrl !== cfg.baseUrl ||
    Date.now() - apinexModelCache.fetchedAt >= MODEL_CACHE_TTL_MS
  ) {
    const discovered = await fetchApinexModels(false).catch(() => []);
    const found = discovered.find(
      (m) => m.id.replace(/^apinex\//i, '').toLowerCase() === lower
    );
    if (found) return found.id.replace(/^apinex\//i, '');
  }

  if (hasPrefix && stripped) return stripped;
  return null;
}

async function fetchApinexModels(force = false): Promise<CachedModel[]> {
  const cfg = getApinexConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    apinexModelCache = null;
    return [];
  }
  if (
    !force &&
    apinexModelCache &&
    apinexModelCache.baseUrl === cfg.baseUrl &&
    Date.now() - apinexModelCache.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return apinexModelCache.models;
  }

  const fallbackIds = cfg.configuredModels.length > 0 ? cfg.configuredModels : DEFAULT_APINEX_MODELS;
  let models: CachedModel[] = [];
  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const res = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        data?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(payload?.data) ? payload.data : [];
      const byId = new Map<string, Record<string, unknown>>();
      for (const item of items) {
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (id) byId.set(id, item);
      }
      if (byId.size > 0) {
        const lowerToCanonical = new Map<string, string>();
        for (const id of byId.keys()) lowerToCanonical.set(id.toLowerCase(), id);
        const orderedIds: string[] = [];
        const seenLower = new Set<string>();
        const freePreferred = ['deepseek-v4.1-flash', 'free/deepseek-v4-flash', 'free/deepseek-v4.1-flash', 'deepseek-v4-flash', 'free/drex-v2.0', 'free/hy4'];
        const freeFirst = Array.from(byId.keys()).filter((id) => /^free\//i.test(id) || id.endsWith(':free'));
        const restIds = Array.from(byId.keys()).filter((id) => !/^free\//i.test(id) && !id.endsWith(':free'));
        for (const id of [
          ...cfg.configuredModels.map((m) => lowerToCanonical.get(m.toLowerCase()) || m),
          ...freePreferred.map((m) => lowerToCanonical.get(m.toLowerCase())).filter((x): x is string => Boolean(x)),
          ...freeFirst,
          ...restIds,
        ]) {
          const low = id.toLowerCase();
          if (seenLower.has(low)) continue;
          seenLower.add(low);
          orderedIds.push(id);
        }
        models = orderedIds.slice(0, 100).map((id, idx) =>
          buildApinexCachedModel(id, idx, byId.get(id))
        );
      }
    }
  } catch {
    if (
      apinexModelCache &&
      apinexModelCache.baseUrl === cfg.baseUrl &&
      apinexModelCache.models.length > 0
    ) {
      return apinexModelCache.models;
    }
  }

  if (!models.length) {
    models = fallbackIds.map((id, idx) => buildApinexCachedModel(id, idx));
  }

  apinexModelCache = {
    fetchedAt: Date.now(),
    baseUrl: cfg.baseUrl,
    models,
  };
  return models;
}

// ---------------------------------------------------------------------------
// Pollinations.ai OpenAI-compatible gateway (POLLINATIONS_API_KEY -> https://gen.pollinations.ai/v1)
// ---------------------------------------------------------------------------

const DEFAULT_POLLINATIONS_BASE_URL = 'https://gen.pollinations.ai/v1';
const DEFAULT_POLLINATIONS_MODELS = ['openai', 'openai-fast', 'gemini', 'deepseek'];
let pollinationsModelCache: { fetchedAt: number; baseUrl: string; models: CachedModel[] } | null = null;

function getPollinationsConfig(): {
  configured: boolean;
  apiKey: string;
  baseUrl: string | null;
  error?: string;
  configuredModels: string[];
} {
  const stored = loadCustomStoredKeys().find(
    (k) => (k.provider === 'pollinations' || k.apiKey.startsWith('sk_')) && k.status === 'active'
  );
  let apiKey = (
    process.env.POLLINATIONS_API_KEY ||
    process.env.Pollinations ||
    process.env.pollinations ||
    stored?.apiKey ||
    ''
  ).trim();

  if (!apiKey) {
    for (const [k, v] of Object.entries(process.env)) {
      if (/pollinations/i.test(k) && v) {
        apiKey = String(v).trim();
        break;
      }
    }
  }

  const rawBaseUrl = (
    process.env.POLLINATIONS_BASE_URL ||
    stored?.baseUrl ||
    DEFAULT_POLLINATIONS_BASE_URL
  ).trim();
  const rawModels = (process.env.POLLINATIONS_MODELS || '').trim();
  const configuredModels = rawModels
    ? Array.from(new Set(rawModels.split(',').map((m) => m.trim()).filter(Boolean)))
    : [];

  if (!apiKey) {
    return { configured: false, apiKey: '', baseUrl: null, configuredModels };
  }
  const normalized = normalizeCustomBaseUrl(rawBaseUrl);
  if (!normalized.baseUrl) {
    return {
      configured: false,
      apiKey: '',
      baseUrl: null,
      error: normalized.error?.replace('CUSTOM_LLM_BASE_URL', 'POLLINATIONS_BASE_URL'),
      configuredModels,
    };
  }
  return {
    configured: true,
    apiKey,
    baseUrl: normalized.baseUrl,
    configuredModels,
  };
}

function buildPollinationsCachedModel(
  rawId: string,
  index: number,
  raw?: Record<string, unknown>
): CachedModel {
  const cleanId = rawId.trim().replace(/^pollinations\//i, '');
  const contextLength = Number(raw?.context_length ?? raw?.contextLength ?? 128000);
  const maxCompletionTokens = Number(raw?.max_completion_tokens ?? raw?.max_tokens ?? 16384);
  const lower = cleanId.toLowerCase();
  const inferred = inferMakerFromModelId(cleanId);
  return {
    id: `pollinations/${cleanId}`,
    name: `${formatCustomModelName(cleanId)} (Pollinations)`,
    provider: inferred === 'custom' ? 'pollinations' : inferred,
    description: 'Served via Pollinations.ai (POLLINATIONS_API_KEY).',
    bestFor: 'Pollinations text, vision & image gateway',
    contextLength: Number.isFinite(contextLength) && contextLength > 0 ? contextLength : 128000,
    maxCompletionTokens:
      Number.isFinite(maxCompletionTokens) && maxCompletionTokens > 0 ? maxCompletionTokens : 16384,
    modality: lower.includes('vision') || lower.includes('openai') || lower.includes('gemini') ? 'text+image->text' : 'text->text',
    supportsTools: true,
    supportsVision: lower.includes('vision') || lower.includes('openai') || lower.includes('gemini'),
    supportsReasoning: /claude|gpt|openai|deepseek|gemini|o1|o3|o4|qwen|reason/i.test(lower),
    promptPrice: '0',
    completionPrice: '0',
    created: Number(raw?.created ?? Math.floor(Date.now() / 1000)) || Math.floor(Date.now() / 1000),
    rank: 9550 - index,
    customGateway: true,
    pollinationsGateway: true,
  };
}

async function resolvePollinationsModelId(id: string): Promise<string | null> {
  const cfg = getPollinationsConfig();
  if (!cfg.configured || !cfg.baseUrl) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  const hasPrefix = /^pollinations\//i.test(trimmed);
  const stripped = trimmed.replace(/^pollinations\//i, '');
  const lower = stripped.toLowerCase();

  if (pollinationsModelCache && pollinationsModelCache.baseUrl === cfg.baseUrl) {
    const cached = pollinationsModelCache.models.find(
      (m) => m.id.replace(/^pollinations\//i, '').toLowerCase() === lower
    );
    if (cached) return cached.id.replace(/^pollinations\//i, '');
  }

  const configuredMatch = cfg.configuredModels.find(
    (m) => m.replace(/^pollinations\//i, '').toLowerCase() === lower
  );
  if (configuredMatch) return configuredMatch.replace(/^pollinations\//i, '');

  if (
    !pollinationsModelCache ||
    pollinationsModelCache.baseUrl !== cfg.baseUrl ||
    Date.now() - pollinationsModelCache.fetchedAt >= MODEL_CACHE_TTL_MS
  ) {
    const discovered = await fetchPollinationsModels(false).catch(() => []);
    const found = discovered.find(
      (m) => m.id.replace(/^pollinations\//i, '').toLowerCase() === lower
    );
    if (found) return found.id.replace(/^pollinations\//i, '');
  }

  if (hasPrefix && stripped) return stripped;
  return null;
}

async function fetchPollinationsModels(force = false): Promise<CachedModel[]> {
  const cfg = getPollinationsConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    pollinationsModelCache = null;
    return [];
  }
  if (
    !force &&
    pollinationsModelCache &&
    pollinationsModelCache.baseUrl === cfg.baseUrl &&
    Date.now() - pollinationsModelCache.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return pollinationsModelCache.models;
  }

  const fallbackIds =
    cfg.configuredModels.length > 0 ? cfg.configuredModels : DEFAULT_POLLINATIONS_MODELS;
  let models: CachedModel[] = [];
  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const res = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        data?: Array<Record<string, unknown>>;
      } | Array<Record<string, unknown>>;
      const items = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.data)
        ? payload.data
        : [];
      const byId = new Map<string, Record<string, unknown>>();
      const nonChatPattern = /(?:^|\/)(?:tts|whisper|transcribe|embed|flux|z-image|mai-image|moss-image|kontext|sand3d|realtime|voice|midijourney|gpt-audio|live-transcribe)|(?:image|tts|embed|transcribe|audio|3d)(?:$|-)/i;
      for (const item of items) {
        const id =
          typeof item.id === 'string'
            ? item.id.trim()
            : typeof item.name === 'string'
            ? item.name.trim()
            : '';
        if (!id || nonChatPattern.test(id)) continue;
        byId.set(id, item);
      }
      if (byId.size > 0) {
        const lowerToCanonical = new Map<string, string>();
        for (const id of byId.keys()) lowerToCanonical.set(id.toLowerCase(), id);
        const topPollChat = [
          'openai/gpt-5.4-nano',
          'nvidia/nemotron-3.5-lightning',
          'deepseek/deepseek-v4.1-flash-1017',
          'openai/gpt-6.3-astra',
          'mistralai/mistral-large-4',
          'meta/llama-3.3-70b-instruct',
          'x-ai/grok-4.7',
          'openai',
        ];
        const orderedIds: string[] = [];
        const seenLower = new Set<string>();
        for (const id of [
          ...cfg.configuredModels.map((m) => lowerToCanonical.get(m.toLowerCase()) || m),
          ...topPollChat.map((m) => lowerToCanonical.get(m.toLowerCase())).filter((x): x is string => Boolean(x)),
          ...Array.from(byId.keys()),
        ]) {
          const low = id.toLowerCase();
          if (seenLower.has(low)) continue;
          seenLower.add(low);
          orderedIds.push(id);
        }
        models = orderedIds.slice(0, 100).map((id, idx) =>
          buildPollinationsCachedModel(id, idx, byId.get(id))
        );
      }
    }
  } catch {
    if (
      pollinationsModelCache &&
      pollinationsModelCache.baseUrl === cfg.baseUrl &&
      pollinationsModelCache.models.length > 0
    ) {
      return pollinationsModelCache.models;
    }
  }

  if (!models.length) {
    models = fallbackIds.map((id, idx) => buildPollinationsCachedModel(id, idx));
  }

  pollinationsModelCache = {
    fetchedAt: Date.now(),
    baseUrl: cfg.baseUrl,
    models,
  };
  return models;
}

// ---------------------------------------------------------------------------
// Persistent Custom Keys Store (DATA_DIR/oj-custom-keys.json)
// ---------------------------------------------------------------------------

interface CustomStoredKey {
  id: string;
  provider: string;
  providerName: string;
  apiKey: string;
  baseUrl?: string;
  label: string;
  modelsCount?: number;
  sampleModels?: string[];
  createdAt: number;
  status: 'active' | 'error';
  lastError?: string;
  source?: 'user' | 'secret';
}

const CUSTOM_KEYS_FILE = path.join(DATA_DIR, 'oj-custom-keys.json');

function maskApiKey(key: string): string {
  const trimmed = (key || '').trim();
  if (trimmed.length <= 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

function loadCustomStoredKeys(): CustomStoredKey[] {
  try {
    if (fs.existsSync(CUSTOM_KEYS_FILE)) {
      const raw = fs.readFileSync(CUSTOM_KEYS_FILE, 'utf8');
      const data = JSON.parse(raw);
      if (Array.isArray(data)) return data;
    }
  } catch {
    // ignore
  }
  return [];
}

function saveCustomStoredKeys(keys: CustomStoredKey[]): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CUSTOM_KEYS_FILE, JSON.stringify(keys, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save custom keys file:', e);
  }
}

// ---------------------------------------------------------------------------
// Experiential Labs gateway (Api / xpl_... -> https://api.experientiallabs.ai/v1)
// ---------------------------------------------------------------------------

const DEFAULT_EXPERIENTIAL_BASE_URL = 'https://api.experientiallabs.ai/v1';
const DEFAULT_EXPERIENTIAL_MODELS = [
  'aion-2.0',
  'claude-fable-5.2',
  'gpt-6.2-astra',
  'aion-3.0',
  'beam-1p0-501b-a23b',
  'claude-fable-latest',
];
let experientialModelCache: { fetchedAt: number; baseUrl: string; models: CachedModel[] } | null = null;

function getExperientialConfig(): {
  configured: boolean;
  apiKey: string;
  baseUrl: string | null;
  error?: string;
  configuredModels: string[];
} {
  const stored = loadCustomStoredKeys().find(
    (k) => (k.provider === 'experiential' || k.apiKey.startsWith('xpl_')) && k.status === 'active'
  );
  let apiKey = (
    process.env.Api ||
    process.env.API ||
    process.env.api ||
    process.env.EXPERIENTIAL_API_KEY ||
    process.env.EXPERIENTIAL_LABS_KEY ||
    process.env.XPL_API_KEY ||
    stored?.apiKey ||
    ''
  ).trim();

  if (!apiKey) {
    for (const [k, v] of Object.entries(process.env)) {
      if ((v && typeof v === 'string' && v.startsWith('xpl_')) || (/experiential/i.test(k) && v)) {
        apiKey = String(v).trim();
        break;
      }
    }
  }

  const rawBaseUrl = (
    process.env.EXPERIENTIAL_BASE_URL ||
    stored?.baseUrl ||
    DEFAULT_EXPERIENTIAL_BASE_URL
  ).trim();
  const rawModels = (process.env.EXPERIENTIAL_MODELS || '').trim();
  const configuredModels = rawModels
    ? Array.from(new Set(rawModels.split(',').map((m) => m.trim()).filter(Boolean)))
    : [];

  if (!apiKey) {
    return { configured: false, apiKey: '', baseUrl: null, configuredModels };
  }
  const normalized = normalizeCustomBaseUrl(rawBaseUrl);
  if (!normalized.baseUrl) {
    return {
      configured: false,
      apiKey: '',
      baseUrl: null,
      error: normalized.error?.replace('CUSTOM_LLM_BASE_URL', 'EXPERIENTIAL_BASE_URL'),
      configuredModels,
    };
  }
  return {
    configured: true,
    apiKey,
    baseUrl: normalized.baseUrl,
    configuredModels,
  };
}

function buildExperientialCachedModel(
  rawId: string,
  index: number,
  raw?: Record<string, unknown>
): CachedModel {
  const cleanId = rawId.trim().replace(/^experiential\//i, '');
  const contextLength = Number(raw?.context_length ?? raw?.contextLength ?? 128000);
  const maxCompletionTokens = Number(raw?.max_completion_tokens ?? raw?.max_tokens ?? 16384);
  const lower = cleanId.toLowerCase();
  const inferred = inferMakerFromModelId(cleanId);
  return {
    id: `experiential/${cleanId}`,
    name: `${formatCustomModelName(cleanId)} (Experiential)`,
    provider: inferred === 'custom' ? 'experiential' : inferred,
    description: 'Served via Experiential Labs gateway (Api / xpl_...).',
    bestFor: 'Experiential Labs high-performance gateway model',
    contextLength: Number.isFinite(contextLength) && contextLength > 0 ? contextLength : 128000,
    maxCompletionTokens:
      Number.isFinite(maxCompletionTokens) && maxCompletionTokens > 0 ? maxCompletionTokens : 16384,
    modality: lower.includes('vision') || lower.includes('vl') || lower.includes('image') ? 'text+image->text' : 'text->text',
    supportsTools: true,
    supportsVision: lower.includes('vision') || lower.includes('vl') || lower.includes('image'),
    supportsReasoning: /claude|gpt|aion|fable|astra|glm|deepseek|o1|o3|o4|reason/i.test(lower),
    promptPrice: '0',
    completionPrice: '0',
    created: Number(raw?.created ?? Math.floor(Date.now() / 1000)) || Math.floor(Date.now() / 1000),
    rank: 9700 - index,
    customGateway: true,
    experientialGateway: true,
  };
}

async function resolveExperientialModelId(id: string): Promise<string | null> {
  const cfg = getExperientialConfig();
  if (!cfg.configured || !cfg.baseUrl) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  const hasPrefix = /^experiential\//i.test(trimmed);
  const stripped = trimmed.replace(/^experiential\//i, '');
  const lower = stripped.toLowerCase();

  if (experientialModelCache && experientialModelCache.baseUrl === cfg.baseUrl) {
    const cached = experientialModelCache.models.find(
      (m) => m.id.replace(/^experiential\//i, '').toLowerCase() === lower
    );
    if (cached) return cached.id.replace(/^experiential\//i, '');
  }

  const configuredMatch = cfg.configuredModels.find(
    (m) => m.replace(/^experiential\//i, '').toLowerCase() === lower
  );
  if (configuredMatch) return configuredMatch.replace(/^experiential\//i, '');

  if (
    !experientialModelCache ||
    experientialModelCache.baseUrl !== cfg.baseUrl ||
    Date.now() - experientialModelCache.fetchedAt >= MODEL_CACHE_TTL_MS
  ) {
    const discovered = await fetchExperientialModels(false).catch(() => []);
    const found = discovered.find(
      (m) => m.id.replace(/^experiential\//i, '').toLowerCase() === lower
    );
    if (found) return found.id.replace(/^experiential\//i, '');
  }

  if (hasPrefix && stripped) return stripped;
  return null;
}

async function fetchExperientialModels(force = false): Promise<CachedModel[]> {
  const cfg = getExperientialConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    experientialModelCache = null;
    return [];
  }
  if (
    !force &&
    experientialModelCache &&
    experientialModelCache.baseUrl === cfg.baseUrl &&
    Date.now() - experientialModelCache.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return experientialModelCache.models;
  }

  const fallbackIds =
    cfg.configuredModels.length > 0 ? cfg.configuredModels : DEFAULT_EXPERIENTIAL_MODELS;
  let models: CachedModel[] = [];
  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const res = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        data?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(payload?.data) ? payload.data : [];
      const byId = new Map<string, Record<string, unknown>>();
      for (const item of items) {
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (id) byId.set(id, item);
      }
      if (byId.size > 0) {
        const lowerToCanonical = new Map<string, string>();
        for (const id of byId.keys()) lowerToCanonical.set(id.toLowerCase(), id);
        const orderedIds: string[] = [];
        const seenLower = new Set<string>();
        const preferred = [
          'aion-2.0',
          'claude-fable-5.2',
          'gpt-6.2-astra',
          'aion-3.0',
          'beam-1p0-501b-a23b',
          'claude-fable-latest',
        ];
        for (const id of [
          ...preferred
            .map((p) => lowerToCanonical.get(p.toLowerCase()))
            .filter((x): x is string => Boolean(x)),
          ...cfg.configuredModels.map((m) => lowerToCanonical.get(m.toLowerCase()) || m),
          ...Array.from(byId.keys()),
        ]) {
          const low = id.toLowerCase();
          if (seenLower.has(low)) continue;
          seenLower.add(low);
          orderedIds.push(id);
        }
        models = orderedIds.slice(0, 350).map((id, idx) =>
          buildExperientialCachedModel(id, idx, byId.get(id))
        );
      }
    }
  } catch {
    if (
      experientialModelCache &&
      experientialModelCache.baseUrl === cfg.baseUrl &&
      experientialModelCache.models.length > 0
    ) {
      return experientialModelCache.models;
    }
  }

  if (!models.length) {
    models = fallbackIds.map((id, idx) => buildExperientialCachedModel(id, idx));
  }

  experientialModelCache = {
    fetchedAt: Date.now(),
    baseUrl: cfg.baseUrl,
    models,
  };
  return models;
}

async function probeAndDetectApiKey(
  apiKey: string,
  preferredProvider?: string,
  customBaseUrl?: string
): Promise<{
  provider: string;
  providerName: string;
  baseUrl: string;
  modelsCount: number;
  sampleModels: string[];
  topModelId: string;
}> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) throw new Error('API key cannot be empty.');

  let candidateProvider = (preferredProvider || '').toLowerCase().trim();
  let candidateBaseUrl = (customBaseUrl || '').trim();

  if (!candidateProvider) {
    if (cleanKey.startsWith('xpl_')) {
      candidateProvider = 'experiential';
      candidateBaseUrl = candidateBaseUrl || 'https://api.experientiallabs.ai/v1';
    } else if (cleanKey.startsWith('sk-or-')) {
      candidateProvider = 'openrouter';
      candidateBaseUrl = candidateBaseUrl || 'https://openrouter.ai/api/v1';
    } else if (cleanKey.startsWith('sk-apx')) {
      candidateProvider = 'apinex';
      candidateBaseUrl = candidateBaseUrl || 'https://api.apinex.bond/v1';
    } else if (cleanKey.startsWith('fai_')) {
      candidateProvider = 'freeai';
      candidateBaseUrl = candidateBaseUrl || 'https://www.freeai.com/api/v1';
    } else if (cleanKey.startsWith('gsk_')) {
      candidateProvider = 'groq';
      candidateBaseUrl = candidateBaseUrl || 'https://api.groq.com/openai/v1';
    } else if (cleanKey.startsWith('sk-ant-')) {
      candidateProvider = 'anthropic';
    } else if (cleanKey.startsWith('sk-proj-') || cleanKey.startsWith('sk-admin-')) {
      candidateProvider = 'openai';
      candidateBaseUrl = candidateBaseUrl || 'https://api.openai.com/v1';
    } else if (cleanKey.startsWith('sk_')) {
      candidateProvider = 'pollinations';
      candidateBaseUrl = candidateBaseUrl || 'https://gen.pollinations.ai/v1';
    }
  }

  if (!candidateBaseUrl) {
    if (candidateProvider === 'experiential') candidateBaseUrl = 'https://api.experientiallabs.ai/v1';
    else if (candidateProvider === 'openrouter') candidateBaseUrl = 'https://openrouter.ai/api/v1';
    else if (candidateProvider === 'apinex') candidateBaseUrl = 'https://api.apinex.bond/v1';
    else if (candidateProvider === 'freeai') candidateBaseUrl = 'https://www.freeai.com/api/v1';
    else if (candidateProvider === 'pollinations') candidateBaseUrl = 'https://gen.pollinations.ai/v1';
    else if (candidateProvider === 'groq') candidateBaseUrl = 'https://api.groq.com/openai/v1';
    else if (candidateProvider === 'openai') candidateBaseUrl = 'https://api.openai.com/v1';
  }

  const probeList: Array<{ provider: string; providerName: string; baseUrl: string }> = [];
  if (candidateBaseUrl) {
    const provName =
      candidateProvider === 'experiential'
        ? 'Experiential Labs'
        : candidateProvider === 'openrouter'
        ? 'OpenRouter'
        : candidateProvider === 'apinex'
        ? 'APInex'
        : candidateProvider === 'freeai'
        ? 'FreeAI'
        : candidateProvider === 'pollinations'
        ? 'Pollinations'
        : candidateProvider === 'groq'
        ? 'Groq'
        : candidateProvider === 'openai'
        ? 'OpenAI'
        : 'Custom Gateway';
    probeList.push({ provider: candidateProvider || 'custom', providerName: provName, baseUrl: candidateBaseUrl });
  } else {
    probeList.push(
      { provider: 'experiential', providerName: 'Experiential Labs', baseUrl: 'https://api.experientiallabs.ai/v1' },
      { provider: 'openrouter', providerName: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
      { provider: 'apinex', providerName: 'APInex', baseUrl: 'https://api.apinex.bond/v1' },
      { provider: 'freeai', providerName: 'FreeAI', baseUrl: 'https://www.freeai.com/api/v1' },
      { provider: 'pollinations', providerName: 'Pollinations', baseUrl: 'https://gen.pollinations.ai/v1' },
      { provider: 'groq', providerName: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
      { provider: 'openai', providerName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' }
    );
  }

  for (const candidate of probeList) {
    try {
      const safeUrl = await assertSafePublicUrl(`${candidate.baseUrl}/models`);
      const res = await fetch(safeUrl.toString(), {
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
      });

      if (res.ok) {
        const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        const rawItems = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.data)
          ? payload.data
          : [];
        const modelIds: string[] = [];
        for (const it of rawItems) {
          const id = typeof it?.id === 'string' ? it.id : typeof it?.name === 'string' ? it.name : '';
          if (id) modelIds.push(id);
        }
        const count = modelIds.length || 1;
        const samples = modelIds.slice(0, 6);
        const topModel = modelIds[0] || (candidate.provider === 'experiential' ? 'aion-2.0' : 'default');
        const fullTopModelId =
          candidate.provider === 'openrouter' ? topModel : `${candidate.provider}/${topModel}`;

        return {
          provider: candidate.provider,
          providerName: candidate.providerName,
          baseUrl: candidate.baseUrl,
          modelsCount: count,
          sampleModels: samples,
          topModelId: fullTopModelId,
        };
      }
    } catch {
      // try next candidate
    }
  }

  if (candidateProvider) {
    const provName = candidateProvider === 'experiential' ? 'Experiential Labs' : candidateProvider.toUpperCase();
    const fallbackBaseUrl = candidateBaseUrl || (candidateProvider === 'experiential' ? 'https://api.experientiallabs.ai/v1' : '');
    const topModelId = candidateProvider === 'experiential' ? 'experiential/aion-2.0' : `${candidateProvider}/default`;
    return {
      provider: candidateProvider,
      providerName: provName,
      baseUrl: fallbackBaseUrl,
      modelsCount: candidateProvider === 'experiential' ? 320 : 1,
      sampleModels: candidateProvider === 'experiential' ? ['aion-2.0', 'claude-fable-5.2', 'gpt-6.2-astra'] : ['default'],
      topModelId,
    };
  }

  throw new Error('Unable to connect or verify API key. Please check key or specify baseUrl.');
}

async function fetchOpenRouterFreeModels(force = false): Promise<CachedModel[]> {
  if (!force && modelCache && Date.now() - modelCache.fetchedAt < MODEL_CACHE_TTL_MS) {
    return modelCache.models;
  }

  const res = await fetch(`${OPENROUTER_BASE}/models`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    throw new Error(`OpenRouter catalog returned HTTP ${res.status}`);
  }

  const payload = (await res.json()) as { data?: Array<Record<string, unknown>> };
  const items = Array.isArray(payload?.data) ? payload.data : [];

  const freeModels: CachedModel[] = [];

  for (const item of items) {
    const id = typeof item.id === 'string' ? item.id : '';
    if (!id) continue;
    const pricing = (item.pricing || {}) as Record<string, unknown>;
    const promptPrice = String(pricing.prompt ?? '');
    const completionPrice = String(pricing.completion ?? '');
    const isZero =
      (Number(promptPrice) === 0 && Number(completionPrice) === 0 && promptPrice !== '' && completionPrice !== '') ||
      id.endsWith(':free');
    if (!isZero) continue;

    const arch = (item.architecture || {}) as Record<string, unknown>;
    const inputModalities = Array.isArray(arch.input_modalities) ? arch.input_modalities.map(String) : [];
    const modality = typeof arch.modality === 'string' ? arch.modality : 'text->text';
    const supportedParams = Array.isArray(item.supported_parameters)
      ? item.supported_parameters.map(String)
      : [];
    const topProvider = (item.top_provider || {}) as Record<string, unknown>;

    const provider = id.includes('/') ? id.split('/')[0] : 'openrouter';
    const supportsTools = supportedParams.includes('tools');
    const supportsVision = inputModalities.includes('image') || modality.includes('image');
    const supportsReasoning =
      supportedParams.includes('reasoning') ||
      supportedParams.includes('include_reasoning') ||
      /r1|think|reason|qwq/i.test(id);

    const base: Omit<CachedModel, 'rank'> = {
      id,
      name: typeof item.name === 'string' ? item.name.replace(/\s*\(free\)\s*$/i, '').trim() : id,
      provider,
      description: typeof item.description === 'string' ? item.description.slice(0, 420) : '',
      bestFor: inferBestFor({
        id,
        supportsTools,
        supportsVision,
        supportsReasoning,
        contextLength: Number(item.context_length || topProvider.context_length || 0),
      }),
      contextLength: Number(item.context_length || topProvider.context_length || 0),
      maxCompletionTokens: Number(topProvider.max_completion_tokens || 0),
      modality,
      supportsTools,
      supportsVision,
      supportsReasoning,
      promptPrice: promptPrice || '0',
      completionPrice: completionPrice || '0',
      created: Number(item.created || 0),
    };

    freeModels.push({
      ...base,
      rank: scoreModelForRanking(base),
    });
  }

  if (!freeModels.some((m) => m.id === 'openrouter/free')) {
    freeModels.push(CURATED_ROUTER_FALLBACK);
  }

  freeModels.sort((a, b) => b.rank - a.rank);

  modelCache = {
    fetchedAt: Date.now(),
    models: freeModels,
  };
  return freeModels;
}

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------

const SERVER_BOOT_BUILD_ID = `dev-${Date.now()}`;
let cachedBuildMeta: {
  mtimeMs: number;
  version: string;
  buildId: string;
  builtAt: string;
  devMode: boolean;
} | null = null;

// ---------------------------------------------------------------------------
// Real Multi-Language Code Runner (C++, C, Python, JS, TS, Perl, Bash)
// ---------------------------------------------------------------------------

type SupportedCodeLang = 'cpp' | 'c' | 'python' | 'javascript' | 'typescript' | 'perl' | 'bash';

const LANG_ALIASES: Record<string, SupportedCodeLang> = {
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  c: 'c',
  py: 'python',
  python: 'python',
  python3: 'python',
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  mts: 'typescript',
  pl: 'perl',
  perl: 'perl',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  zsh: 'bash',
};

const CODE_MAX_BYTES = 64 * 1024;
const STDIN_MAX_BYTES = 16 * 1024;
const OUTPUT_MAX_BYTES = 64 * 1024;
const COMPILE_TIMEOUT_MS = 8_000;
const RUN_TIMEOUT_MS = 6_000;
const MAX_CONCURRENT_RUNS = 3;
let activeCodeRuns = 0;

function runProcess(
  command: string,
  args: string[],
  options: { cwd: string; stdin?: string; timeoutMs: number }
): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const cleanEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: options.cwd,
      TMPDIR: options.cwd,
      LANG: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1',
      NO_COLOR: '1',
    };

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: cleanEnv,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutBuf = Buffer.alloc(0);
    let stderrBuf = Buffer.alloc(0);
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, options.timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutBuf.length >= OUTPUT_MAX_BYTES) {
        stdoutTruncated = true;
        return;
      }
      const remaining = OUTPUT_MAX_BYTES - stdoutBuf.length;
      stdoutBuf = Buffer.concat([stdoutBuf, chunk.subarray(0, remaining)]);
      if (chunk.length > remaining) stdoutTruncated = true;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBuf.length >= OUTPUT_MAX_BYTES) {
        stderrTruncated = true;
        return;
      }
      const remaining = OUTPUT_MAX_BYTES - stderrBuf.length;
      stderrBuf = Buffer.concat([stderrBuf, chunk.subarray(0, remaining)]);
      if (chunk.length > remaining) stderrTruncated = true;
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        stdout: stdoutBuf.toString('utf8') + (stdoutTruncated ? '\n...[output truncated]' : ''),
        stderr: stderrBuf.toString('utf8') + (stderrTruncated ? '\n...[stderr truncated]' : ''),
        exitCode: code,
        timedOut,
      });
    });

    if (options.stdin) {
      try {
        child.stdin.write(options.stdin);
      } catch {
        // ignore broken pipe
      }
    }
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
  });
}

app.get('/api/run-code/languages', (_req: Request, res: Response) => {
  res.json({
    languages: ['cpp', 'c', 'python', 'javascript', 'typescript', 'perl', 'bash'],
  });
});

app.post('/api/run-code', async (req: Request, res: Response) => {
  const body = (req.body || {}) as { language?: unknown; code?: unknown; stdin?: unknown };
  const rawLang = typeof body.language === 'string' ? body.language.trim().toLowerCase() : '';
  const language = LANG_ALIASES[rawLang];
  if (!language) {
    res.status(400).json({
      error: `Unsupported language "${rawLang}". Supported: cpp, c, python, javascript, typescript, perl, bash.`,
    });
    return;
  }

  const code = typeof body.code === 'string' ? body.code : '';
  if (!code.trim()) {
    res.status(400).json({ error: 'Code cannot be empty.' });
    return;
  }
  if (Buffer.byteLength(code, 'utf8') > CODE_MAX_BYTES) {
    res.status(413).json({ error: 'Code exceeds 64 KB limit.' });
    return;
  }

  const stdin = typeof body.stdin === 'string' ? body.stdin : '';
  if (Buffer.byteLength(stdin, 'utf8') > STDIN_MAX_BYTES) {
    res.status(413).json({ error: 'Standard input exceeds 16 KB limit.' });
    return;
  }

  if (activeCodeRuns >= MAX_CONCURRENT_RUNS) {
    res.status(429).json({ error: 'Code runner is busy. Try again in a moment.' });
    return;
  }

  activeCodeRuns += 1;
  const startedAt = Date.now();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-run-'));

  try {
    if (language === 'cpp' || language === 'c') {
      const ext = language === 'cpp' ? 'cpp' : 'c';
      const compiler = language === 'cpp' ? 'g++' : 'gcc';
      const stdFlag = language === 'cpp' ? '-std=c++20' : '-std=c17';
      const srcFile = path.join(tmpDir, `main.${ext}`);
      const binFile = path.join(tmpDir, 'main');
      fs.writeFileSync(srcFile, code, 'utf8');

      const compileRes = await runProcess(
        compiler,
        [stdFlag, '-O1', '-pipe', srcFile, '-o', binFile],
        { cwd: tmpDir, timeoutMs: COMPILE_TIMEOUT_MS }
      );
      if (compileRes.timedOut || compileRes.exitCode !== 0) {
        res.json({
          language,
          ok: false,
          exitCode: compileRes.exitCode,
          stdout: '',
          stderr: '',
          compileError: compileRes.timedOut
            ? 'Compilation timed out.'
            : (compileRes.stderr || compileRes.stdout || 'Compilation failed.').trim(),
          timedOut: compileRes.timedOut,
          durationMs: Date.now() - startedAt,
        });
        return;
      }

      const runRes = await runProcess(binFile, [], {
        cwd: tmpDir,
        stdin,
        timeoutMs: RUN_TIMEOUT_MS,
      });
      res.json({
        language,
        ok: !runRes.timedOut && runRes.exitCode === 0,
        exitCode: runRes.exitCode,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        compileError: '',
        timedOut: runRes.timedOut,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    if (language === 'python') {
      const srcFile = path.join(tmpDir, 'main.py');
      fs.writeFileSync(srcFile, code, 'utf8');
      const runRes = await runProcess('python3', ['-I', '-u', srcFile], {
        cwd: tmpDir,
        stdin,
        timeoutMs: RUN_TIMEOUT_MS,
      });
      res.json({
        language,
        ok: !runRes.timedOut && runRes.exitCode === 0,
        exitCode: runRes.exitCode,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        compileError: '',
        timedOut: runRes.timedOut,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    if (language === 'javascript') {
      const srcFile = path.join(tmpDir, 'main.mjs');
      fs.writeFileSync(srcFile, code, 'utf8');
      const runRes = await runProcess('node', [srcFile], {
        cwd: tmpDir,
        stdin,
        timeoutMs: RUN_TIMEOUT_MS,
      });
      res.json({
        language,
        ok: !runRes.timedOut && runRes.exitCode === 0,
        exitCode: runRes.exitCode,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        compileError: '',
        timedOut: runRes.timedOut,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    if (language === 'typescript') {
      const srcFile = path.join(tmpDir, 'main.ts');
      fs.writeFileSync(srcFile, code, 'utf8');
      const tsxBin = path.resolve(APP_ROOT_DIR, 'node_modules', '.bin', 'tsx');
      const cmd = fs.existsSync(tsxBin) ? tsxBin : 'tsx';
      const runRes = await runProcess(cmd, [srcFile], {
        cwd: tmpDir,
        stdin,
        timeoutMs: COMPILE_TIMEOUT_MS,
      });
      res.json({
        language,
        ok: !runRes.timedOut && runRes.exitCode === 0,
        exitCode: runRes.exitCode,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        compileError: '',
        timedOut: runRes.timedOut,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    if (language === 'perl') {
      const srcFile = path.join(tmpDir, 'main.pl');
      fs.writeFileSync(srcFile, code, 'utf8');
      const runRes = await runProcess('perl', [srcFile], {
        cwd: tmpDir,
        stdin,
        timeoutMs: RUN_TIMEOUT_MS,
      });
      res.json({
        language,
        ok: !runRes.timedOut && runRes.exitCode === 0,
        exitCode: runRes.exitCode,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        compileError: '',
        timedOut: runRes.timedOut,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    // bash
    const srcFile = path.join(tmpDir, 'main.sh');
    fs.writeFileSync(srcFile, code, 'utf8');
    const runRes = await runProcess('bash', [srcFile], {
      cwd: tmpDir,
      stdin,
      timeoutMs: RUN_TIMEOUT_MS,
    });
    res.json({
      language,
      ok: !runRes.timedOut && runRes.exitCode === 0,
      exitCode: runRes.exitCode,
      stdout: runRes.stdout,
      stderr: runRes.stderr,
      compileError: '',
      timedOut: runRes.timedOut,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Code execution failed.';
    res.status(500).json({
      language,
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: message,
      compileError: '',
      timedOut: false,
      durationMs: Date.now() - startedAt,
    });
  } finally {
    activeCodeRuns = Math.max(0, activeCodeRuns - 1);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

// ---------------------------------------------------------------------------
// Server-Side Photo & Video Generation (@google/genai Interactions API)
// ---------------------------------------------------------------------------

const IMAGE_MODEL_ID = 'gemini-3.1-flash-lite-image';
const VIDEO_MODEL_ID = 'gemini-omni-1.2-flash';
const ALLOWED_IMAGE_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4']);
const ALLOWED_VIDEO_RATIOS = new Set(['16:9', '9:16']);
const MAX_CUSTOM_VIDEO_SECONDS = 120;
const MIN_CUSTOM_VIDEO_SECONDS = 3;

function parseVideoDurationSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(MAX_CUSTOM_VIDEO_SECONDS, Math.max(MIN_CUSTOM_VIDEO_SECONDS, Math.round(raw)));
  }
  if (typeof raw !== 'string') return 6;
  const clean = raw.trim().toLowerCase();
  if (!clean) return 6;
  // Support mm:ss format (e.g. "1:30")
  const colonMatch = clean.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    const secs = Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
    return Math.min(MAX_CUSTOM_VIDEO_SECONDS, Math.max(MIN_CUSTOM_VIDEO_SECONDS, secs));
  }
  // Support "1m30s", "1m 30s", "2m", "45s", "45"
  const minMatch = clean.match(/(\d+(?:\.\d+)?)\s*m/);
  const secMatch = clean.match(/(\d+(?:\.\d+)?)\s*s/);
  if (minMatch || secMatch) {
    const total =
      (minMatch ? Number(minMatch[1]) * 60 : 0) +
      (secMatch ? Number(secMatch[1]) : 0);
    if (Number.isFinite(total) && total > 0) {
      return Math.min(MAX_CUSTOM_VIDEO_SECONDS, Math.max(MIN_CUSTOM_VIDEO_SECONDS, Math.round(total)));
    }
  }
  const num = Number(clean);
  if (Number.isFinite(num) && num > 0) {
    return Math.min(MAX_CUSTOM_VIDEO_SECONDS, Math.max(MIN_CUSTOM_VIDEO_SECONDS, Math.round(num)));
  }
  return 6;
}

async function probeVideoDurationSec(filePath: string): Promise<number> {
  const res = await runProcess(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { cwd: path.dirname(filePath), timeoutMs: 10_000 }
  );
  const val = Number(res.stdout.trim());
  return Number.isFinite(val) && val > 0 ? val : 0;
}

async function extractLastFrameBase64(
  videoPath: string,
  framePath: string
): Promise<{ mimeType: string; data: string } | null> {
  const ff = await runProcess(
    'ffmpeg',
    ['-y', '-sseof', '-0.2', '-i', videoPath, '-frames:v', '1', '-q:v', '2', framePath],
    { cwd: path.dirname(videoPath), timeoutMs: 20_000 }
  );
  if (ff.exitCode === 0 && fs.existsSync(framePath)) {
    const buf = fs.readFileSync(framePath);
    if (buf.length > 0) {
      return { mimeType: 'image/jpeg', data: buf.toString('base64') };
    }
  }
  return null;
}

async function hasAudioStream(filePath: string): Promise<boolean> {
  const res = await runProcess(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', filePath],
    { cwd: path.dirname(filePath), timeoutMs: 10_000 }
  );
  return res.stdout.trim().length > 0;
}

async function concatMp4Files(
  segmentPaths: string[],
  outPath: string,
  tmpDir: string
): Promise<Buffer> {
  if (segmentPaths.length === 1) {
    return fs.readFileSync(segmentPaths[0]);
  }
  const audioFlags = await Promise.all(segmentPaths.map((p) => hasAudioStream(p)));
  const allHaveAudio = audioFlags.every(Boolean);

  const inputArgs: string[] = [];
  for (const p of segmentPaths) {
    inputArgs.push('-i', p);
  }

  const filterParts: string[] = [];
  for (let i = 0; i < segmentPaths.length; i++) {
    filterParts.push(
      `[${i}:v]scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,fps=24,format=yuv420p[v${i}]`
    );
    if (allHaveAudio) {
      filterParts.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo[a${i}]`);
    }
  }
  const concatInputs = segmentPaths
    .map((_, i) => (allHaveAudio ? `[v${i}][a${i}]` : `[v${i}]`))
    .join('');
  const concatOut = allHaveAudio ? '[vout][aout]' : '[vout]';
  filterParts.push(
    `${concatInputs}concat=n=${segmentPaths.length}:v=1:a=${allHaveAudio ? 1 : 0}${concatOut}`
  );

  const ff = await runProcess(
    'ffmpeg',
    [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[vout]',
      ...(allHaveAudio ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      outPath,
    ],
    { cwd: tmpDir, timeoutMs: 120_000 }
  );
  if (ff.timedOut || ff.exitCode !== 0 || !fs.existsSync(outPath)) {
    throw new Error(
      ff.timedOut
        ? 'Video stitching timed out.'
        : `Could not stitch video segments. ${ff.stderr ? ff.stderr.slice(-220) : ''}`.trim()
    );
  }
  return fs.readFileSync(outPath);
}

function createGeminiImageClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      timeout: 120_000,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function createGeminiMediaBetaClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: 300_000,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function parseReferenceImageDataUrl(raw: unknown): { mimeType: string; data: string } | null {
  if (typeof raw !== 'string' || !raw.startsWith('data:image/')) return null;
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  if (match[2].length > 8 * 1024 * 1024) return null;
  return { mimeType: match[1], data: match[2] };
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Media generation failed.');
  const lower = raw.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'Please select a valid billing-enabled Gemini API key in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Quota exceeded or billing-enabled API key required for image/video generation. Check Settings > Secrets.',
    };
  }
  if (lower.includes('prohibited') || lower.includes('safety') || lower.includes('blocked')) {
    return {
      status: 400,
      message: 'That prompt could not be generated due to safety restrictions. Try rephrasing it.',
    };
  }
  return { status: 502, message: raw.slice(0, 400) };
}

const generatedVideoStore = new Map<string, { buffer: Buffer; mimeType: string; createdAt: number }>();
const MAX_STORED_VIDEOS = 8;
const VIDEO_TTL_MS = 30 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pruneVideoStore() {
  const now = Date.now();
  for (const [id, entry] of generatedVideoStore.entries()) {
    if (now - entry.createdAt > VIDEO_TTL_MS) {
      generatedVideoStore.delete(id);
    }
  }
  while (generatedVideoStore.size > MAX_STORED_VIDEOS) {
    const oldestKey = generatedVideoStore.keys().next().value;
    if (!oldestKey) break;
    generatedVideoStore.delete(oldestKey);
  }
}

app.get('/api/media/:id', (req: Request, res: Response) => {
  pruneVideoStore();
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  const entry = generatedVideoStore.get(id);
  if (!entry) {
    res.status(404).json({ error: 'Media expired or not found.' });
    return;
  }

  const total = entry.buffer.length;
  res.setHeader('Content-Type', entry.mimeType || 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=1800');
  if (req.query.download === '1' || req.query.download === 'true') {
    const rawFn = typeof req.query.filename === 'string' ? req.query.filename : '';
    const safeFn =
      rawFn
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 100) || `oj-ai-video-${id.slice(0, 8)}.mp4`;
    res.setHeader('Content-Disposition', `attachment; filename="${safeFn}"`);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.query.download === '1' || req.query.download === 'true') {
    const fallbackExt = entry.mimeType?.includes('webm')
      ? 'webm'
      : entry.mimeType?.includes('png')
        ? 'png'
        : entry.mimeType?.includes('jpeg')
          ? 'jpg'
          : 'mp4';
    const rawName = typeof req.query.filename === 'string' ? req.query.filename : '';
    const cleanedName = rawName
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 100);
    const safeName = cleanedName || `oj-ai-media-${id.slice(0, 8)}.${fallbackExt}`;
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  }

  const range = req.headers.range;
  if (range) {
    const m = range.match(/bytes=(\d+)-(\d*)/);
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (start >= 0 && start <= end && end < total) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        res.end(entry.buffer.subarray(start, end + 1));
        return;
      }
    }
  }

  res.setHeader('Content-Length', String(total));
  res.end(entry.buffer);
});

app.post(
  '/api/studio/remux-mp4',
  express.raw({ type: ['video/*', 'application/octet-stream'], limit: '60mb' }),
  async (req: Request, res: Response) => {
    const rawBuf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!rawBuf || rawBuf.length < 64) {
      res.status(400).json({ error: 'No video data received.' });
      return;
    }
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const isMp4Input = ct.includes('mp4') || ct.includes('quicktime');
    const inExt = isMp4Input ? 'mp4' : 'webm';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-studio-'));
    const inFile = path.join(tmpDir, `input.${inExt}`);
    const outFile = path.join(tmpDir, 'output.mp4');
    try {
      fs.writeFileSync(inFile, rawBuf);
      // Use stream copy + faststart for MP4 when possible, otherwise re-encode cleanly to H.264/AAC
      const encodeArgs = isMp4Input
        ? ['-y', '-i', inFile, '-c', 'copy', '-movflags', '+faststart', outFile]
        : [
            '-y',
            '-i',
            inFile,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-movflags',
            '+faststart',
            outFile,
          ];
      let ff = await runProcess('ffmpeg', encodeArgs, { cwd: tmpDir, timeoutMs: 45_000 });
      if ((ff.timedOut || ff.exitCode !== 0 || !fs.existsSync(outFile)) && isMp4Input) {
        // Fallback: full H.264/AAC transcode if MP4 stream copy fails
        ff = await runProcess(
          'ffmpeg',
          [
            '-y',
            '-i',
            inFile,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-movflags',
            '+faststart',
            outFile,
          ],
          { cwd: tmpDir, timeoutMs: 45_000 }
        );
      }
      if (ff.timedOut || ff.exitCode !== 0 || !fs.existsSync(outFile)) {
        res.status(502).json({
          error: ff.timedOut
            ? 'MP4 conversion timed out.'
            : `Could not convert video to MP4. ${ff.stderr ? ff.stderr.slice(-220) : ''}`.trim(),
        });
        return;
      }
      const mp4Buf = fs.readFileSync(outFile);
      const mediaId = crypto.randomUUID();
      generatedVideoStore.set(mediaId, {
        buffer: mp4Buf,
        mimeType: 'video/mp4',
        createdAt: Date.now(),
      });
      pruneVideoStore();

      res.json({
        ok: true,
        id: mediaId,
        videoUrl: `/api/media/${mediaId}`,
        mimeType: 'video/mp4',
        sizeBytes: mp4Buf.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MP4 conversion failed.';
      res.status(500).json({ error: msg });
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failures
      }
    }
  }
);

// Guaranteed browser-independent high-quality renderer: encodes captured frames into H.264 MP4
app.post(
  '/api/studio/render-frames',
  express.json({ limit: '120mb' }),
  async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      frames?: unknown;
      fps?: unknown;
      withAmbient?: unknown;
    };
    const rawFrames = Array.isArray(body.frames) ? body.frames : [];
    const fps = Math.min(60, Math.max(2, Number(body.fps) || 24));
    const withAmbient = Boolean(body.withAmbient);

    if (rawFrames.length < 2) {
      res.status(400).json({ error: 'At least 2 frames are required to render video.' });
      return;
    }
    if (rawFrames.length > 600) {
      res.status(413).json({ error: 'Too many frames (max 600).' });
      return;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-frames-'));
    const outFile = path.join(tmpDir, 'output.mp4');
    try {
      let written = 0;
      for (let i = 0; i < rawFrames.length; i++) {
        const item = String(rawFrames[i] || '');
        const match = item.match(/^data:image\/(?:jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) continue;
        const buf = Buffer.from(match[1], 'base64');
        const fname = path.join(tmpDir, `frame_${String(written).padStart(5, '0')}.jpg`);
        fs.writeFileSync(fname, buf);
        written += 1;
      }
      if (written < 2) {
        res.status(400).json({ error: 'Could not decode video frames.' });
        return;
      }

      const durationSec = (written / fps).toFixed(2);
      const fadeOutStart = Math.max(0.1, Number(durationSec) - 0.9).toFixed(2);
      const args = [
        '-y',
        '-framerate',
        String(fps),
        '-i',
        path.join(tmpDir, 'frame_%05d.jpg'),
        ...(withAmbient
          ? [
              '-f',
              'lavfi',
              '-t',
              durationSec,
              '-i',
              'sine=frequency=110:sample_rate=44100',
              '-f',
              'lavfi',
              '-t',
              durationSec,
              '-i',
              'sine=frequency=164.81:sample_rate=44100',
              '-f',
              'lavfi',
              '-t',
              durationSec,
              '-i',
              'sine=frequency=220:sample_rate=44100',
              '-filter_complex',
              `[1:a][2:a][3:a]amix=inputs=3:normalize=0,volume=0.04,lowpass=f=420,afade=t=in:d=0.6,afade=t=out:st=${fadeOutStart}:d=0.9[aout]`,
              '-map',
              '0:v:0',
              '-map',
              '[aout]',
              '-c:a',
              'aac',
              '-b:a',
              '128k',
            ]
          : []),
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-shortest',
        '-movflags',
        '+faststart',
        outFile,
      ];

      const ff = await runProcess('ffmpeg', args, { cwd: tmpDir, timeoutMs: 90_000 });
      if (ff.timedOut || ff.exitCode !== 0 || !fs.existsSync(outFile)) {
        res.status(502).json({
          error: ff.timedOut
            ? 'Video rendering timed out.'
            : `Could not render MP4 from frames. ${ff.stderr ? ff.stderr.slice(-220) : ''}`.trim(),
        });
        return;
      }
      const mp4Buf = fs.readFileSync(outFile);
      const mediaId = crypto.randomUUID();
      generatedVideoStore.set(mediaId, {
        buffer: mp4Buf,
        mimeType: 'video/mp4',
        createdAt: Date.now(),
      });
      pruneVideoStore();

      res.json({
        ok: true,
        id: mediaId,
        videoUrl: `/api/media/${mediaId}`,
        mimeType: 'video/mp4',
        sizeBytes: mp4Buf.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Frame rendering failed.';
      res.status(500).json({ error: msg });
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failures
      }
    }
  }
);

app.post('/api/studio/direct-scene', async (req: Request, res: Response) => {
  const body = (req.body || {}) as { prompt?: unknown; durationSec?: unknown; engine?: unknown };
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const engine = typeof body.engine === 'string' ? body.engine.trim() : 'wan2_1';
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }

  const generateFallbackBlueprint = (text: string, selectedEngine: string) => {
    const lower = text.toLowerCase();
    let subject = 'orbital';
    let subjectVariant: string | undefined;
    let environment = 'studio_stage';
    let action = 'orbit';
    let cameraMotion = selectedEngine === 'higgsfield' ? 'hero_low' : selectedEngine === 'wan2_1' ? 'tracking' : 'orbit';
    let moodId = selectedEngine === 'higgsfield' ? 'amber' : 'obsidian';
    let weather = selectedEngine === 'wan2_1' ? 'rain' : 'stars';
    let primary = '#e4e4e7';
    let secondary = '#27272a';
    let accent = '#38bdf8';

    if (/rocket|space|launch|shuttle|spacex|falcon|nasa/.test(lower)) {
      subject = 'rocket';
      environment = /space|orbit|mars|moon|galaxy/.test(lower) ? 'space_nebula' : 'launchpad';
      action = 'launch';
      cameraMotion = 'hero_low';
      primary = '#f4f4f5';
      secondary = '#18181b';
      accent = '#f97316';
      moodId = 'obsidian';
      weather = 'sparks';
    } else if (/car|supercar|race|ferrari|porsche|lamborghini|truck|cybertruck|drift|f1/.test(lower)) {
      subject = 'car';
      subjectVariant = /truck|cybertruck/.test(lower) ? 'truck' : /f1|formula/.test(lower) ? 'f1' : 'supercar';
      environment = /city|neon|street|tokyo|cyber/.test(lower) ? 'city_street' : 'highway';
      action = 'race';
      cameraMotion = 'tracking';
      primary = '#dc2626';
      secondary = '#18181b';
      accent = '#38bdf8';
      moodId = 'slate';
      weather = selectedEngine === 'wan2_1' ? 'rain' : 'sparks';
    } else if (/dragon|wyvern|phoenix/.test(lower)) {
      subject = 'dragon';
      environment = 'alpine_peaks';
      action = 'fly';
      cameraMotion = 'tracking';
      primary = '#b91c1c';
      secondary = '#27272a';
      accent = '#f97316';
      moodId = 'amber';
      weather = 'fireworks';
    } else if (/robot|android|cyborg|mech|character|transformer/.test(lower)) {
      subject = 'robot';
      environment = 'cyber_grid';
      action = 'walk';
      cameraMotion = 'tracking';
      primary = '#e4e4e7';
      secondary = '#1e293b';
      accent = '#22d3ee';
      moodId = 'obsidian';
      weather = 'sparks';
    } else if (/ocean|boat|ship|sea|beach|water|yacht|pirate/.test(lower)) {
      subject = 'ocean';
      environment = 'ocean_beach';
      action = 'sail';
      cameraMotion = 'flyover';
      primary = '#0284c7';
      secondary = '#0f172a';
      accent = '#38bdf8';
      moodId = 'slate';
      weather = 'rain';
    } else if (/plane|jet|airplane|fighter|aviation|flyer/.test(lower)) {
      subject = 'plane';
      environment = 'space_nebula';
      action = 'fly';
      cameraMotion = 'tracking';
      primary = '#cbd5e1';
      secondary = '#1e293b';
      accent = '#38bdf8';
      moodId = 'slate';
      weather = 'stars';
    } else if (/drone|quadcopter/.test(lower)) {
      subject = 'drone';
      environment = 'city_street';
      action = 'hover';
      cameraMotion = 'orbit';
      primary = '#0f172a';
      secondary = '#334155';
      accent = '#22c55e';
      moodId = 'obsidian';
    } else if (/animal|lion|tiger|wolf|horse|cheetah|cat|dog/.test(lower)) {
      subject = 'animal';
      environment = 'forest_meadow';
      action = 'run';
      cameraMotion = 'tracking';
      primary = '#d97706';
      secondary = '#1c1917';
      accent = '#f59e0b';
      moodId = 'amber';
      weather = 'leaves';
    } else if (/bird|eagle|falcon|hawk/.test(lower)) {
      subject = 'bird';
      environment = 'alpine_peaks';
      action = 'fly';
      cameraMotion = 'flyover';
      primary = '#78350f';
      secondary = '#1c1917';
      accent = '#fbbf24';
      moodId = 'slate';
    } else if (/astronaut|cosmonaut|spacewalk/.test(lower)) {
      subject = 'astronaut';
      environment = 'space_nebula';
      action = 'walk';
      cameraMotion = 'orbit';
      primary = '#f8fafc';
      secondary = '#0f172a';
      accent = '#06b6d4';
      moodId = 'obsidian';
      weather = 'stars';
    } else if (/city|skyscraper|downtown|building/.test(lower)) {
      subject = 'city';
      environment = 'city_street';
      action = 'showcase';
      cameraMotion = 'flyover';
      primary = '#334155';
      secondary = '#0f172a';
      accent = '#facc15';
      moodId = 'slate';
      weather = 'rain';
    } else if (/forest|tree|jungle|woods/.test(lower)) {
      subject = 'forest';
      environment = 'forest_meadow';
      action = 'showcase';
      cameraMotion = 'flyover';
      primary = '#15803d';
      secondary = '#052e16';
      accent = '#86efac';
      moodId = 'slate';
      weather = 'fireflies';
    } else if (/mountain|peaks|alps|canyon/.test(lower)) {
      subject = 'mountain';
      environment = 'alpine_peaks';
      action = 'showcase';
      cameraMotion = 'flyover';
      primary = '#475569';
      secondary = '#0f172a';
      accent = '#e2e8f0';
      moodId = 'slate';
      weather = 'snow';
    }

    const cleanTitle = text.slice(0, 48).trim();
    const title = cleanTitle ? cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1) : 'OJ Studio Scene';

    return {
      title,
      subject,
      subjectVariant,
      environment,
      timeOfDay: 'night',
      weather,
      action,
      cameraMotion,
      moodId,
      primaryColor: primary,
      secondaryColor: secondary,
      accentColor: accent,
    };
  };

  const engineStylePrompt =
    engine === 'higgsfield'
      ? 'Director of Photography (DoP) with Higgsfield Cinema framing: dramatic low-angle hero shots, high-speed camera tracking, high-contrast lighting.'
      : engine === 'wan2_1'
      ? 'Wan 2.1 World SOTA Video AI: photorealistic motion physics, organic fluid dynamics, realistic atmospheric lighting, smooth tracking camera choreography.'
      : '3D Film Director: Map the user video description to visual 3D hero subject, world environment, lighting time of day, weather, action style, and camera shot.';

  if (!process.env.GEMINI_API_KEY?.trim()) {
    // Attempt OpenRouter free model fallback if keys are available
    const openRouterKeys = getOrderedOpenRouterKeys();
    if (openRouterKeys.length > 0) {
      try {
        const orRes = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openRouterKeys[0]}`,
          },
          body: JSON.stringify({
            model: 'openrouter/free',
            messages: [
              {
                role: 'system',
                content: `${engineStylePrompt} Respond ONLY with valid JSON with keys: title, subject (car|rocket|robot|astronaut|animal|bird|dragon|plane|drone|boat|city|ocean|forest|mountain|space|castle|sports|orbital|architecture|mechanism|wavefield|product), environment (highway|city_street|launchpad|space_nebula|ocean_beach|forest_meadow|alpine_peaks|cyber_grid|stadium|studio_stage), timeOfDay (night|sunset|day|dusk|dawn|space), weather (clear|rain|snow|fireworks|sparks|stars|fireflies|leaves), action (race|launch|walk|run|fly|sail|hover|orbit|showcase), cameraMotion (orbit|push|turntable|flyover|tracking|hero_low), moodId (obsidian|silver|amber|slate), primaryColor, secondaryColor, accentColor.`,
              },
              { role: 'user', content: `Direct scene for: "${prompt.slice(0, 800)}"` },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.3,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (orRes.ok) {
          const orData = (await orRes.json()) as { choices?: { message?: { content?: string } }[] };
          const content = orData?.choices?.[0]?.message?.content;
          if (content) {
            const parsed = JSON.parse(content) as Record<string, unknown>;
            if (parsed.subject) {
              res.json({ ok: true, blueprint: parsed });
              return;
            }
          }
        }
      } catch {
        // Fall back below
      }
    }
    res.json({ ok: true, blueprint: generateFallbackBlueprint(prompt, engine) });
    return;
  }

  try {
    const ai = createGeminiImageClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        `${engineStylePrompt} Map the user video description to the closest visual 3D hero subject, world environment, lighting time of day, particle weather, action style, camera shot, and 6-digit hex colors so the 3D video visually shows exactly what was described.`,
      input: `Direct a 3D video scene for this description: "${prompt.slice(0, 1200)}"`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            subject: {
              type: 'string',
              enum: [
                'car',
                'rocket',
                'robot',
                'astronaut',
                'animal',
                'bird',
                'dragon',
                'plane',
                'drone',
                'boat',
                'city',
                'ocean',
                'forest',
                'mountain',
                'space',
                'castle',
                'sports',
                'orbital',
                'architecture',
                'mechanism',
                'wavefield',
                'product',
              ],
            },
            subjectVariant: { type: 'string' },
            secondaryProps: {
              type: 'array',
              items: {
                type: 'string',
                enum: ['skyscrapers', 'trees', 'mountains', 'clouds', 'planet', 'streetlights'],
              },
            },
            environment: {
              type: 'string',
              enum: [
                'highway',
                'city_street',
                'launchpad',
                'space_nebula',
                'ocean_beach',
                'forest_meadow',
                'alpine_peaks',
                'cyber_grid',
                'stadium',
                'studio_stage',
              ],
            },
            timeOfDay: {
              type: 'string',
              enum: ['night', 'sunset', 'day', 'dusk', 'dawn', 'space'],
            },
            weather: {
              type: 'string',
              enum: ['clear', 'rain', 'snow', 'fireworks', 'sparks', 'stars', 'fireflies', 'leaves'],
            },
            action: {
              type: 'string',
              enum: ['race', 'launch', 'walk', 'run', 'fly', 'sail', 'hover', 'orbit', 'showcase'],
            },
            cameraMotion: {
              type: 'string',
              enum: ['orbit', 'push', 'turntable', 'flyover', 'tracking', 'hero_low'],
            },
            moodId: {
              type: 'string',
              enum: ['obsidian', 'silver', 'amber', 'slate'],
            },
            primaryColor: { type: 'string', description: '6-digit hex color like #dc2626' },
            secondaryColor: { type: 'string', description: '6-digit hex color like #18181b' },
            accentColor: { type: 'string', description: '6-digit hex color like #38bdf8' },
          },
          required: [
            'title',
            'subject',
            'environment',
            'timeOfDay',
            'weather',
            'action',
            'cameraMotion',
            'moodId',
            'primaryColor',
            'secondaryColor',
            'accentColor',
          ],
        },
      },
      store: false,
    });

    const rawText = interaction.output_text || '';
    if (!rawText) {
      res.json({ ok: true, blueprint: generateFallbackBlueprint(prompt, engine) });
      return;
    }
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    res.json({ ok: true, blueprint: parsed });
  } catch {
    res.json({ ok: true, blueprint: generateFallbackBlueprint(prompt, engine) });
  }
});

app.post('/api/generate-image', async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    prompt?: unknown;
    aspectRatio?: unknown;
    referenceImage?: unknown;
  };
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    res.status(400).json({ error: 'Please describe the photo you want to generate.' });
    return;
  }
  if (prompt.length > 2000) {
    res.status(400).json({ error: 'Prompt is too long (max 2,000 characters).' });
    return;
  }

  const rawRatio = typeof body.aspectRatio === 'string' ? body.aspectRatio.trim() : '1:1';
  const aspectRatio = ALLOWED_IMAGE_RATIOS.has(rawRatio) ? rawRatio : '1:1';
  const refImg = parseReferenceImageDataUrl(body.referenceImage);

  const fetchFallbackImage = async (): Promise<{ url: string; mimeType: string; model: string }> => {
    let dimW = 1024, dimH = 1024;
    if (aspectRatio === '16:9') { dimW = 1280; dimH = 720; }
    else if (aspectRatio === '9:16') { dimW = 720; dimH = 1280; }
    else if (aspectRatio === '4:3') { dimW = 1024; dimH = 768; }
    else if (aspectRatio === '3:4') { dimW = 768; dimH = 1024; }

    const encoded = encodeURIComponent(prompt);
    const seed = Math.floor(Math.random() * 1000000);
    const pollCfg = getPollinationsConfig();
    if (pollCfg.configured && pollCfg.apiKey) {
      try {
        const authImgUrl = `https://gen.pollinations.ai/image/${encoded}?width=${dimW}&height=${dimH}&nologo=true&seed=${seed}`;
        const authRes = await fetch(authImgUrl, {
          headers: { Authorization: `Bearer ${pollCfg.apiKey}` },
          signal: AbortSignal.timeout(30000),
        });
        if (authRes.ok) {
          const buf = Buffer.from(await authRes.arrayBuffer());
          const ct = authRes.headers.get('content-type') || 'image/jpeg';
          if (buf.length >= 1000 && ct.startsWith('image/')) {
            return {
              url: `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`,
              mimeType: ct.split(';')[0],
              model: 'Pollinations Pro (Authenticated)',
            };
          }
        }
      } catch {
        // fall through to public endpoint
      }
    }

    const fallUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${dimW}&height=${dimH}&nologo=true&seed=${seed}`;
    const fRes = await fetch(fallUrl, { signal: AbortSignal.timeout(25000) });
    if (!fRes.ok) throw new Error(`Fallback image fetch failed: HTTP ${fRes.status}`);
    const buf = Buffer.from(await fRes.arrayBuffer());
    if (buf.length < 1000) throw new Error('Fallback image buffer too small.');
    return {
      url: `data:image/jpeg;base64,${buf.toString('base64')}`,
      mimeType: 'image/jpeg',
      model: 'Flux.1 / SDXL Zero-Quota SOTA',
    };
  };

  if (!process.env.GEMINI_API_KEY?.trim()) {
    try {
      const fallback = await fetchFallbackImage();
      res.json({
        ok: true,
        id: crypto.randomUUID(),
        imageUrl: fallback.url,
        mimeType: fallback.mimeType,
        prompt,
        aspectRatio,
        model: fallback.model,
      });
      return;
    } catch (err) {
      res.status(503).json({ error: 'Gemini API key is not configured and fallback failed.' });
      return;
    }
  }

  try {
    const fallback = await fetchFallbackImage();
    res.json({
      ok: true,
      id: crypto.randomUUID(),
      imageUrl: fallback.url,
      mimeType: fallback.mimeType,
      prompt,
      aspectRatio,
      model: fallback.model,
    });
  } catch (err) {
    const info = formatGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/generate-video', async (req: Request, res: Response) => {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    res.status(503).json({ error: 'Gemini API key is not configured in Settings > Secrets.' });
    return;
  }

  const body = (req.body || {}) as {
    prompt?: unknown;
    aspectRatio?: unknown;
    duration?: unknown;
    resolution?: unknown;
    referenceImage?: unknown;
  };
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    res.status(400).json({ error: 'Please describe the video you want to generate.' });
    return;
  }
  if (prompt.length > 2000) {
    res.status(400).json({ error: 'Prompt is too long (max 2,000 characters).' });
    return;
  }

  const rawRatio = typeof body.aspectRatio === 'string' ? body.aspectRatio.trim() : '16:9';
  const aspectRatio = ALLOWED_VIDEO_RATIOS.has(rawRatio) ? rawRatio : '16:9';
  const targetSec = parseVideoDurationSeconds(body.duration);
  const durationLabel = `${targetSec}s`;
  const rawRes = typeof body.resolution === 'string' ? body.resolution.trim().toLowerCase() : '1080p';
  const resolution = ['360p', '720p', '1080p', '4k'].includes(rawRes) ? rawRes : '1080p';
  const refImg = parseReferenceImageDataUrl(body.referenceImage);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oj-longvid-'));

  try {
    const mediaBetaAi = createGeminiMediaBetaClient();

    const extractVideoBuffer = async (
      videoPart: { data?: string; uri?: string; mime_type?: string } | undefined,
      status?: string
    ): Promise<{ buffer: Buffer; mimeType: string }> => {
      let mimeType = videoPart?.mime_type || 'video/mp4';
      if (videoPart?.data) {
        return { buffer: Buffer.from(videoPart.data, 'base64'), mimeType };
      }
      if (videoPart?.uri) {
        const parsedUri = new URL(videoPart.uri);
        if (
          parsedUri.protocol !== 'https:' ||
          parsedUri.hostname !== 'generativelanguage.googleapis.com'
        ) {
          throw new Error(`Unexpected video output host: ${parsedUri.origin}`);
        }
        const upstream = await fetch(parsedUri, {
          headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
        });
        if (!upstream.ok) {
          throw new Error(`Video download failed: HTTP ${upstream.status}`);
        }
        const ct = upstream.headers.get('content-type');
        if (ct && ct.startsWith('video/')) mimeType = ct.split(';')[0].trim();
        return { buffer: Buffer.from(await upstream.arrayBuffer()), mimeType };
      }
      throw new Error(
        `No video was returned (status: ${status ?? 'unknown'}). Try adjusting your prompt.`
      );
    };

    // Short clips (3s–15s): direct single Gemini Omni Flash generation
    if (targetSec <= 15) {
      const input = refImg
        ? [
            { type: 'image' as const, mime_type: refImg.mimeType, data: refImg.data },
            { type: 'text' as const, text: prompt },
          ]
        : prompt;

      const interaction = await mediaBetaAi.interactions.create(
        {
          model: VIDEO_MODEL_ID,
          input,
          background: false,
          store: false,
          stream: false,
          response_format: {
            type: 'video',
            aspect_ratio: aspectRatio,
            duration: durationLabel,
            resolution,
          },
        },
        { timeout: 300_000 }
      );

      const { buffer: videoBuffer, mimeType } = await extractVideoBuffer(
        interaction.output_video,
        interaction.status
      );

      const mediaId = crypto.randomUUID();
      generatedVideoStore.set(mediaId, {
        buffer: videoBuffer,
        mimeType,
        createdAt: Date.now(),
      });
      pruneVideoStore();

      res.json({
        ok: true,
        id: mediaId,
        videoUrl: `/api/media/${mediaId}`,
        mimeType,
        prompt,
        aspectRatio,
        duration: durationLabel,
        requestedSeconds: targetSec,
        segments: 1,
        model: VIDEO_MODEL_ID,
      });
      return;
    }

    // Long videos (16s–120s): seamless Omni extension up to 30s per chapter, then last-frame continuation + FFmpeg stitch
    const chapterFiles: string[] = [];
    let totalGeneratedSec = 0;
    let apiCalls = 0;
    const maxApiCalls = 12;
    let nextRefImg: { mimeType: string; data: string } | null = refImg;
    let finalMime = 'video/mp4';

    while (totalGeneratedSec < targetSec - 0.5 && apiCalls < maxApiCalls) {
      const remaining = Math.round(targetSec - totalGeneratedSec);
      const chapterStartDur = Math.min(15, Math.max(3, remaining));
      const willExtendChapter = remaining > 15;
      const chapterInput = nextRefImg
        ? [
            { type: 'image' as const, mime_type: nextRefImg.mimeType, data: nextRefImg.data },
            {
              type: 'text' as const,
              text:
                chapterFiles.length === 0
                  ? prompt
                  : `Continue the scene seamlessly from this exact frame with consistent lighting and motion: ${prompt}`,
            },
          ]
        : prompt;

      apiCalls += 1;
      const firstTurn = await mediaBetaAi.interactions.create(
        {
          model: VIDEO_MODEL_ID,
          input: chapterInput,
          background: false,
          store: willExtendChapter,
          stream: false,
          response_format: {
            type: 'video',
            aspect_ratio: aspectRatio,
            duration: `${chapterStartDur}s`,
            resolution,
          },
        },
        { timeout: 300_000 }
      );

      const firstClip = await extractVideoBuffer(firstTurn.output_video, firstTurn.status);
      finalMime = firstClip.mimeType;
      let chapterPath = path.join(tmpDir, `chapter_${chapterFiles.length}.mp4`);
      fs.writeFileSync(chapterPath, firstClip.buffer);
      let chapterDur = (await probeVideoDurationSec(chapterPath)) || chapterStartDur;
      let lastInteractionId = firstTurn.id;

      // Extend within this chapter via previous_interaction_id up to 30s
      while (
        totalGeneratedSec + chapterDur < targetSec - 0.5 &&
        chapterDur < 29.5 &&
        lastInteractionId &&
        apiCalls < maxApiCalls
      ) {
        const chapterLeft = Math.round(targetSec - (totalGeneratedSec + chapterDur));
        const extSec = Math.min(10, Math.max(3, chapterLeft));
        if (chapterDur + extSec > 30 && chapterDur >= 27) break;

        apiCalls += 1;
        const extTurn = await mediaBetaAi.interactions.create(
          {
            model: VIDEO_MODEL_ID,
            previous_interaction_id: lastInteractionId,
            input: `Continue the scene seamlessly: ${prompt}`,
            background: false,
            store: totalGeneratedSec + chapterDur + extSec < targetSec - 0.5 && chapterDur + extSec < 29,
            stream: false,
            response_format: {
              type: 'video',
              duration: `${extSec}s`,
            },
          },
          { timeout: 300_000 }
        );
        const extClip = await extractVideoBuffer(extTurn.output_video, extTurn.status);
        const extPath = path.join(tmpDir, `ext_${apiCalls}.mp4`);
        fs.writeFileSync(extPath, extClip.buffer);
        const extDur = (await probeVideoDurationSec(extPath)) || extSec;
        lastInteractionId = extTurn.id;

        if (extDur >= chapterDur + 1.5) {
          // Omni returned the combined extended clip
          chapterPath = extPath;
          chapterDur = extDur;
        } else {
          // Omni returned only the continuation tail — append it as its own chapter segment
          chapterFiles.push(chapterPath);
          totalGeneratedSec += chapterDur;
          chapterPath = extPath;
          chapterDur = extDur;
        }
      }

      chapterFiles.push(chapterPath);
      totalGeneratedSec += chapterDur;

      if (totalGeneratedSec < targetSec - 0.5) {
        const framePath = path.join(tmpDir, `frame_${chapterFiles.length}.jpg`);
        nextRefImg = await extractLastFrameBase64(chapterPath, framePath);
      }
    }

    const outPath = path.join(tmpDir, 'final.mp4');
    const finalBuffer = await concatMp4Files(chapterFiles, outPath, tmpDir);
    const actualSec =
      chapterFiles.length > 1
        ? Math.round((await probeVideoDurationSec(outPath)) || totalGeneratedSec)
        : Math.round(totalGeneratedSec);

    const mediaId = crypto.randomUUID();
    generatedVideoStore.set(mediaId, {
      buffer: finalBuffer,
      mimeType: chapterFiles.length > 1 ? 'video/mp4' : finalMime,
      createdAt: Date.now(),
    });
    pruneVideoStore();

    res.json({
      ok: true,
      id: mediaId,
      videoUrl: `/api/media/${mediaId}`,
      mimeType: chapterFiles.length > 1 ? 'video/mp4' : finalMime,
      prompt,
      aspectRatio,
      duration: `${actualSec || targetSec}s`,
      requestedSeconds: targetSec,
      segments: chapterFiles.length,
      model: VIDEO_MODEL_ID,
    });
  } catch (err) {
    const info = formatGeminiError(err);
    res.status(info.status).json({ error: info.message });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

function readBuildMeta() {
  const isProd = process.env.NODE_ENV === 'production';
  const metaPath = path.resolve(APP_ROOT_DIR, 'dist', 'build-meta.json');

  if (fs.existsSync(metaPath)) {
    try {
      const stat = fs.statSync(metaPath);
      if (cachedBuildMeta && cachedBuildMeta.mtimeMs === stat.mtimeMs) {
        return cachedBuildMeta;
      }
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
        version?: string;
        buildId?: string;
        builtAt?: string;
      };
      const fileBuildId =
        typeof parsed.buildId === 'string' && parsed.buildId.trim()
          ? parsed.buildId.trim()
          : SERVER_BOOT_BUILD_ID;
      cachedBuildMeta = {
        mtimeMs: stat.mtimeMs,
        version: typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : '1.0.0',
        buildId: isProd ? fileBuildId : `${fileBuildId}:${SERVER_BOOT_BUILD_ID}`,
        builtAt: typeof parsed.builtAt === 'string' && parsed.builtAt.trim() ? parsed.builtAt.trim() : new Date().toISOString(),
        devMode: !isProd,
      };
      return cachedBuildMeta;
    } catch {
      // fall through to runtime fallback
    }
  }

  return {
    mtimeMs: 0,
    version: '1.0.0',
    buildId: SERVER_BOOT_BUILD_ID,
    builtAt: new Date().toISOString(),
    devMode: !isProd,
  };
}

function setNoStoreHeaders(res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

app.get('/api/version', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const meta = readBuildMeta();
  res.json({
    version: meta.version,
    buildId: meta.buildId,
    builtAt: meta.builtAt,
    devMode: meta.devMode,
  });
});

const openRouterKeyCooldowns = new Map<string, number>();

function hashKeyId(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
}

function getOpenRouterApiKeys(): string[] {
  const rawSources: Array<string | undefined> = [
    process.env.OPENROUTER_API_KEY,
    process.env.OPENROUTER_API_KEYS,
    process.env.OPENROUTER_FALLBACK_API_KEY,
    process.env.OPENROUTER_API_KEY_2,
    process.env.OPENROUTER_API_KEY_3,
    process.env.OPENROUTER_API_KEY_4,
    process.env.OPENROUTER_API_KEY_5,
    process.env.OPENROUTER_API_KEY_6,
    process.env.OPENROUTER_API_KEY_7,
    process.env.OPENROUTER_API_KEY_8,
    process.env.OPENROUTER_API_KEY_9,
    process.env.OPENROUTER_API_KEY_10,
  ];
  for (const [envName, envVal] of Object.entries(process.env)) {
    if (!envVal) continue;
    const isOpenRouterVar = /OPENROUTER/i.test(envName) && !/BASE|URL|MODEL/i.test(envName);
    const looksLikeOpenRouterKey = /(^|[\r\n,;\s])sk-or-/i.test(envVal);
    if (isOpenRouterVar || looksLikeOpenRouterKey) {
      rawSources.push(envVal);
    }
  }
  const storedOpenRouter = loadCustomStoredKeys().filter(
    (k) => (k.provider === 'openrouter' || k.apiKey.startsWith('sk-or-')) && k.status === 'active'
  );
  for (const s of storedOpenRouter) {
    if (s.apiKey) rawSources.push(s.apiKey);
  }
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const src of rawSources) {
    if (!src) continue;
    for (const part of src.split(/[\r\n,;]+/)) {
      const k = part.trim();
      if (!k || /^MY_/i.test(k) || k.length < 8) continue;
      if (!seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  return keys;
}

function getOrderedOpenRouterKeys(): string[] {
  const all = getOpenRouterApiKeys();
  const now = Date.now();
  const active: string[] = [];
  const cooling: { key: string; until: number }[] = [];

  for (const key of all) {
    const until = openRouterKeyCooldowns.get(hashKeyId(key)) || 0;
    if (until > now) {
      cooling.push({ key, until });
    } else {
      if (until > 0) openRouterKeyCooldowns.delete(hashKeyId(key));
      active.push(key);
    }
  }

  cooling.sort((a, b) => a.until - b.until);
  return [...active, ...cooling.map((c) => c.key)];
}

function markOpenRouterKeyCooldown(apiKey: string, status: number, message: string): void {
  const id = hashKeyId(apiKey);
  const isDailyLimit = /free-models-per-day|daily/i.test(message);
  const isHardCreditOrAuth =
    status === 401 ||
    status === 402 ||
    status === 403 ||
    /credit|quota|insufficient|balance|billing|payment|exhaust|invalid\s+api\s+key|expired|disabled|unauthorized/i.test(
      message
    );
  const ttlMs = isDailyLimit ? 30 * 60 * 1000 : isHardCreditOrAuth ? 5 * 60 * 1000 : 60 * 1000;
  openRouterKeyCooldowns.set(id, Date.now() + ttlMs);
}

app.get('/api/status', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const meta = readBuildMeta();
  const keyCount = getOpenRouterApiKeys().length;
  const customCfg = getCustomGatewayConfig();
  const freeAiCfg = getFreeAiConfig();
  const apinexCfg = getApinexConfig();
  const pollinationsCfg = getPollinationsConfig();
  const experientialCfg = getExperientialConfig();
  const customModelCount = customCfg.configured
    ? customModelCache?.baseUrl === customCfg.baseUrl
      ? customModelCache.models.length
      : (customCfg.configuredModels.length || DEFAULT_CUSTOM_REEL_MODELS.length)
    : 0;
  const freeAiModelCount = freeAiCfg.configured
    ? freeAiModelCache?.baseUrl === freeAiCfg.baseUrl
      ? freeAiModelCache.models.length
      : freeAiCfg.configuredModels.length
    : 0;
  const apinexModelCount = apinexCfg.configured
    ? apinexModelCache?.baseUrl === apinexCfg.baseUrl
      ? apinexModelCache.models.length
      : (apinexCfg.configuredModels.length || DEFAULT_APINEX_MODELS.length)
    : 0;
  const pollinationsModelCount = pollinationsCfg.configured
    ? pollinationsModelCache?.baseUrl === pollinationsCfg.baseUrl
      ? pollinationsModelCache.models.length
      : (pollinationsCfg.configuredModels.length || DEFAULT_POLLINATIONS_MODELS.length)
    : 0;
  const experientialModelCount = experientialCfg.configured
    ? experientialModelCache?.baseUrl === experientialCfg.baseUrl
      ? experientialModelCache.models.length
      : (experientialCfg.configuredModels.length || DEFAULT_EXPERIENTIAL_MODELS.length)
    : 0;
  res.json({
    openRouterConfigured: keyCount > 0,
    openRouterKeyCount: keyCount,
    customConfigured: customCfg.configured,
    customModelCount,
    freeAiConfigured: freeAiCfg.configured,
    freeAiModelCount,
    apinexConfigured: apinexCfg.configured,
    apinexModelCount,
    pollinationsConfigured: pollinationsCfg.configured,
    pollinationsModelCount,
    experientialConfigured: experientialCfg.configured,
    experientialModelCount,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    composioConfigured: Boolean(getComposioApiKey()),
    chatConfigured:
      keyCount > 0 ||
      customCfg.configured ||
      freeAiCfg.configured ||
      apinexCfg.configured ||
      pollinationsCfg.configured ||
      experientialCfg.configured,
    cachedModelCount:
      (modelCache?.models.length ?? 0) +
      customModelCount +
      freeAiModelCount +
      apinexModelCount +
      pollinationsModelCount +
      experientialModelCount,
    version: meta.version,
    buildId: meta.buildId,
  });
});

app.get('/api/keys', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const stored = loadCustomStoredKeys();
  const seenKeyHashes = new Set<string>();
  const result: Array<{
    id: string;
    provider: string;
    providerName: string;
    keyMasked: string;
    baseUrl?: string;
    label: string;
    modelsCount: number;
    sampleModels: string[];
    createdAt: number;
    status: 'active' | 'error';
    lastError?: string;
    source: 'user' | 'secret';
  }> = [];

  for (const item of stored) {
    seenKeyHashes.add(hashKeyId(item.apiKey));
    result.push({
      id: item.id,
      provider: item.provider,
      providerName: item.providerName || item.provider.toUpperCase(),
      keyMasked: maskApiKey(item.apiKey),
      baseUrl: item.baseUrl,
      label: item.label,
      modelsCount: item.modelsCount || 0,
      sampleModels: item.sampleModels || [],
      createdAt: item.createdAt,
      status: item.status,
      lastError: item.lastError,
      source: item.source || 'user',
    });
  }

  // Add Experiential Labs from secret if present
  const expCfg = getExperientialConfig();
  if (expCfg.configured && expCfg.apiKey && !seenKeyHashes.has(hashKeyId(expCfg.apiKey))) {
    seenKeyHashes.add(hashKeyId(expCfg.apiKey));
    result.unshift({
      id: 'secret_experiential',
      provider: 'experiential',
      providerName: 'Experiential Labs',
      keyMasked: maskApiKey(expCfg.apiKey),
      baseUrl: expCfg.baseUrl || DEFAULT_EXPERIENTIAL_BASE_URL,
      label: 'Experiential Labs (Secret: Api)',
      modelsCount: experientialModelCache?.models.length || 320,
      sampleModels: ['aion-2.0', 'claude-fable-5.2', 'gpt-6.2-astra', 'aion-3.0'],
      createdAt: Date.now(),
      status: 'active',
      source: 'secret',
    });
  }

  // Add APInex from secret if present
  const apxCfg = getApinexConfig();
  if (apxCfg.configured && apxCfg.apiKey && !seenKeyHashes.has(hashKeyId(apxCfg.apiKey))) {
    seenKeyHashes.add(hashKeyId(apxCfg.apiKey));
    result.unshift({
      id: 'secret_apinex',
      provider: 'apinex',
      providerName: 'APInex',
      keyMasked: maskApiKey(apxCfg.apiKey),
      baseUrl: apxCfg.baseUrl || DEFAULT_APINEX_BASE_URL,
      label: 'APInex Gateway (Secret)',
      modelsCount: apinexModelCache?.models.length || DEFAULT_APINEX_MODELS.length,
      sampleModels: DEFAULT_APINEX_MODELS,
      createdAt: Date.now(),
      status: 'active',
      source: 'secret',
    });
  }

  // Add Pollinations from secret if present
  const pollCfg = getPollinationsConfig();
  if (pollCfg.configured && pollCfg.apiKey && !seenKeyHashes.has(hashKeyId(pollCfg.apiKey))) {
    seenKeyHashes.add(hashKeyId(pollCfg.apiKey));
    result.unshift({
      id: 'secret_pollinations',
      provider: 'pollinations',
      providerName: 'Pollinations.ai',
      keyMasked: maskApiKey(pollCfg.apiKey),
      baseUrl: pollCfg.baseUrl || DEFAULT_POLLINATIONS_BASE_URL,
      label: 'Pollinations (Secret)',
      modelsCount: pollinationsModelCache?.models.length || DEFAULT_POLLINATIONS_MODELS.length,
      sampleModels: DEFAULT_POLLINATIONS_MODELS,
      createdAt: Date.now(),
      status: 'active',
      source: 'secret',
    });
  }

  // Add FreeAI from secret if present
  const freeCfg = getFreeAiConfig();
  if (freeCfg.configured && freeCfg.apiKey && !seenKeyHashes.has(hashKeyId(freeCfg.apiKey))) {
    seenKeyHashes.add(hashKeyId(freeCfg.apiKey));
    result.unshift({
      id: 'secret_freeai',
      provider: 'freeai',
      providerName: 'FreeAI',
      keyMasked: maskApiKey(freeCfg.apiKey),
      baseUrl: freeCfg.baseUrl || DEFAULT_FREEAI_BASE_URL,
      label: 'FreeAI (Secret)',
      modelsCount: freeAiModelCache?.models.length || 8,
      sampleModels: ['auto/coding:free', 'auto/chat:free', 'auto/reasoning:free'],
      createdAt: Date.now(),
      status: 'active',
      source: 'secret',
    });
  }

  res.json({ keys: result });
});

app.post('/api/keys/add', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const body = (req.body || {}) as {
    apiKey?: unknown;
    provider?: unknown;
    baseUrl?: unknown;
    label?: unknown;
  };
  const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!rawKey) {
    res.status(400).json({ error: 'API key is required.' });
    return;
  }

  const rawProvider = typeof body.provider === 'string' ? body.provider.trim() : undefined;
  const rawBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : undefined;
  const rawLabel = typeof body.label === 'string' ? body.label.trim() : '';

  try {
    const probe = await probeAndDetectApiKey(rawKey, rawProvider, rawBaseUrl);
    const keyId = `key_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const userLabel = rawLabel || `${probe.providerName} (${maskApiKey(rawKey)})`;

    const stored = loadCustomStoredKeys();
    const existingIdx = stored.findIndex((k) => k.apiKey === rawKey);

    const newKeyItem: CustomStoredKey = {
      id: existingIdx >= 0 ? stored[existingIdx].id : keyId,
      provider: probe.provider,
      providerName: probe.providerName,
      apiKey: rawKey,
      baseUrl: probe.baseUrl,
      label: userLabel,
      modelsCount: probe.modelsCount,
      sampleModels: probe.sampleModels,
      createdAt: Date.now(),
      status: 'active',
      source: 'user',
    };

    if (existingIdx >= 0) {
      stored[existingIdx] = newKeyItem;
    } else {
      stored.unshift(newKeyItem);
    }
    saveCustomStoredKeys(stored);

    // Invalidate model caches so /api/models immediately returns new models
    if (probe.provider === 'experiential') experientialModelCache = null;
    else if (probe.provider === 'apinex') apinexModelCache = null;
    else if (probe.provider === 'freeai') freeAiModelCache = null;
    else if (probe.provider === 'pollinations') pollinationsModelCache = null;
    else customModelCache = null;

    res.json({
      ok: true,
      keyId: newKeyItem.id,
      provider: probe.provider,
      providerName: probe.providerName,
      keyMasked: maskApiKey(rawKey),
      baseUrl: probe.baseUrl,
      label: userLabel,
      modelsCount: probe.modelsCount,
      sampleModels: probe.sampleModels,
      topModelId: probe.topModelId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to add and verify API key.';
    res.status(400).json({ error: message });
  }
});

app.delete('/api/keys/:id', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const { id } = req.params;
  const stored = loadCustomStoredKeys();
  const filtered = stored.filter((k) => k.id !== id);
  saveCustomStoredKeys(filtered);

  experientialModelCache = null;
  customModelCache = null;
  apinexModelCache = null;
  freeAiModelCache = null;
  pollinationsModelCache = null;
  modelCache = null;

  res.json({ ok: true, deleted: stored.length - filtered.length });
});

app.post('/api/apinex/verify', async (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const cfg = getApinexConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    res.status(400).json({
      ok: false,
      configured: false,
      error: cfg.error || 'APINEX_API_KEY must be set in Settings -> Secrets.',
    });
    return;
  }
  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const upstream = await fetch(safeUrl.toString(), {
      headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({
        ok: false,
        configured: true,
        status: upstream.status,
        modelCount: 0,
        error: `APInex /models returned HTTP ${upstream.status}.`,
      });
      return;
    }
    let modelIds: string[] = [];
    try {
      const parsed = JSON.parse(text) as { data?: Array<{ id?: unknown }> };
      if (Array.isArray(parsed.data)) {
        modelIds = parsed.data
          .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
          .filter(Boolean)
          .slice(0, 100);
      }
    } catch {
      modelIds = [];
    }
    res.json({ ok: true, configured: true, status: upstream.status, modelCount: modelIds.length, modelIds });
  } catch (err) {
    res.status(502).json({
      ok: false,
      configured: true,
      status: 0,
      modelCount: 0,
      error: err instanceof Error ? err.message : 'APInex verification failed.',
    });
  }
});

app.post('/api/pollinations/verify', async (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const cfg = getPollinationsConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    res.status(400).json({
      ok: false,
      configured: false,
      error: cfg.error || 'POLLINATIONS_API_KEY must be set in Settings -> Secrets.',
    });
    return;
  }
  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const upstream = await fetch(safeUrl.toString(), {
      headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({
        ok: false,
        configured: true,
        status: upstream.status,
        modelCount: 0,
        error: `Pollinations /models returned HTTP ${upstream.status}.`,
      });
      return;
    }
    let modelIds: string[] = [];
    try {
      const parsed = JSON.parse(text) as { data?: Array<{ id?: unknown; name?: unknown }> } | Array<{ id?: unknown; name?: unknown }>;
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
      modelIds = list
        .map((item) => (typeof item?.id === 'string' ? item.id.trim() : typeof item?.name === 'string' ? item.name.trim() : ''))
        .filter(Boolean)
        .slice(0, 100);
    } catch {
      modelIds = [];
    }
    res.json({ ok: true, configured: true, status: upstream.status, modelCount: modelIds.length, modelIds });
  } catch (err) {
    res.status(502).json({
      ok: false,
      configured: true,
      status: 0,
      modelCount: 0,
      error: err instanceof Error ? err.message : 'Pollinations verification failed.',
    });
  }
});

app.post('/api/freeai/verify', async (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const cfg = getFreeAiConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    res.status(400).json({
      ok: false,
      configured: false,
      error: cfg.error || 'FREEAI_API_KEY must be set in Settings -> Secrets.',
    });
    return;
  }

  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const upstream = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({
        ok: false,
        configured: true,
        status: upstream.status,
        modelCount: 0,
        error: `FreeAI /models returned HTTP ${upstream.status}.`,
      });
      return;
    }
    let modelIds: string[] = [];
    try {
      const parsed = JSON.parse(text) as { data?: Array<{ id?: unknown }> };
      if (Array.isArray(parsed.data)) {
        modelIds = parsed.data
          .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
          .filter(Boolean)
          .slice(0, 100);
      }
    } catch {
      modelIds = [];
    }
    res.json({
      ok: true,
      configured: true,
      status: upstream.status,
      modelCount: modelIds.length,
      modelIds,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      configured: true,
      status: 0,
      modelCount: 0,
      error: err instanceof Error ? err.message : 'FreeAI verification failed.',
    });
  }
});

app.post('/api/custom-gateway/verify', async (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const cfg = getCustomGatewayConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    res.status(400).json({
      ok: false,
      configured: false,
      error:
        cfg.error ||
        'CUSTOM_LLM_BASE_URL and CUSTOM_LLM_API_KEY must be set in Settings -> Secrets.',
    });
    return;
  }

  try {
    const safeUrl = await assertSafePublicUrl(`${cfg.baseUrl}/models`);
    const upstream = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({
        ok: false,
        configured: true,
        status: upstream.status,
        modelCount: 0,
        error: `Gateway /models returned HTTP ${upstream.status}.`,
      });
      return;
    }
    let modelCount = 0;
    let modelIds: string[] = [];
    try {
      const parsed = JSON.parse(text) as { data?: Array<{ id?: unknown }> };
      if (Array.isArray(parsed.data)) {
        modelIds = parsed.data
          .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
          .filter(Boolean)
          .slice(0, 100);
        modelCount = modelIds.length;
      }
    } catch {
      modelCount = 0;
    }
    res.json({
      ok: true,
      configured: true,
      status: upstream.status,
      modelCount,
      modelIds,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      configured: true,
      status: 0,
      modelCount: 0,
      error: err instanceof Error ? err.message : 'Custom gateway verification failed.',
    });
  }
});

app.post('/api/openrouter/verify-keys', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const keys = getOpenRouterApiKeys();
  if (!keys.length) {
    res.status(400).json({ ok: false, error: 'No OpenRouter API keys configured.', results: [] });
    return;
  }

  const reqModel =
    typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : 'openrouter/free';
  if (!isFreeModelId(reqModel, modelCache?.models)) {
    res.status(400).json({ ok: false, error: 'Only free models may be tested.' });
    return;
  }

  const referer = process.env.APP_URL || `http://localhost:${PORT}`;
  const results = await Promise.all(
    keys.map(async (apiKey, idx) => {
      let authStatus = 0;
      let authOk = false;
      let isFreeTier: boolean | null = null;
      let limitRemaining: number | null = null;
      let chatStatus = 0;
      let chatOk = false;
      let activeModelUsed: string | null = null;
      let errorMsg: string | null = null;

      try {
        const keyRes = await fetch(`${OPENROUTER_BASE}/key`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(10000),
        });
        authStatus = keyRes.status;
        if (keyRes.ok) {
          authOk = true;
          const keyJson = (await keyRes.json().catch(() => ({}))) as {
            data?: { is_free_tier?: boolean; limit_remaining?: number | null };
          };
          if (typeof keyJson.data?.is_free_tier === 'boolean') {
            isFreeTier = keyJson.data.is_free_tier;
          }
          if (
            typeof keyJson.data?.limit_remaining === 'number' ||
            keyJson.data?.limit_remaining === null
          ) {
            limitRemaining = keyJson.data.limit_remaining;
          }
        } else {
          errorMsg = `Key check HTTP ${keyRes.status}`;
        }
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : 'Key check failed.';
      }

      if (authOk) {
        try {
          const chatRes = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': referer,
              'X-Title': 'OJ AI',
            },
            body: JSON.stringify({
              model: reqModel,
              messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
              max_tokens: 16,
              stream: false,
            }),
            signal: AbortSignal.timeout(25000),
          });
          chatStatus = chatRes.status;
          const text = await chatRes.text();
          if (chatRes.ok) {
            chatOk = true;
            try {
              const parsed = JSON.parse(text) as { model?: string };
              activeModelUsed = parsed.model || reqModel;
            } catch {
              activeModelUsed = reqModel;
            }
          } else {
            try {
              const parsed = JSON.parse(text) as { error?: { message?: string } | string };
              errorMsg =
                typeof parsed.error === 'string'
                  ? parsed.error
                  : parsed.error?.message || `Chat HTTP ${chatRes.status}`;
            } catch {
              errorMsg = `Chat HTTP ${chatRes.status}`;
            }
          }
        } catch (err) {
          errorMsg = err instanceof Error ? err.message : 'Chat test failed.';
        }
      }

      const keyOk = authOk && chatOk;
      if (keyOk) {
        openRouterKeyCooldowns.delete(hashKeyId(apiKey));
      } else {
        markOpenRouterKeyCooldown(apiKey, chatStatus || authStatus, errorMsg || '');
      }

      return {
        slot: idx + 1,
        role: idx === 0 ? 'primary' : 'backup',
        ok: keyOk,
        authOk,
        authStatus,
        chatOk,
        chatStatus,
        model: activeModelUsed || reqModel,
        isFreeTier,
        limitRemaining,
        error: errorMsg,
      };
    })
  );

  const workingCount = results.filter((r) => r.ok).length;
  res.json({
    ok: workingCount > 0,
    allOk: results.every((r) => r.ok),
    keyCount: keys.length,
    workingCount,
    results,
  });
});

app.get('/api/models', async (req: Request, res: Response) => {
  const force = req.query.refresh === '1';
  const [
    openRouterResult,
    customResult,
    freeAiResult,
    apinexResult,
    pollinationsResult,
    experientialResult,
  ] = await Promise.allSettled([
    fetchOpenRouterFreeModels(force),
    fetchCustomGatewayModels(force),
    fetchFreeAiModels(force),
    fetchApinexModels(force),
    fetchPollinationsModels(force),
    fetchExperientialModels(force),
  ]);

  const openRouterModels = openRouterResult.status === 'fulfilled' ? openRouterResult.value : [];
  const customModels = customResult.status === 'fulfilled' ? customResult.value : [];
  const freeAiModels = freeAiResult.status === 'fulfilled' ? freeAiResult.value : [];
  const apinexModels = apinexResult.status === 'fulfilled' ? apinexResult.value : [];
  const pollinationsModels =
    pollinationsResult.status === 'fulfilled' ? pollinationsResult.value : [];
  const experientialModels =
    experientialResult.status === 'fulfilled' ? experientialResult.value : [];

  if (
    openRouterResult.status === 'rejected' &&
    customModels.length === 0 &&
    freeAiModels.length === 0 &&
    apinexModels.length === 0 &&
    pollinationsModels.length === 0 &&
    experientialModels.length === 0
  ) {
    const message =
      openRouterResult.reason instanceof Error
        ? openRouterResult.reason.message
        : 'Failed to load models.';
    res.status(502).json({ error: message, models: [] });
    return;
  }

  const seen = new Set<string>();
  const combined: CachedModel[] = [];
  for (const m of [
    ...experientialModels,
    ...apinexModels,
    ...pollinationsModels,
    ...customModels,
    ...freeAiModels,
    ...openRouterModels,
  ]) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    combined.push(m);
  }

  res.json({
    models: combined.map(({ rank: _rank, ...rest }) => rest),
    fetchedAt:
      Math.max(
        modelCache?.fetchedAt ?? 0,
        customModelCache?.fetchedAt ?? 0,
        freeAiModelCache?.fetchedAt ?? 0,
        apinexModelCache?.fetchedAt ?? 0,
        pollinationsModelCache?.fetchedAt ?? 0,
        experientialModelCache?.fetchedAt ?? 0
      ) || Date.now(),
    count: combined.length,
    customCount:
      customModels.length +
      freeAiModels.length +
      apinexModels.length +
      pollinationsModels.length +
      experientialModels.length,
    freeAiCount: freeAiModels.length,
    apinexCount: apinexModels.length,
    pollinationsCount: pollinationsModels.length,
    experientialCount: experientialModels.length,
  });
});

const modelFailureCooldowns = new Map<string, number>();

function markModelFailureCooldown(modelId: string, ttlMs = 90_000): void {
  if (!modelId || modelId === 'openrouter/free') return;
  modelFailureCooldowns.set(modelId, Date.now() + ttlMs);
}

function isModelCoolingDown(modelId: string): boolean {
  const until = modelFailureCooldowns.get(modelId) || 0;
  if (until > Date.now()) return true;
  if (until > 0) modelFailureCooldowns.delete(modelId);
  return false;
}

function isQuotaOrCreditError(status: number, message: string): boolean {
  if ([400, 401, 402, 403, 404, 408, 409, 422, 429, 500, 502, 503, 504].includes(status)) {
    // Only treat 400/422 as fallback-eligible when not a malformed local payload error
    if (status === 400 || status === 422) {
      return /provider|endpoint|model|tool|function|credit|quota|balance|limit|overloaded|busy|capacity|unavailable|not found|timeout|reasoning|stream|image|vision|context/i.test(
        message
      );
    }
    return true;
  }
  return /credit|quota|insufficient|balance|rate.?limit|limit\s+exceeded|exhaust|overloaded|queue|busy|capacity|unavailable|not found|no endpoints|provider returned error|timed out|timeout|aborted|empty stream|empty response|payment|billing|unauthorized|api\s*key/i.test(
    message
  );
}

function isKeyLevelError(status: number, message: string): boolean {
  if ([401, 402, 403, 429].includes(status)) return true;
  return /credit|quota|insufficient|balance|rate.?limit|limit\s+exceeded|exhaust|payment|billing|unauthorized|invalid\s+api\s+key|expired|disabled/i.test(
    message
  );
}

function extractChatErrorMessage(raw: Record<string, unknown>): string | null {
  const err = raw.error;
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err && typeof err === 'object') {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  return null;
}

function looksLikeTokenSalad(text: string): boolean {
  const sample = (text || '').trim().slice(0, 700);
  if (sample.length < 40) return false;
  const scriptChecks = [
    /[\u0400-\u04FF]/, // Cyrillic
    /[\u0600-\u06FF]/, // Arabic
    /[\uAC00-\uD7AF\u1100-\u11FF]/, // Hangul
    /[\u0900-\u097F]/, // Devanagari
    /[\u0980-\u09FF]/, // Bengali
    /[\u0C00-\u0C7F]/, // Telugu
    /[\u0530-\u058F]/, // Armenian
    /[\u0590-\u05FF]/, // Hebrew
    /[\u0E00-\u0E7F]/, // Thai
    /[\u0370-\u03FF]/, // Greek
    /[\u3040-\u30FF]/, // Kana
    /[\u4E00-\u9FFF]/, // CJK
  ];
  let matched = 0;
  for (const re of scriptChecks) {
    if (re.test(sample)) matched += 1;
  }
  if (matched >= 4) return true;
  if (matched >= 3 && /[a-zA-Z]{2,}/.test(sample)) return true;
  return false;
}

function isChatCompletionEmpty(raw: Record<string, unknown>): boolean {
  const choices = Array.isArray(raw.choices) ? (raw.choices as Array<Record<string, unknown>>) : [];
  if (!choices.length) return true;
  const msg = (choices[0]?.message || {}) as Record<string, unknown>;
  const content = typeof msg.content === 'string' ? msg.content.trim() : '';
  const reasoning =
    typeof msg.reasoning === 'string'
      ? msg.reasoning.trim()
      : typeof msg.reasoning_content === 'string'
      ? msg.reasoning_content.trim()
      : '';
  const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  return !content && !reasoning && toolCalls.length === 0;
}

function isChatCompletionGlitched(raw: Record<string, unknown>): boolean {
  const choices = Array.isArray(raw.choices) ? (raw.choices as Array<Record<string, unknown>>) : [];
  if (!choices.length) return false;
  const msg = (choices[0]?.message || {}) as Record<string, unknown>;
  const content = typeof msg.content === 'string' ? msg.content : '';
  const reasoning =
    typeof msg.reasoning === 'string'
      ? msg.reasoning
      : typeof msg.reasoning_content === 'string'
      ? msg.reasoning_content
      : '';
  return looksLikeTokenSalad(content) || (!content.trim() && looksLikeTokenSalad(reasoning));
}

async function pipeUpstreamSseWithPeek(
  upstream: globalThis.Response,
  req: Request,
  res: Response,
  sendSseHeaders: () => void,
  canFallback: boolean
): Promise<{ ok: true } | { ok: false; reason: string; headersAlreadySent: boolean }> {
  const reader = upstream.body?.getReader();
  if (!reader) {
    return { ok: false, reason: 'Upstream returned no stream body.', headersAlreadySent: false };
  }

  const decoder = new TextDecoder();
  const bufferedChunks: Uint8Array[] = [];
  let lineBuffer = '';
  let postFlushLineBuffer = '';
  let headersSent = false;
  let sawMeaningfulEvent = false;
  let sawToolCall = false;
  let peekText = '';
  let peekReasoning = '';
  const peekDeadline = Date.now() + 8_000;

  const flushBufferedAndOpen = () => {
    if (headersSent) return;
    headersSent = true;
    sendSseHeaders();
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    for (const c of bufferedChunks) {
      res.write(c);
    }
    bufferedChunks.length = 0;
  };

  let clientClosed = false;
  const onClose = () => {
    clientClosed = true;
    reader.cancel().catch(() => {});
  };
  req.on('close', onClose);

  const readChunkWithTimeout = async (ms: number) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Upstream stream timed out waiting for output.')), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  try {
    while (!clientClosed) {
      const waitMs = headersSent ? 90_000 : canFallback ? 25_000 : 60_000;
      const { done, value } = await readChunkWithTimeout(waitMs);
      if (done) {
        if (!headersSent) {
          if (looksLikeTokenSalad(peekText)) {
            return {
              ok: false,
              reason: 'Model emitted corrupted output; switching to a clean model.',
              headersAlreadySent: false,
            };
          }
          if (sawMeaningfulEvent || !canFallback) {
            flushBufferedAndOpen();
            if (!res.writableEnded) res.end();
            return { ok: true };
          }
          return {
            ok: false,
            reason: 'Upstream closed stream before returning content.',
            headersAlreadySent: false,
          };
        }
        if (!res.writableEnded) res.end();
        return { ok: true };
      }

      if (!value || value.byteLength === 0) continue;

      if (headersSent) {
        postFlushLineBuffer += decoder.decode(value, { stream: true });
        const postLines = postFlushLineBuffer.split('\n');
        postFlushLineBuffer = postLines.pop() || '';
        let midGlitch = false;
        for (const rl of postLines) {
          const ln = rl.trim();
          if (!ln.startsWith('data:')) continue;
          const ps = ln.slice(5).trim();
          if (!ps || ps === '[DONE]') continue;
          try {
            const p = JSON.parse(ps) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const dContent = p.choices?.[0]?.delta?.content;
            if (typeof dContent === 'string' && dContent) {
              peekText += dContent;
              if (peekText.length >= 48 && peekText.length <= 900 && looksLikeTokenSalad(peekText)) {
                midGlitch = true;
                break;
              }
            }
          } catch {
            // ignore
          }
        }
        if (midGlitch) {
          reader.cancel().catch(() => {});
          if (!res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({
                error: { message: 'Model emitted corrupted token output.' },
              })}\n\n`
            );
            res.end();
          }
          return { ok: false, reason: 'Model emitted corrupted token output.', headersAlreadySent: true };
        }
        res.write(value);
        continue;
      }

      bufferedChunks.push(value);
      lineBuffer += decoder.decode(value, { stream: true });
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() || '';

      let earlyError: string | null = null;
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const payloadStr = line.slice(5).trim();
        if (!payloadStr || payloadStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payloadStr) as Record<string, unknown>;
          const errMsg = extractChatErrorMessage(parsed);
          if (errMsg) {
            earlyError = errMsg;
            break;
          }
          const choices = Array.isArray(parsed.choices)
            ? (parsed.choices as Array<{ delta?: { content?: string; reasoning?: string; reasoning_content?: string; tool_calls?: unknown[] } }>)
            : [];
          if (choices.length > 0) {
            sawMeaningfulEvent = true;
            const delta = choices[0]?.delta;
            if (typeof delta?.content === 'string') peekText += delta.content;
            if (typeof delta?.reasoning === 'string') peekReasoning += delta.reasoning;
            if (typeof delta?.reasoning_content === 'string') peekReasoning += delta.reasoning_content;
            if (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) sawToolCall = true;
          }
        } catch {
          // ignore partial/malformed SSE peek chunk
        }
      }

      if (looksLikeTokenSalad(peekText) || (!peekText.trim() && looksLikeTokenSalad(peekReasoning))) {
        if (canFallback) {
          reader.cancel().catch(() => {});
          return {
            ok: false,
            reason: 'Model emitted corrupted token output; switching to a healthier model.',
            headersAlreadySent: false,
          };
        }
      }

      if (earlyError && canFallback) {
        reader.cancel().catch(() => {});
        return { ok: false, reason: earlyError, headersAlreadySent: false };
      }

      const enoughToJudge =
        sawToolCall ||
        peekText.length >= 72 ||
        (sawMeaningfulEvent && Date.now() >= peekDeadline - 4_000) ||
        Date.now() >= peekDeadline;
      if (earlyError || enoughToJudge) {
        flushBufferedAndOpen();
      }
    }

    if (!res.writableEnded && headersSent) res.end();
    return { ok: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Stream interrupted.';
    if (!headersSent) {
      return { ok: false, reason, headersAlreadySent: false };
    }
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ error: { message: reason } })}\n\n`);
      res.end();
    }
    return { ok: false, reason, headersAlreadySent: true };
  } finally {
    req.off('close', onClose);
  }
}

app.post('/api/chat', async (req: Request, res: Response) => {
  res.setTimeout?.(0);
  const orderedKeys = getOrderedOpenRouterKeys();
  const customCfg = getCustomGatewayConfig();
  const freeAiCfg = getFreeAiConfig();
  const apinexCfg = getApinexConfig();
  const pollinationsCfg = getPollinationsConfig();
  const experientialCfg = getExperientialConfig();
  if (
    !orderedKeys.length &&
    !(customCfg.configured && customCfg.baseUrl) &&
    !(freeAiCfg.configured && freeAiCfg.baseUrl) &&
    !(apinexCfg.configured && apinexCfg.baseUrl) &&
    !(pollinationsCfg.configured && pollinationsCfg.baseUrl) &&
    !(experientialCfg.configured && experientialCfg.baseUrl)
  ) {
    res.status(400).json({
      error:
        'No LLM API key is configured on the server. Add OPENROUTER_API_KEY, APINEX_API_KEY, POLLINATIONS_API_KEY, FREEAI_API_KEY, or CUSTOM_LLM_BASE_URL + CUSTOM_LLM_API_KEY in Settings -> Secrets.',
      code: 'MISSING_API_KEY',
    });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) {
    res.status(400).json({ error: 'At least one message is required.' });
    return;
  }

  const requestedModel =
    typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'openrouter/free';
  const explicitFreeAiPrefix = /^freeai\//i.test(requestedModel);
  const explicitApinexPrefix = /^apinex\//i.test(requestedModel);
  const explicitPollinationsPrefix = /^pollinations\//i.test(requestedModel);
  const explicitExperientialPrefix = /^experiential\//i.test(requestedModel);

  const resolvedApinexModelId = explicitApinexPrefix
    ? await resolveApinexModelId(requestedModel)
    : null;
  const resolvedPollinationsModelId =
    !resolvedApinexModelId && explicitPollinationsPrefix
      ? await resolvePollinationsModelId(requestedModel)
      : null;
  const resolvedFreeAiModelId =
    !resolvedApinexModelId && !resolvedPollinationsModelId && explicitFreeAiPrefix
      ? await resolveFreeAiModelId(requestedModel)
      : null;
  const resolvedExperientialModelId =
    !resolvedApinexModelId && !resolvedPollinationsModelId && !resolvedFreeAiModelId && explicitExperientialPrefix
      ? await resolveExperientialModelId(requestedModel)
      : null;
  const resolvedCustomModelId =
    !resolvedApinexModelId &&
    !resolvedPollinationsModelId &&
    !resolvedFreeAiModelId &&
    !resolvedExperientialModelId
      ? await resolveCustomGatewayModelId(requestedModel)
      : null;
  const fallbackExperientialModelId =
    !resolvedApinexModelId &&
    !resolvedPollinationsModelId &&
    !resolvedFreeAiModelId &&
    !resolvedCustomModelId &&
    !resolvedExperientialModelId &&
    (requestedModel.toLowerCase().startsWith('aion') || requestedModel.toLowerCase().startsWith('fable'))
      ? await resolveExperientialModelId(requestedModel)
      : null;
  const fallbackFreeAiModelId =
    !resolvedApinexModelId &&
    !resolvedPollinationsModelId &&
    !resolvedFreeAiModelId &&
    !resolvedCustomModelId &&
    !resolvedExperientialModelId &&
    !fallbackExperientialModelId
      ? await resolveFreeAiModelId(requestedModel)
      : null;

  const activeApinexModelId = resolvedApinexModelId;
  const activePollinationsModelId = resolvedPollinationsModelId;
  const activeFreeAiModelId = resolvedFreeAiModelId || fallbackFreeAiModelId;
  const activeExperientialModelId = resolvedExperientialModelId || fallbackExperientialModelId;

  const useApinexGateway = Boolean(activeApinexModelId);
  const usePollinationsGateway = !useApinexGateway && Boolean(activePollinationsModelId);
  const useFreeAiGateway = !useApinexGateway && !usePollinationsGateway && Boolean(activeFreeAiModelId);
  const useExperientialGateway =
    !useApinexGateway && !usePollinationsGateway && !useFreeAiGateway && Boolean(activeExperientialModelId);
  const useCustomGateway =
    !useApinexGateway &&
    !usePollinationsGateway &&
    !useFreeAiGateway &&
    !useExperientialGateway &&
    Boolean(resolvedCustomModelId);

  if (
    !useApinexGateway &&
    !usePollinationsGateway &&
    !useExperientialGateway &&
    !useCustomGateway &&
    !useFreeAiGateway &&
    !isFreeModelId(requestedModel, modelCache?.models)
  ) {
    res.status(400).json({
      error: `Model "${requestedModel}" is blocked because OJ AI enforces zero-cost OpenRouter models (:free or openrouter/free).`,
      code: 'NON_FREE_MODEL_BLOCKED',
    });
    return;
  }

  const autoFallback = body.auto_fallback !== false;
  const stream = body.stream !== false;
  const clampNum = (v: unknown, min: number, max: number, fallback?: number) => {
    if (typeof v !== 'number' || Number.isNaN(v)) return fallback;
    return Math.min(max, Math.max(min, v));
  };

  const basePayload: Record<string, unknown> = {
    messages,
    stream,
  };

  const rawTemperature = clampNum(body.temperature, 0, 2);
  const temperature = rawTemperature !== undefined ? Math.min(1.0, rawTemperature) : 0.6;
  const topP = clampNum(body.top_p, 0, 1);
  const maxTokens = clampNum(body.max_tokens, 64, 32768);
  const frequencyPenalty = clampNum(body.frequency_penalty, -2, 2);
  const presencePenalty = clampNum(body.presence_penalty, -2, 2);

  basePayload.temperature = temperature;
  if (topP !== undefined) basePayload.top_p = topP;
  if (maxTokens !== undefined) basePayload.max_tokens = Math.floor(maxTokens);
  if (frequencyPenalty !== undefined) basePayload.frequency_penalty = frequencyPenalty;
  if (presencePenalty !== undefined) basePayload.presence_penalty = presencePenalty;

  if (Array.isArray(body.tools) && body.tools.length > 0) {
    basePayload.tools = body.tools;
    basePayload.tool_choice = body.tool_choice || 'auto';
  }

  const UPSTREAM_CHAT_TIMEOUT_MS = 30 * 60 * 1000;
  const failedModels: { model: string; status: number; reason: string }[] = [];

  const callGatewayOnce = async (
    safeUrl: URL,
    apiKey: string,
    payload: Record<string, unknown>,
    gatewayLabel: string
  ) => {
    const fetchOnce = (bodyObj: Record<string, unknown>) =>
      fetch(safeUrl.toString(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyObj),
        redirect: 'error',
        signal: AbortSignal.timeout(UPSTREAM_CHAT_TIMEOUT_MS),
      });

    let upstream = await fetchOnce(payload);
    if ((upstream.status === 503 || upstream.status === 429) && !res.headersSent) {
      await upstream.body?.cancel().catch(() => {});
      await new Promise((r) => setTimeout(r, 1100));
      upstream = await fetchOnce(payload);
    }

    if (!upstream.ok && payload.tools) {
      const errorText = await upstream.text();
      let parsedError = errorText;
      try {
        const j = JSON.parse(errorText) as { error?: { message?: string } | string; message?: string };
        if (typeof j.error === 'string') parsedError = j.error;
        else if (j.error?.message) parsedError = j.error.message;
        else if (j.message) parsedError = j.message;
      } catch {
        // leave as plain text
      }
      const lowerErr = String(parsedError || '').toLowerCase();
      const isToolUnsupported =
        (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) &&
        (lowerErr.includes('tool') || lowerErr.includes('function') || lowerErr.includes('stream'));

      if (isToolUnsupported) {
        const retryPayload: Record<string, unknown> = { ...payload };
        delete retryPayload.tools;
        delete retryPayload.tool_choice;
        upstream = await fetchOnce(retryPayload);
      } else {
        return {
          ok: false as const,
          status: upstream.status,
          error: parsedError || `${gatewayLabel} gateway error ${upstream.status}`,
        };
      }
    }

    if (!upstream.ok) {
      const errorText = await upstream.text();
      let parsedError = errorText;
      try {
        const j = JSON.parse(errorText) as { error?: { message?: string } | string; message?: string };
        if (typeof j.error === 'string') parsedError = j.error;
        else if (j.error?.message) parsedError = j.error.message;
        else if (j.message) parsedError = j.message;
      } catch {
        // leave as plain text
      }
      return {
        ok: false as const,
        status: upstream.status,
        error: parsedError || `${gatewayLabel} gateway error ${upstream.status}`,
      };
    }

    return { ok: true as const, upstream };
  };

  const activeGatewayCfg = useExperientialGateway
    ? experientialCfg
    : useApinexGateway
    ? apinexCfg
    : usePollinationsGateway
    ? pollinationsCfg
    : useFreeAiGateway
    ? freeAiCfg
    : customCfg;
  const activeGatewayModelId = useExperientialGateway
    ? activeExperientialModelId
    : useApinexGateway
    ? activeApinexModelId
    : usePollinationsGateway
    ? activePollinationsModelId
    : useFreeAiGateway
    ? activeFreeAiModelId
    : resolvedCustomModelId;
  const activeGatewayProvider = useExperientialGateway
    ? 'experiential'
    : useApinexGateway
    ? 'apinex'
    : usePollinationsGateway
    ? 'pollinations'
    : useFreeAiGateway
    ? 'freeai'
    : 'custom';

  const hasAnyOtherProvider =
    orderedKeys.length > 0 ||
    (!useExperientialGateway && experientialCfg.configured) ||
    (!useApinexGateway && apinexCfg.configured) ||
    (!usePollinationsGateway && pollinationsCfg.configured) ||
    (!useFreeAiGateway && freeAiCfg.configured);

  if (
    (useExperientialGateway || useApinexGateway || usePollinationsGateway || useCustomGateway || useFreeAiGateway) &&
    activeGatewayModelId &&
    activeGatewayCfg.configured &&
    activeGatewayCfg.baseUrl
  ) {
    const canFallbackFromGateway = autoFallback && hasAnyOtherProvider;
    try {
      const safeUrl = await assertSafePublicUrl(`${activeGatewayCfg.baseUrl}/chat/completions`);
      const payload: Record<string, unknown> = {
        ...basePayload,
        model: activeGatewayModelId,
      };
      const gwResult = await callGatewayOnce(
        safeUrl,
        activeGatewayCfg.apiKey,
        payload,
        activeGatewayProvider
      );

      if (!gwResult.ok) {
        failedModels.push({ model: requestedModel, status: gwResult.status, reason: gwResult.error });
        if (!canFallbackFromGateway || !isQuotaOrCreditError(gwResult.status, gwResult.error)) {
          res.status(gwResult.status).json({ error: gwResult.error, failedModels });
          return;
        }
      } else if (!stream) {
        const data = (await gwResult.upstream.json().catch(() => ({}))) as Record<string, unknown>;
        const errMsg = extractChatErrorMessage(data);
        const glitched = isChatCompletionGlitched(data);
        if (errMsg || glitched || (canFallbackFromGateway && isChatCompletionEmpty(data))) {
          const reason = glitched
            ? `${activeGatewayProvider} returned corrupted output.`
            : errMsg || `${activeGatewayProvider} returned an empty response.`;
          failedModels.push({ model: requestedModel, status: 502, reason });
          if (!canFallbackFromGateway) {
            res.status(502).json({ error: reason, failedModels });
            return;
          }
        } else {
          res.setHeader('X-OJ-Active-Model', requestedModel);
          res.setHeader('X-OJ-Provider', activeGatewayProvider);
          res.json(data);
          return;
        }
      } else {
        const pipeRes = await pipeUpstreamSseWithPeek(
          gwResult.upstream,
          req,
          res,
          () => {
            res.setHeader('X-OJ-Active-Model', requestedModel);
            res.setHeader('X-OJ-Provider', activeGatewayProvider);
          },
          canFallbackFromGateway
        );
        if (pipeRes.ok || pipeRes.headersAlreadySent) return;
        failedModels.push({ model: requestedModel, status: 502, reason: pipeRes.reason });
        if (!canFallbackFromGateway) {
          res.status(502).json({ error: pipeRes.reason, failedModels });
          return;
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : `${activeGatewayProvider} gateway request failed.`;
      failedModels.push({ model: requestedModel, status: 502, reason: message });
      if (!(canFallbackFromGateway && !res.headersSent)) {
        if (!res.headersSent) {
          res.status(502).json({ error: message, failedModels });
        } else {
          res.write(`data: ${JSON.stringify({ error: { message } })}\n\n`);
          res.end();
        }
        return;
      }
    }
  }

  const requestedFallbacks = Array.isArray(body.models)
    ? body.models
        .filter(
          (m): m is string =>
            typeof m === 'string' && m.trim().length > 0 && isFreeModelId(m, modelCache?.models)
        )
        .slice(0, 8)
    : [];

  const cachedPool = (modelCache?.models || [])
    .filter(
      (m) =>
        !m.customGateway &&
        !m.freeAiGateway &&
        !m.apinexGateway &&
        !m.pollinationsGateway &&
        !m.experientialGateway
    )
    .map((m) => m.id);
  const usedDirectGateway =
    useExperientialGateway ||
    useApinexGateway ||
    usePollinationsGateway ||
    useCustomGateway ||
    useFreeAiGateway;
  // Never put raw 'openrouter/free' first when Auto Router is selected — OpenRouter's random roulette picks broken/token-salad free models.
  const isAutoRouter = requestedModel === 'openrouter/free';
  const curatedWithoutRouter = TOP_FREE_IDS.filter((m) => m !== 'openrouter/free');
  const rawQueue = autoFallback
    ? Array.from(
        new Set([
          ...(usedDirectGateway || isAutoRouter ? [] : [requestedModel]),
          ...requestedFallbacks.filter((m) => m !== 'openrouter/free'),
          ...curatedWithoutRouter,
          ...cachedPool.filter((m) => m !== 'openrouter/free'),
          'openrouter/free',
        ])
      ).slice(0, 12)
    : [requestedModel];

  // Prefer models not currently on cooldown while always keeping at least all candidates in order
  const candidateQueue = autoFallback
    ? [
        ...rawQueue.filter((m) => !isModelCoolingDown(m)),
        ...rawQueue.filter((m) => isModelCoolingDown(m)),
      ].slice(0, 10)
    : rawQueue;

  const referer = process.env.APP_URL || `http://localhost:${PORT}`;
  let keyFailedBefore = false;

  const hasCrossProviderSafetyNet =
    autoFallback &&
    (experientialCfg.configured ||
      apinexCfg.configured ||
      pollinationsCfg.configured ||
      freeAiCfg.configured);

  if (orderedKeys.length > 0) {
    for (let i = 0; i < candidateQueue.length; i++) {
      const candidate = candidateQueue[i];
      const remainingForRouter = candidateQueue.slice(i, i + 3);
      const hasMoreModels = i < candidateQueue.length - 1 || hasCrossProviderSafetyNet;

      for (let kIdx = 0; kIdx < orderedKeys.length; kIdx++) {
        const apiKey = orderedKeys[kIdx];
        const hasAnotherKey = kIdx < orderedKeys.length - 1;
        const canFallbackFurther = autoFallback && (hasMoreModels || hasAnotherKey);
        const payload: Record<string, unknown> = {
          ...basePayload,
          model: candidate,
        };
        if (!hasAnotherKey && remainingForRouter.length > 1) {
          payload.models = remainingForRouter;
        }

        try {
          const callOpenRouter = (bodyObj: Record<string, unknown>) =>
            fetch(`${OPENROUTER_BASE}/chat/completions`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': referer,
                'X-Title': 'OJ AI',
              },
              body: JSON.stringify(bodyObj),
              signal: AbortSignal.timeout(UPSTREAM_CHAT_TIMEOUT_MS),
            });

          let upstream = await callOpenRouter(payload);
          if ((upstream.status === 503 || upstream.status === 429) && !res.headersSent) {
            await upstream.body?.cancel().catch(() => {});
            await new Promise((r) => setTimeout(r, 900));
            upstream = await callOpenRouter(payload);
          }

          if (!upstream.ok && payload.tools) {
            const errorText = await upstream.text();
            let parsedError = errorText;
            try {
              const j = JSON.parse(errorText) as { error?: { message?: string } | string; message?: string };
              if (typeof j.error === 'string') parsedError = j.error;
              else if (j.error?.message) parsedError = j.error.message;
              else if (j.message) parsedError = j.message;
            } catch {
              // leave as plain text
            }
            const lowerErr = String(parsedError || '').toLowerCase();
            const isToolUnsupported =
              (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) &&
              (lowerErr.includes('tool') ||
                lowerErr.includes('function') ||
                lowerErr.includes('no endpoints found') ||
                lowerErr.includes('provider returned error'));

            if (isToolUnsupported) {
              const retryPayload: Record<string, unknown> = {
                ...basePayload,
                model: candidate,
              };
              delete retryPayload.tools;
              delete retryPayload.tool_choice;
              upstream = await callOpenRouter(retryPayload);
            } else {
              const msg = parsedError || `OpenRouter error ${upstream.status}`;
              if (isKeyLevelError(upstream.status, msg)) {
                markOpenRouterKeyCooldown(apiKey, upstream.status, msg);
                keyFailedBefore = true;
                if (hasAnotherKey) continue;
              } else {
                markModelFailureCooldown(candidate);
              }
              failedModels.push({ model: candidate, status: upstream.status, reason: msg });

              if (autoFallback && (i < candidateQueue.length - 1 || freeAiCfg.configured) && isQuotaOrCreditError(upstream.status, msg)) {
                break;
              }

              res.status(upstream.status).json({
                error: msg,
                failedModels,
              });
              return;
            }
          }

          if (!upstream.ok) {
            const errorText = await upstream.text();
            let parsedError = errorText;
            try {
              const j = JSON.parse(errorText) as { error?: { message?: string } | string; message?: string };
              if (typeof j.error === 'string') parsedError = j.error;
              else if (j.error?.message) parsedError = j.error.message;
              else if (j.message) parsedError = j.message;
            } catch {
              // leave as plain text
            }

            const msg = parsedError || `OpenRouter error ${upstream.status}`;
            if (isKeyLevelError(upstream.status, msg)) {
              markOpenRouterKeyCooldown(apiKey, upstream.status, msg);
              keyFailedBefore = true;
              if (hasAnotherKey) continue;
            } else {
              markModelFailureCooldown(candidate);
            }
            failedModels.push({ model: candidate, status: upstream.status, reason: msg });

            if (autoFallback && (i < candidateQueue.length - 1 || freeAiCfg.configured) && isQuotaOrCreditError(upstream.status, msg)) {
              break;
            }

            res.status(upstream.status).json({
              error: msg,
              failedModels,
            });
            return;
          }

          const applySuccessHeaders = () => {
            if (keyFailedBefore || kIdx > 0) {
              res.setHeader('X-OJ-Key-Failover', 'backup');
            }
            if (candidate !== requestedModel) {
              res.setHeader('X-OJ-Switched-From', requestedModel);
              res.setHeader('X-OJ-Active-Model', candidate);
              res.setHeader(
                'X-OJ-Switch-Reason',
                encodeURIComponent(
                  failedModels[0]?.reason?.slice(0, 140) || 'Previous model unavailable or rate-limited'
                )
              );
            } else {
              res.setHeader('X-OJ-Active-Model', candidate);
            }
          };

          if (!stream) {
            const data = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
            const errMsg = extractChatErrorMessage(data);
            const glitched = isChatCompletionGlitched(data);
            if (errMsg || glitched || (canFallbackFurther && isChatCompletionEmpty(data))) {
              const reason = glitched
                ? 'Model emitted corrupted token output.'
                : errMsg || 'Model returned an empty response.';
              if (isKeyLevelError(502, reason)) {
                markOpenRouterKeyCooldown(apiKey, 429, reason);
                keyFailedBefore = true;
                if (hasAnotherKey) continue;
              } else {
                markModelFailureCooldown(candidate);
              }
              failedModels.push({ model: candidate, status: 502, reason });
              if (canFallbackFurther) break;
              res.status(502).json({ error: reason, failedModels });
              return;
            }

            applySuccessHeaders();
            res.json({
              ...data,
              ...(candidate !== requestedModel
                ? {
                    ojSwitchedFrom: requestedModel,
                    ojActiveModel: candidate,
                    ojSwitchReason:
                      failedModels[0]?.reason?.slice(0, 140) ||
                      'Previous model unavailable or rate-limited',
                  }
                : {}),
            });
            return;
          }

          const pipeRes = await pipeUpstreamSseWithPeek(
            upstream,
            req,
            res,
            applySuccessHeaders,
            canFallbackFurther
          );
          if (pipeRes.ok || pipeRes.headersAlreadySent) return;

          if (isKeyLevelError(502, pipeRes.reason)) {
            markOpenRouterKeyCooldown(apiKey, 429, pipeRes.reason);
            keyFailedBefore = true;
            if (hasAnotherKey) continue;
          } else {
            markModelFailureCooldown(candidate);
          }
          failedModels.push({ model: candidate, status: 502, reason: pipeRes.reason });
          if (canFallbackFurther) break;
          res.status(502).json({ error: pipeRes.reason, failedModels });
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Upstream OpenRouter request failed.';
          if (hasAnotherKey && !res.headersSent) {
            keyFailedBefore = true;
            continue;
          }
          markModelFailureCooldown(candidate);
          failedModels.push({ model: candidate, status: 502, reason: message });
          if (autoFallback && (i < candidateQueue.length - 1 || hasCrossProviderSafetyNet) && !res.headersSent) {
            break;
          }
          if (!res.headersSent) {
            res.status(502).json({ error: message, failedModels });
          } else {
            res.write(`data: ${JSON.stringify({ error: { message } })}\n\n`);
            res.end();
          }
          return;
        }
      }
    }
  }

  // Final safety net: cross-provider fallback across APInex -> Pollinations -> FreeAI
  if (autoFallback && !res.headersSent) {
    const safetyBackups: Array<{
      provider: string;
      cfg: { configured: boolean; apiKey: string; baseUrl: string | null };
      rawModel: string;
      fullModel: string;
    }> = [];
    if (!useApinexGateway && apinexCfg.configured && apinexCfg.baseUrl) {
      const firstApx =
        apinexModelCache?.models?.[0]?.id.replace(/^apinex\//i, '') ||
        apinexCfg.configuredModels[0] ||
        DEFAULT_APINEX_MODELS[0];
      safetyBackups.push({
        provider: 'apinex',
        cfg: apinexCfg,
        rawModel: firstApx,
        fullModel: `apinex/${firstApx}`,
      });
    }
    if (!usePollinationsGateway && pollinationsCfg.configured && pollinationsCfg.baseUrl) {
      const firstPol =
        pollinationsModelCache?.models?.[0]?.id.replace(/^pollinations\//i, '') ||
        pollinationsCfg.configuredModels[0] ||
        DEFAULT_POLLINATIONS_MODELS[0];
      safetyBackups.push({
        provider: 'pollinations',
        cfg: pollinationsCfg,
        rawModel: firstPol,
        fullModel: `pollinations/${firstPol}`,
      });
    }
    if (!useFreeAiGateway && freeAiCfg.configured && freeAiCfg.baseUrl) {
      safetyBackups.push({
        provider: 'freeai',
        cfg: freeAiCfg,
        rawModel: 'auto/chat:free',
        fullModel: 'freeai/auto/chat:free',
      });
    }

    for (const backup of safetyBackups) {
      if (res.headersSent) break;
      try {
        const safeUrl = await assertSafePublicUrl(`${backup.cfg.baseUrl}/chat/completions`);
        const gwResult = await callGatewayOnce(
          safeUrl,
          backup.cfg.apiKey,
          { ...basePayload, model: backup.rawModel },
          backup.provider
        );
        if (!gwResult.ok) {
          failedModels.push({ model: backup.fullModel, status: gwResult.status, reason: gwResult.error });
          continue;
        }
        const applyFallbackHeaders = () => {
          res.setHeader('X-OJ-Switched-From', requestedModel);
          res.setHeader('X-OJ-Active-Model', backup.fullModel);
          res.setHeader('X-OJ-Provider', backup.provider);
          res.setHeader(
            'X-OJ-Switch-Reason',
            encodeURIComponent(
              failedModels[0]?.reason?.slice(0, 140) || `Switched to ${backup.provider} backup`
            )
          );
        };
        if (!stream) {
          const data = (await gwResult.upstream.json().catch(() => ({}))) as Record<string, unknown>;
          if (
            !extractChatErrorMessage(data) &&
            !isChatCompletionEmpty(data) &&
            !isChatCompletionGlitched(data)
          ) {
            applyFallbackHeaders();
            res.json({
              ...data,
              ojSwitchedFrom: requestedModel,
              ojActiveModel: backup.fullModel,
              ojSwitchReason:
                failedModels[0]?.reason?.slice(0, 140) || `Switched to ${backup.provider} backup`,
            });
            return;
          }
        } else {
          const pipeRes = await pipeUpstreamSseWithPeek(
            gwResult.upstream,
            req,
            res,
            applyFallbackHeaders,
            backup !== safetyBackups[safetyBackups.length - 1]
          );
          if (pipeRes.ok || pipeRes.headersAlreadySent) return;
        }
      } catch {
        // try next safety backup
      }
    }
  }

  if (
    !orderedKeys.length &&
    !freeAiCfg.configured &&
    !apinexCfg.configured &&
    !pollinationsCfg.configured
  ) {
    res.status(400).json({
      error:
        'No LLM API key is configured on the server. Add OPENROUTER_API_KEY, APINEX_API_KEY, POLLINATIONS_API_KEY, or FREEAI_API_KEY in Settings -> Secrets.',
      code: 'MISSING_API_KEY',
      failedModels,
    });
    return;
  }

  res.status(429).json({
    error:
      failedModels[0]?.reason
        ? `Models could not complete right now (${failedModels[0].reason}). Please try again.`
        : 'All configured models reached their credit, quota, or rate limits. Please try again shortly.',
    failedModels,
  });
});

// ---------------------------------------------------------------------------
// MCP JSON-RPC 2.0 Streamable-HTTP proxy
// ---------------------------------------------------------------------------

function parseMcpResponseBody(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  // Parse SSE-formatted MCP response (data: {...})
  const lines = trimmed.split(/\r?\n/);
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length > 0) {
    const last = dataLines[dataLines.length - 1];
    return JSON.parse(last);
  }
  return JSON.parse(trimmed);
}

async function sendMcpRpc(
  url: string,
  headers: Record<string, string>,
  method: string,
  params: Record<string, unknown>,
  sessionId?: string
): Promise<{ result: unknown; sessionId?: string }> {
  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...sanitizeHeaders(headers),
  };
  if (sessionId) {
    reqHeaders['Mcp-Session-Id'] = sessionId;
  }

  const { response, text } = await safeFetchPublic(url, {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now() + Math.floor(Math.random() * 1000),
      method,
      params,
    }),
  });

  if (!response.ok) {
    throw new Error(`MCP server responded with HTTP ${response.status}: ${text.slice(0, 280)}`);
  }

  const newSessionId = response.headers.get('mcp-session-id') || sessionId;
  const parsed = parseMcpResponseBody(text) as { result?: unknown; error?: { message?: string } } | null;
  if (parsed?.error) {
    throw new Error(parsed.error.message || `MCP error in ${method}`);
  }
  return { result: parsed?.result ?? parsed, sessionId: newSessionId };
}

app.post('/api/mcp/connect', async (req: Request, res: Response) => {
  try {
    const body = req.body as { url?: string; headers?: Record<string, string> };
    const url = String(body.url || '').trim();
    const headers = sanitizeHeaders(body.headers);

    await assertSafePublicUrl(url);

    let sessionId: string | undefined;
    let serverInfo: { name?: string; version?: string } | undefined;

    try {
      const init = await sendMcpRpc(url, headers, 'initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'OJ AI', version: '1.0.0' },
      });
      sessionId = init.sessionId;
      const initObj = init.result as { serverInfo?: { name?: string; version?: string } } | null;
      serverInfo = initObj?.serverInfo;
    } catch {
      // Some lightweight stateless MCP endpoints skip initialize and accept tools/list directly
    }

    const toolsRes = await sendMcpRpc(url, headers, 'tools/list', {}, sessionId);
    const toolsObj = toolsRes.result as { tools?: Array<Record<string, unknown>> } | null;
    const tools = Array.isArray(toolsObj?.tools)
      ? toolsObj.tools.map((t) => ({
          name: String(t.name || ''),
          description: String(t.description || ''),
          inputSchema:
            t.inputSchema && typeof t.inputSchema === 'object'
              ? t.inputSchema
              : { type: 'object', properties: {} },
          enabled: true,
        }))
      : [];

    let resources: unknown[] = [];
    try {
      const r = await sendMcpRpc(url, headers, 'resources/list', {}, sessionId);
      const rObj = r.result as { resources?: unknown[] } | null;
      if (Array.isArray(rObj?.resources)) resources = rObj.resources;
    } catch {
      // Optional capability
    }

    let prompts: unknown[] = [];
    try {
      const p = await sendMcpRpc(url, headers, 'prompts/list', {}, sessionId);
      const pObj = p.result as { prompts?: unknown[] } | null;
      if (Array.isArray(pObj?.prompts)) prompts = pObj.prompts;
    } catch {
      // Optional capability
    }

    res.json({
      serverInfo: serverInfo || {},
      tools: tools.filter((t) => t.name),
      resources,
      prompts,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to connect to MCP server.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/mcp/call', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      url?: string;
      headers?: Record<string, string>;
      name?: string;
      arguments?: Record<string, unknown>;
    };
    const url = String(body.url || '').trim();
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Tool name is required.' });
      return;
    }
    const headers = sanitizeHeaders(body.headers);
    const args =
      body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
        ? body.arguments
        : {};

    await assertSafePublicUrl(url);
    const callRes = await sendMcpRpc(url, headers, 'tools/call', { name, arguments: args });
    res.json({ result: callRes.result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'MCP tool call failed.';
    res.status(400).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// Generic REST / Webhook Connector Proxy (SSRF-hardened)
// ---------------------------------------------------------------------------

app.post('/api/connector/test', async (req: Request, res: Response) => {
  const started = Date.now();
  try {
    const body = req.body as {
      url?: string;
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    };
    const url = String(body.url || '').trim();
    const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
    const method = String(body.method || 'GET').toUpperCase();
    if (!allowedMethods.has(method)) {
      res.status(400).json({ error: `HTTP method "${method}" is not permitted.` });
      return;
    }

    const headers = sanitizeHeaders(body.headers);
    const init: RequestInit = { method, headers };
    if (!['GET', 'HEAD'].includes(method) && typeof body.body === 'string' && body.body.trim()) {
      init.body = body.body;
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }

    const { response, text, finalUrl } = await safeFetchPublic(url, init, 512 * 1024);
    res.json({
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      durationMs: Date.now() - started,
      finalUrl,
      contentType: response.headers.get('content-type') || '',
      body: text.slice(0, 64000),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Connector request failed.';
    res.status(400).json({ error: message, durationMs: Date.now() - started });
  }
});

// ---------------------------------------------------------------------------
// Safe Web Page Fetcher (text extraction)
// ---------------------------------------------------------------------------

function extractPlainTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
  return { title, text: cleaned.slice(0, 16000) };
}

app.post('/api/fetch-url', async (req: Request, res: Response) => {
  try {
    const url = String((req.body as { url?: string })?.url || '').trim();
    const { response, text, finalUrl } = await safeFetchPublic(
      url,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'OJAI/1.0',
          Accept: 'text/html,application/json,text/plain,*/*',
        },
      },
      1024 * 1024
    );

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('html')) {
      const extracted = extractPlainTextFromHtml(text);
      res.json({
        url: finalUrl,
        status: response.status,
        contentType,
        title: extracted.title,
        text: extracted.text,
      });
    } else {
      res.json({
        url: finalUrl,
        status: response.status,
        contentType,
        title: '',
        text: text.slice(0, 16000),
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch URL.';
    res.status(400).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// Real Web Page Browser Proxy (sanitized HTML with nonce-gated link bridge)
// ---------------------------------------------------------------------------

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeHtmlForBrowserFrame(rawHtml: string, baseUrl: string): string {
  const nonce = crypto.randomBytes(16).toString('base64');

  let html = rawHtml;

  // Repeatedly strip script/iframe/object/embed/applet/frame tags to prevent nested tag tricks
  for (let i = 0; i < 3; i += 1) {
    html = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<script\b[^>]*\/?>/gi, '')
      .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, '')
      .replace(/<iframe\b[^>]*\/?>/gi, '')
      .replace(/<frameset\b[^>]*>[\s\S]*?<\/frameset\s*>/gi, '')
      .replace(/<frame\b[^>]*\/?>/gi, '')
      .replace(/<object\b[^>]*>[\s\S]*?<\/object\s*>/gi, '')
      .replace(/<embed\b[^>]*\/?>/gi, '')
      .replace(/<applet\b[^>]*>[\s\S]*?<\/applet\s*>/gi, '')
      .replace(/<base\b[^>]*\/?>/gi, '')
      .replace(
        /<meta\b[^>]*http-equiv\s*=\s*(?:"(?:content-security-policy|refresh|x-frame-options|set-cookie)"|'(?:content-security-policy|refresh|x-frame-options|set-cookie)'|(?:content-security-policy|refresh|x-frame-options|set-cookie))[^>]*\/?>/gi,
        ''
      );
  }

  // Strip inline event handlers and srcdoc attributes
  html = html
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Neutralize javascript:, vbscript:, and data:text/html URLs
  html = html.replace(
    /(\s(?:href|src|action|formaction|xlink:href)\s*=\s*)(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|[^\s>]*?(?:javascript|vbscript):[^\s>]*)/gi,
    '$1"#blocked"'
  );

  const csp = [
    "default-src 'none'",
    "img-src https: http: data: blob:",
    "style-src https: http: 'unsafe-inline'",
    "font-src https: http: data:",
    "media-src https: http:",
    `script-src 'nonce-${nonce}'`,
    "form-action 'none'",
  ].join('; ');

  const headInject = [
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<base href="${escapeHtmlAttr(baseUrl)}">`,
    '<style>img,video,svg{max-width:100%;height:auto;}body{overflow-wrap:break-word;margin:0;}</style>',
  ].join('\n');

  const safeBaseJson = JSON.stringify(baseUrl).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const navBridge = `<script nonce="${nonce}">
(function(){
  var BASE = ${safeBaseJson};
  function resolveHttp(raw) {
    if (!raw) return '';
    var s = String(raw).trim();
    if (!s || s.charAt(0) === '#' || /^(?:javascript|vbscript|data|mailto|tel):/i.test(s)) return '';
    try {
      var u = new URL(s, BASE);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    } catch (err) {}
    return '';
  }
  document.addEventListener('click', function(e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#') return;
    var next = resolveHttp(href);
    if (!next) { e.preventDefault(); return; }
    e.preventDefault();
    window.parent.postMessage({ __ojBrowserNav: true, url: next }, '*');
  }, true);
  document.addEventListener('submit', function(e) {
    var form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    e.preventDefault();
    var method = String(form.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'get') return;
    var actionUrl = resolveHttp(form.getAttribute('action') || BASE);
    if (!actionUrl) return;
    try {
      var dest = new URL(actionUrl);
      var fd = new FormData(form);
      fd.forEach(function(val, key) {
        dest.searchParams.set(String(key), String(val));
      });
      window.parent.postMessage({ __ojBrowserNav: true, url: dest.toString() }, '*');
    } catch (err) {}
  }, true);
})();
</script>`;

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInject}`);
  } else {
    html = `<!doctype html><html><head><meta charset="utf-8">${headInject}</head><body>${html}</body></html>`;
  }

  if (/<\/body\s*>/i.test(html)) {
    html = html.replace(/<\/body\s*>/i, `${navBridge}</body>`);
  } else {
    html += navBridge;
  }

  return html;
}

app.post('/api/browse-page', async (req: Request, res: Response) => {
  try {
    const rawUrl = String((req.body as { url?: string })?.url || '').trim();
    const { response, text, finalUrl } = await safeFetchPublic(
      rawUrl,
      {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      },
      2 * 1024 * 1024
    );

    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('html') || /^\s*<!doctype\s+html|^\s*<html\b/i.test(text);

    if (isHtml) {
      const extracted = extractPlainTextFromHtml(text);
      const html = sanitizeHtmlForBrowserFrame(text, finalUrl);
      res.json({
        url: finalUrl,
        status: response.status,
        contentType,
        isHtml: true,
        title: extracted.title || finalUrl,
        text: extracted.text,
        html,
      });
    } else {
      const safePre = escapeHtmlAttr(text.slice(0, 64000));
      const nonce = crypto.randomBytes(12).toString('base64');
      res.json({
        url: finalUrl,
        status: response.status,
        contentType,
        isHtml: false,
        title: finalUrl,
        text: text.slice(0, 16000),
        html: `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><style>body{margin:16px;font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;color:#0f172a;background:#ffffff;}</style></head><body>${safePre}</body></html>`,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to open page.';
    res.status(400).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// Live Web Search Proxy (DuckDuckGo HTML, zero API key required)
// ---------------------------------------------------------------------------

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function unwrapSearchUrl(rawHref: string): string {
  const cleaned = decodeHtmlEntities(rawHref);
  try {
    const full = cleaned.startsWith('//') ? `https:${cleaned}` : cleaned;
    const parsed = new URL(full);
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) {
      const target = new URL(uddg);
      if (target.protocol === 'https:' || target.protocol === 'http:') {
        return target.toString();
      }
    }
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return '';
}

interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

function appendUniqueResult(list: SearchResultItem[], item: SearchResultItem, limit: number): void {
  if (list.length >= limit) return;
  const cleanUrl = item.url.trim();
  const cleanTitle = item.title.trim();
  if (!cleanUrl || !cleanTitle) return;
  if (!/^https?:\/\//i.test(cleanUrl)) return;
  if (list.some((r) => r.url === cleanUrl)) return;
  list.push({
    title: cleanTitle.slice(0, 180),
    url: cleanUrl,
    snippet: item.snippet.trim().slice(0, 320),
  });
}

async function searchDuckDuckGoHtml(query: string, limit: number): Promise<SearchResultItem[]> {
  const results: SearchResultItem[] = [];
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const { response, text } = await safeFetchPublic(
    searchUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    },
    1024 * 1024
  );

  if (response.status !== 200) return results;

  const blockRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,900})/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(text)) !== null && results.length < limit) {
    const url = unwrapSearchUrl(match[1]);
    if (!url) continue;
    const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ''));
    if (!title) continue;

    const tail = match[3] || '';
    const snipMatch = tail.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    const snippet = snipMatch
      ? decodeHtmlEntities(snipMatch[1].replace(/<[^>]+>/g, '')).slice(0, 320)
      : '';

    appendUniqueResult(results, { title, url, snippet }, limit);
  }
  return results;
}

async function searchDuckDuckGoInstant(query: string, limit: number): Promise<SearchResultItem[]> {
  const results: SearchResultItem[] = [];
  const apiUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;
  const { response, text } = await safeFetchPublic(
    apiUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent': 'OJAI/1.0',
        Accept: 'application/json',
      },
    },
    512 * 1024
  );

  if (!response.ok) return results;

  const data = JSON.parse(text) as {
    Heading?: string;
    AbstractText?: string;
    AbstractURL?: string;
    RelatedTopics?: Array<{
      Text?: string;
      FirstURL?: string;
      Topics?: Array<{ Text?: string; FirstURL?: string }>;
    }>;
  };

  if (data.AbstractURL && data.AbstractText) {
    appendUniqueResult(
      results,
      {
        title: data.Heading || query,
        url: data.AbstractURL,
        snippet: data.AbstractText,
      },
      limit
    );
  }

  const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
  for (const topic of topics) {
    if (results.length >= limit) break;
    if (topic.FirstURL && topic.Text) {
      const parts = topic.Text.split(' - ');
      const title = parts.length > 1 ? parts[0] : topic.Text.slice(0, 80);
      appendUniqueResult(
        results,
        { title, url: topic.FirstURL, snippet: topic.Text },
        limit
      );
    } else if (Array.isArray(topic.Topics)) {
      for (const nested of topic.Topics) {
        if (results.length >= limit) break;
        if (nested.FirstURL && nested.Text) {
          const parts = nested.Text.split(' - ');
          const title = parts.length > 1 ? parts[0] : nested.Text.slice(0, 80);
          appendUniqueResult(
            results,
            { title, url: nested.FirstURL, snippet: nested.Text },
            limit
          );
        }
      }
    }
  }
  return results;
}

async function searchWikipedia(query: string, limit: number): Promise<SearchResultItem[]> {
  const results: SearchResultItem[] = [];
  const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&format=json&srlimit=${limit}`;
  const { response, text } = await safeFetchPublic(
    wikiUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent': 'OJAI/1.0 (https://openrouter.ai)',
        Accept: 'application/json',
      },
    },
    512 * 1024
  );

  if (!response.ok) return results;

  const data = JSON.parse(text) as {
    query?: { search?: Array<{ title?: string; snippet?: string }> };
  };
  const items = Array.isArray(data.query?.search) ? data.query.search : [];
  for (const item of items) {
    if (results.length >= limit) break;
    const title = String(item.title || '').trim();
    if (!title) continue;
    const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
    const snippet = decodeHtmlEntities(String(item.snippet || '').replace(/<[^>]+>/g, ''));
    appendUniqueResult(results, { title, url, snippet }, limit);
  }
  return results;
}

app.post('/api/search', async (req: Request, res: Response) => {
  try {
    const body = req.body as { query?: string; limit?: number };
    const query = String(body.query || '').trim().slice(0, 300);
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    const limit = Math.min(10, Math.max(1, Number(body.limit) || 6));

    let results: SearchResultItem[] = [];
    let source = 'duckduckgo';

    try {
      results = await searchDuckDuckGoHtml(query, limit);
    } catch {
      results = [];
    }

    if (results.length === 0) {
      source = 'duckduckgo-instant+wikipedia';
      try {
        const instant = await searchDuckDuckGoInstant(query, limit);
        for (const item of instant) appendUniqueResult(results, item, limit);
      } catch {
        // continue to Wikipedia fallback
      }

      if (results.length < limit) {
        try {
          const wiki = await searchWikipedia(query, limit - results.length);
          for (const item of wiki) appendUniqueResult(results, item, limit);
        } catch {
          // leave whatever results were gathered
        }
      }
    }

    res.json({
      query,
      count: results.length,
      source,
      results,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Web search failed.';
    res.status(502).json({ error: message, results: [] });
  }
});

const DESKTOP_FILES: Record<string, { relPath: string; downloadName: string; contentType: string }> = {
  workflow: {
    relPath: '.github/workflows/build-desktop.yml',
    downloadName: 'build-desktop.yml',
    contentType: 'text/yaml; charset=utf-8',
  },
  config: {
    relPath: 'electron-builder.json',
    downloadName: 'electron-builder.json',
    contentType: 'application/json; charset=utf-8',
  },
  main: {
    relPath: 'electron/main.cjs',
    downloadName: 'main.cjs',
    contentType: 'application/javascript; charset=utf-8',
  },
  preload: {
    relPath: 'electron/preload.cjs',
    downloadName: 'preload.cjs',
    contentType: 'application/javascript; charset=utf-8',
  },
  nsis: {
    relPath: 'build/installer.nsh',
    downloadName: 'installer.nsh',
    contentType: 'text/plain; charset=utf-8',
  },
  entitlements: {
    relPath: 'build/entitlements.mac.plist',
    downloadName: 'entitlements.mac.plist',
    contentType: 'application/xml; charset=utf-8',
  },
  guide: {
    relPath: 'DESKTOP-BUILD.md',
    downloadName: 'DESKTOP-BUILD.md',
    contentType: 'text/markdown; charset=utf-8',
  },
};

const DESKTOP_KIT_FILES: string[] = [
  '.github/workflows/build-desktop.yml',
  'electron-builder.json',
  'electron/main.cjs',
  'electron/preload.cjs',
  'build/installer.nsh',
  'build/entitlements.mac.plist',
  'DESKTOP-BUILD.md',
  'public/pwa-512x512.png',
];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: { name: string; data: Buffer; mode?: number }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const rawData = entry.data;
    const compressed = zlib.deflateRawSync(rawData, { level: 6 });
    const checksum = crc32(rawData);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // method: deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5821, 12); // mod date (2024-01-01)
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(entry.mode ? 0x0314 : 20, 4); // version made by (Unix when mode set)
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // method: deflate
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5821, 14); // mod date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    const extAttrs = entry.mode ? (((0o100000 | entry.mode) << 16) >>> 0) : 0;
    centralHeader.writeUInt32LE(extAttrs, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

app.get('/api/desktop-kit.zip', (_req: Request, res: Response) => {
  try {
    const baseDir = APP_ROOT_DIR;
    const entries: { name: string; data: Buffer }[] = [];
    for (const relPath of DESKTOP_KIT_FILES) {
      const fullPath = path.resolve(baseDir, relPath);
      if (!fullPath.startsWith(baseDir + path.sep)) continue;
      if (!fs.existsSync(fullPath)) continue;
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      entries.push({
        name: `oj-ai-desktop-build-kit/${relPath}`,
        data: fs.readFileSync(fullPath),
      });
    }

    if (!entries.length) {
      res.status(404).json({ error: 'Desktop build kit files were not found.' });
      return;
    }

    const zipBuf = buildZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="oj-ai-desktop-build-kit.zip"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(zipBuf);
  } catch {
    res.status(500).json({ error: 'Failed to generate desktop build kit archive.' });
  }
});

app.get('/api/desktop-file/:key', (req: Request, res: Response) => {
  const entry = DESKTOP_FILES[String(req.params.key || '')];
  if (!entry) {
    res.status(404).json({ error: 'Unknown desktop build file.' });
    return;
  }
  const baseDir = APP_ROOT_DIR;
  const fullPath = path.resolve(baseDir, entry.relPath);
  if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  res.setHeader('Content-Type', entry.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${entry.downloadName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(fullPath);
});

// ---------------------------------------------------------------------------
// Prebuilt Desktop Installers (.exe & .dmg) — Streaming Upload & Download
// ---------------------------------------------------------------------------

type InstallerSlotKey = 'win-installer' | 'win-portable' | 'mac-dmg';

interface InstallerSlotSpec {
  key: InstallerSlotKey;
  platform: 'windows' | 'mac';
  label: string;
  ext: '.exe' | '.dmg';
  storedFile: string;
  defaultDownloadName: string;
  requirePeHeader: boolean;
}

interface InstallerManifestEntry {
  fileName: string;
  sizeBytes: number;
  version: string;
  sha256: string;
  uploadedAt: string;
}

type InstallerManifest = Partial<Record<InstallerSlotKey, InstallerManifestEntry>>;

const INSTALLERS_DIR = path.resolve(DATA_DIR, 'desktop-installers');
const MAX_INSTALLER_BYTES = 500 * 1024 * 1024;
const MIN_INSTALLER_BYTES = 1024;

const INSTALLER_SLOTS: Record<InstallerSlotKey, InstallerSlotSpec> = {
  'win-installer': {
    key: 'win-installer',
    platform: 'windows',
    label: 'Setup installer (.exe)',
    ext: '.exe',
    storedFile: 'win-installer.exe',
    defaultDownloadName: 'OJ-AI-Setup.exe',
    requirePeHeader: true,
  },
  'win-portable': {
    key: 'win-portable',
    platform: 'windows',
    label: 'Portable (.exe)',
    ext: '.exe',
    storedFile: 'win-portable.exe',
    defaultDownloadName: 'OJ-AI-Portable.exe',
    requirePeHeader: true,
  },
  'mac-dmg': {
    key: 'mac-dmg',
    platform: 'mac',
    label: 'Disk image (.dmg)',
    ext: '.dmg',
    storedFile: 'mac-dmg.dmg',
    defaultDownloadName: 'OJ-AI-macOS.dmg',
    requirePeHeader: false,
  },
};

function getInstallerSlotSpec(rawKey: string): InstallerSlotSpec | null {
  if (Object.prototype.hasOwnProperty.call(INSTALLER_SLOTS, rawKey)) {
    return INSTALLER_SLOTS[rawKey as InstallerSlotKey];
  }
  return null;
}

function ensureInstallersDir(): void {
  if (!fs.existsSync(INSTALLERS_DIR)) {
    fs.mkdirSync(INSTALLERS_DIR, { recursive: true });
  }
}

function resolveInsideInstallersDir(fileName: string): string {
  const fullPath = path.resolve(INSTALLERS_DIR, fileName);
  if (!fullPath.startsWith(INSTALLERS_DIR + path.sep)) {
    throw new Error('Invalid installer path.');
  }
  return fullPath;
}

function sanitizeDownloadFilename(rawName: string, spec: InstallerSlotSpec): string {
  const base = path.basename(rawName.replace(/\\/g, '/')).trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 120);
  if (!cleaned) return spec.defaultDownloadName;
  if (cleaned.toLowerCase().endsWith(spec.ext)) {
    return cleaned;
  }
  return `${cleaned}${spec.ext}`;
}

function sanitizeVersion(rawVersion: string): string {
  return rawVersion
    .trim()
    .replace(/[^a-zA-Z0-9._+-]/g, '')
    .slice(0, 40);
}

function readInstallersManifest(): InstallerManifest {
  try {
    const manifestPath = resolveInsideInstallersDir('manifest.json');
    if (!fs.existsSync(manifestPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as InstallerManifest;
  } catch {
    return {};
  }
}

function writeInstallersManifest(manifest: InstallerManifest): void {
  ensureInstallersDir();
  const manifestPath = resolveInsideInstallersDir('manifest.json');
  const tmpPath = resolveInsideInstallersDir(`manifest.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmpPath, manifestPath);
}

function buildSlotPayload(spec: InstallerSlotSpec, manifest: InstallerManifest) {
  const entry = manifest[spec.key];
  let available = false;
  let actualSize = 0;

  if (entry) {
    try {
      const targetPath = resolveInsideInstallersDir(spec.storedFile);
      if (fs.existsSync(targetPath)) {
        const stat = fs.statSync(targetPath);
        if (stat.isFile() && stat.size > 0) {
          available = true;
          actualSize = stat.size;
        }
      }
    } catch {
      available = false;
    }
  }

  return {
    key: spec.key,
    platform: spec.platform,
    label: spec.label,
    ext: spec.ext,
    available,
    fileName: available && entry ? entry.fileName : null,
    sizeBytes: available ? actualSize : 0,
    version: available && entry ? entry.version : '',
    sha256: available && entry ? entry.sha256 : '',
    uploadedAt: available && entry ? entry.uploadedAt : null,
  };
}

function verifyDesktopUploadAuth(req: Request): boolean {
  const configuredToken = process.env.DESKTOP_UPLOAD_TOKEN?.trim();
  if (!configuredToken) return true;

  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerToken = String(req.headers['x-upload-token'] || '').trim();
  const supplied = bearerToken || headerToken;
  if (!supplied) return false;

  const expectedHash = crypto.createHash('sha256').update(configuredToken, 'utf8').digest();
  const suppliedHash = crypto.createHash('sha256').update(supplied, 'utf8').digest();
  return crypto.timingSafeEqual(expectedHash, suppliedHash);
}

function safeUnlink(filePath: string): void {
  try {
    if (filePath.startsWith(INSTALLERS_DIR + path.sep) && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failures
  }
}

app.get('/api/desktop-installers', (_req: Request, res: Response) => {
  const manifest = readInstallersManifest();
  const slots = (Object.values(INSTALLER_SLOTS) as InstallerSlotSpec[]).map((spec) =>
    buildSlotPayload(spec, manifest)
  );
  res.json({
    slots,
    uploadProtected: Boolean(process.env.DESKTOP_UPLOAD_TOKEN?.trim()),
    maxBytes: MAX_INSTALLER_BYTES,
  });
});

app.post('/api/desktop-installers/:slot', (req: Request, res: Response) => {
  const spec = getInstallerSlotSpec(String(req.params.slot || ''));
  if (!spec) {
    res.status(404).json({ error: 'Unknown installer slot.' });
    return;
  }

  if (!verifyDesktopUploadAuth(req)) {
    res.status(401).json({
      error: 'A valid upload passcode is required to upload or replace desktop installers.',
    });
    return;
  }

  const rawHeaderName = String(req.headers['x-file-name'] || '');
  let decodedName = spec.defaultDownloadName;
  if (rawHeaderName) {
    try {
      decodedName = decodeURIComponent(rawHeaderName);
    } catch {
      decodedName = rawHeaderName;
    }
  }

  const baseInputName = path.basename(decodedName.replace(/\\/g, '/')).trim();
  if (!baseInputName.toLowerCase().endsWith(spec.ext)) {
    res.status(400).json({
      error: `Please upload a real ${spec.ext} file for ${spec.label}.`,
    });
    return;
  }

  const declaredLength = Number(req.headers['content-length'] || 0);
  if (declaredLength > MAX_INSTALLER_BYTES) {
    res.status(413).json({
      error: `File exceeds the ${Math.round(MAX_INSTALLER_BYTES / (1024 * 1024))} MB limit.`,
    });
    return;
  }

  const version = sanitizeVersion(String(req.headers['x-build-version'] || ''));
  const safeFileName = sanitizeDownloadFilename(baseInputName, spec);

  ensureInstallersDir();
  const tmpName = `${spec.key}.${crypto.randomBytes(8).toString('hex')}.uploading`;
  const tmpPath = resolveInsideInstallersDir(tmpName);
  const finalPath = resolveInsideInstallersDir(spec.storedFile);
  const writeStream = fs.createWriteStream(tmpPath);
  const hasher = crypto.createHash('sha256');

  let receivedBytes = 0;
  let headerBytes = Buffer.alloc(0);
  let settled = false;

  const failAndCleanup = (status: number, message: string) => {
    if (settled) return;
    settled = true;
    req.unpipe();
    req.pause();
    writeStream.destroy();
    safeUnlink(tmpPath);
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  };

  req.on('aborted', () => {
    if (!settled) {
      settled = true;
      writeStream.destroy();
      safeUnlink(tmpPath);
    }
  });

  res.on('close', () => {
    if (!settled && !res.writableEnded) {
      settled = true;
      writeStream.destroy();
      safeUnlink(tmpPath);
    }
  });

  writeStream.on('error', () => {
    failAndCleanup(500, 'Failed to write uploaded installer to server storage.');
  });

  req.on('error', () => {
    failAndCleanup(400, 'Upload connection was interrupted.');
  });

  req.on('data', (chunk: Buffer) => {
    if (settled) return;
    receivedBytes += chunk.length;
    if (receivedBytes > MAX_INSTALLER_BYTES) {
      failAndCleanup(
        413,
        `File exceeds the ${Math.round(MAX_INSTALLER_BYTES / (1024 * 1024))} MB limit.`
      );
      return;
    }

    if (headerBytes.length < 2) {
      const needed = 2 - headerBytes.length;
      headerBytes = Buffer.concat([headerBytes, chunk.subarray(0, needed)]);
    }

    hasher.update(chunk);
    if (!writeStream.write(chunk)) {
      req.pause();
      writeStream.once('drain', () => {
        if (!settled) req.resume();
      });
    }
  });

  req.on('end', () => {
    if (settled) return;
    writeStream.end(() => {
      if (settled) return;

      if (receivedBytes < MIN_INSTALLER_BYTES) {
        failAndCleanup(
          400,
          `File is too small to be a valid ${spec.ext} desktop installer.`
        );
        return;
      }

      if (
        spec.requirePeHeader &&
        (headerBytes.length < 2 || headerBytes[0] !== 0x4d || headerBytes[1] !== 0x5a)
      ) {
        failAndCleanup(
          400,
          'This file is not a valid Windows .exe executable. Renamed scripts such as .bat files cannot be uploaded.'
        );
        return;
      }

      try {
        fs.renameSync(tmpPath, finalPath);
        const manifest = readInstallersManifest();
        manifest[spec.key] = {
          fileName: safeFileName,
          sizeBytes: receivedBytes,
          version,
          sha256: hasher.digest('hex'),
          uploadedAt: new Date().toISOString(),
        };
        writeInstallersManifest(manifest);
        settled = true;
        res.status(201).json({
          slot: buildSlotPayload(spec, manifest),
        });
      } catch {
        failAndCleanup(500, 'Could not finalize uploaded installer file.');
      }
    });
  });
});

app.get('/api/desktop-installers/:slot/download', (req: Request, res: Response) => {
  const spec = getInstallerSlotSpec(String(req.params.slot || ''));
  if (!spec) {
    res.status(404).json({ error: 'Unknown installer slot.' });
    return;
  }

  const manifest = readInstallersManifest();
  const entry = manifest[spec.key];
  let finalPath: string;
  try {
    finalPath = resolveInsideInstallersDir(spec.storedFile);
  } catch {
    res.status(404).json({ error: 'Installer not found.' });
    return;
  }

  if (!entry || !fs.existsSync(finalPath)) {
    res.status(404).json({ error: `No ${spec.ext} file has been uploaded for ${spec.label} yet.` });
    return;
  }

  const stat = fs.statSync(finalPath);
  const safeName = sanitizeDownloadFilename(entry.fileName, spec);

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(finalPath);
});

app.delete('/api/desktop-installers/:slot', (req: Request, res: Response) => {
  const spec = getInstallerSlotSpec(String(req.params.slot || ''));
  if (!spec) {
    res.status(404).json({ error: 'Unknown installer slot.' });
    return;
  }

  if (!verifyDesktopUploadAuth(req)) {
    res.status(401).json({
      error: 'A valid upload passcode is required to remove desktop installers.',
    });
    return;
  }

  try {
    const finalPath = resolveInsideInstallersDir(spec.storedFile);
    safeUnlink(finalPath);
    const manifest = readInstallersManifest();
    delete manifest[spec.key];
    writeInstallersManifest(manifest);
    res.json({
      ok: true,
      slot: buildSlotPayload(spec, manifest),
    });
  } catch {
    res.status(500).json({ error: 'Failed to remove installer file.' });
  }
});

// ---------------------------------------------------------------------------
// Direct Browser Launcher Download (Windows / macOS / Linux)
// ---------------------------------------------------------------------------

function resolveSafeLauncherOrigin(req: Request): string {
  const candidates = [
    typeof req.query.origin === 'string' ? req.query.origin.trim() : '',
    process.env.APP_URL ? process.env.APP_URL.trim() : '',
    `${String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim()}://${String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim()}`,
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const origin = parsed.origin;
      // Strict allowlist to prevent shell/batch/desktop-entry injection
      if (/^https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?$/.test(origin)) {
        return origin;
      }
    } catch {
      // Ignore malformed candidate
    }
  }
  return 'http://localhost:3000';
}

app.get('/api/download-launcher/:platform', (req: Request, res: Response) => {
  const platform = String(req.params.platform || '').toLowerCase();
  if (
    platform !== 'windows' &&
    platform !== 'mac' &&
    platform !== 'linux' &&
    platform !== 'ios' &&
    platform !== 'android'
  ) {
    res.status(404).json({ error: 'Unsupported platform. Use windows, mac, linux, ios, or android.' });
    return;
  }

  // Direct iOS Web Clip Configuration Profile (.mobileconfig)
  // Safari automatically shows the native "Allow configuration profile download?" prompt
  // when served with application/x-apple-aspen-config and inline disposition.
  if (platform === 'ios') {
    const appUrl = resolveSafeLauncherOrigin(req);
    const xmlEscapedAppUrl = appUrl
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const clipIconCandidates = [
      path.resolve(APP_ROOT_DIR, 'public/apple-touch-icon.png'),
      path.resolve(APP_ROOT_DIR, 'dist/apple-touch-icon.png'),
      path.resolve(APP_ROOT_DIR, 'public/pwa-192x192.png'),
      path.resolve(APP_ROOT_DIR, 'dist/pwa-192x192.png'),
    ];
    const clipIconPath = clipIconCandidates.find((p) => fs.existsSync(p));
    const iconBase64 = clipIconPath ? fs.readFileSync(clipIconPath).toString('base64') : '';
    const iconLines = iconBase64
      ? `      <key>Icon</key>\n      <data>\n${iconBase64.match(/.{1,72}/g)?.map((l) => `      ${l}`).join('\n') || iconBase64}\n      </data>\n`
      : '';
    const clipUuid = crypto.randomUUID().toUpperCase();
    const profileUuid = crypto.randomUUID().toUpperCase();
    const mobileconfig = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      '  <key>PayloadContent</key>',
      '  <array>',
      '    <dict>',
      '      <key>FullScreen</key>',
      '      <true/>',
      iconLines.trimEnd(),
      '      <key>IsRemovable</key>',
      '      <true/>',
      '      <key>Label</key>',
      '      <string>OJ AI</string>',
      '      <key>PayloadDescription</key>',
      '      <string>Adds OJ AI to your Home Screen as a fullscreen app.</string>',
      '      <key>PayloadDisplayName</key>',
      '      <string>OJ AI</string>',
      '      <key>PayloadIdentifier</key>',
      '      <string>com.ojai.webclip</string>',
      '      <key>PayloadType</key>',
      '      <string>com.apple.webClip.managed</string>',
      '      <key>PayloadUUID</key>',
      `      <string>${clipUuid}</string>`,
      '      <key>PayloadVersion</key>',
      '      <integer>1</integer>',
      '      <key>Precomposed</key>',
      '      <true/>',
      '      <key>URL</key>',
      `      <string>${xmlEscapedAppUrl}/</string>`,
      '    </dict>',
      '  </array>',
      '  <key>PayloadDescription</key>',
      '  <string>Installs the OJ AI standalone app icon on your iPhone or iPad Home Screen.</string>',
      '  <key>PayloadDisplayName</key>',
      '  <string>OJ AI</string>',
      '  <key>PayloadIdentifier</key>',
      '  <string>com.ojai.profile</string>',
      '  <key>PayloadOrganization</key>',
      '  <string>OJ AI</string>',
      '  <key>PayloadRemovalDisallowed</key>',
      '  <false/>',
      '  <key>PayloadType</key>',
      '  <string>Configuration</string>',
      '  <key>PayloadUUID</key>',
      `  <string>${profileUuid}</string>`,
      '  <key>PayloadVersion</key>',
      '  <integer>1</integer>',
      '</dict>',
      '</plist>',
      '',
    ]
      .filter((line) => line !== '')
      .join('\n');

    const buf = Buffer.from(mobileconfig, 'utf8');
    const forceAttachment = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 'application/x-apple-aspen-config');
    res.setHeader(
      'Content-Disposition',
      `${forceAttachment ? 'attachment' : 'inline'}; filename="OJ-AI.mobileconfig"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
    return;
  }

  // Android standalone launcher fallback file
  if (platform === 'android') {
    const appUrl = resolveSafeLauncherOrigin(req);
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="refresh" content="0;url=${appUrl}/" />
<title>OJ AI</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}a{display:inline-block;margin-top:16px;padding:12px 24px;border-radius:12px;background:#fff;color:#000;text-decoration:none;font-weight:600}</style>
</head>
<body>
<div><h1>Opening OJ AI</h1><p>Tap below if it does not open automatically.</p><a href="${appUrl}/">Launch OJ AI</a></div>
</body>
</html>`;
    const buf = Buffer.from(html, 'utf8');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="OJ-AI-Launcher.html"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
    return;
  }

  // Prefer a real uploaded native binary if available
  const manifest = readInstallersManifest();
  if (platform === 'windows' && manifest['win-installer']) {
    try {
      const binPath = resolveInsideInstallersDir(INSTALLER_SLOTS['win-installer'].storedFile);
      if (fs.existsSync(binPath)) {
        res.redirect(302, '/api/desktop-installers/win-installer/download');
        return;
      }
    } catch {
      // Fall through to launcher zip
    }
  }
  if (platform === 'mac' && manifest['mac-dmg']) {
    try {
      const binPath = resolveInsideInstallersDir(INSTALLER_SLOTS['mac-dmg'].storedFile);
      if (fs.existsSync(binPath)) {
        res.redirect(302, '/api/desktop-installers/mac-dmg/download');
        return;
      }
    } catch {
      // Fall through to launcher zip
    }
  }

  const appUrl = resolveSafeLauncherOrigin(req);
  const iconCandidates = [
    path.resolve(APP_ROOT_DIR, 'public/pwa-512x512.png'),
    path.resolve(APP_ROOT_DIR, 'dist/pwa-512x512.png'),
  ];
  const iconPath = iconCandidates.find((p) => fs.existsSync(p));
  const iconBuf = iconPath ? fs.readFileSync(iconPath) : null;

  try {
    let zipName = '';
    const entries: { name: string; data: Buffer; mode?: number }[] = [];

    if (platform === 'windows') {
      zipName = 'OJ-AI-Launcher-Windows.zip';
      const cmdScript = [
        '@echo off',
        'setlocal',
        `set "APP_URL=${appUrl}"`,
        'set "BROWSER="',
        'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
        'if not defined BROWSER if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
        'if not defined BROWSER if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
        'if not defined BROWSER if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
        'if not defined BROWSER if exist "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe"',
        'if not defined BROWSER if exist "%ProgramFiles%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe" set "BROWSER=%ProgramFiles%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"',
        'if not defined BROWSER if exist "%LocalAppData%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe" set "BROWSER=%LocalAppData%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"',
        '',
        'echo Setting up OJ AI desktop and Start Menu shortcuts...',
        'powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $dirs = @([Environment]::GetFolderPath(\'Desktop\'), [Environment]::GetFolderPath(\'Programs\')); foreach ($d in $dirs) { if ($d -and (Test-Path $d)) { $s = $ws.CreateShortcut((Join-Path $d \'OJ AI.lnk\')); if ($env:BROWSER) { $s.TargetPath = $env:BROWSER; $s.Arguments = \'--app=\' + $env:APP_URL } else { $s.TargetPath = $env:APP_URL }; $s.Description = \'OJ AI Standalone App\'; $s.Save() } }"',
        'if defined BROWSER (',
        '  echo Launching OJ AI in standalone window...',
        '  start "" "%BROWSER%" "--app=%APP_URL%"',
        ') else (',
        '  start "" "%APP_URL%"',
        ')',
        'endlocal',
        '',
      ].join('\r\n');

      const urlShortcut = `[InternetShortcut]\r\nURL=${appUrl}\r\n`;
      const readme = [
        'OJ AI Launcher for Windows',
        '==========================',
        '',
        '1. Extract this folder anywhere on your PC.',
        '2. Double-click "Install OJ AI.cmd".',
        '3. A desktop shortcut named "OJ AI" will be created and OJ AI will open in its own dedicated window.',
        '',
        `App URL: ${appUrl}`,
        '',
        'If Windows SmartScreen asks for confirmation, click "More info" -> "Run anyway".',
        '',
      ].join('\r\n');

      entries.push(
        { name: 'OJ-AI-Windows/Install OJ AI.cmd', data: Buffer.from(cmdScript, 'utf8') },
        { name: 'OJ-AI-Windows/OJ AI.url', data: Buffer.from(urlShortcut, 'utf8') },
        { name: 'OJ-AI-Windows/README.txt', data: Buffer.from(readme, 'utf8') }
      );
      if (iconBuf) {
        entries.push({ name: 'OJ-AI-Windows/oj-ai-icon.png', data: iconBuf });
      }
    } else if (platform === 'mac') {
      zipName = 'OJ-AI-Launcher-macOS.zip';
      const macScript = [
        '#!/usr/bin/env bash',
        'set -e',
        'SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"',
        `APP_URL="${appUrl}"`,
        'if [ -w "/Applications" ]; then',
        '  APP_BASE="/Applications"',
        'else',
        '  APP_BASE="$HOME/Applications"',
        '  mkdir -p "$APP_BASE"',
        'fi',
        'APP_DIR="$APP_BASE/OJ AI.app"',
        'mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"',
        '',
        'if [ -f "$SCRIPT_DIR/oj-ai-icon.png" ] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then',
        '  ICONSET="$(mktemp -d)/AppIcon.iconset"',
        '  mkdir -p "$ICONSET"',
        '  sips -z 16 16     "$SCRIPT_DIR/oj-ai-icon.png" --out "$ICONSET/icon_16x16.png" >/dev/null 2>&1 || true',
        '  sips -z 32 32     "$SCRIPT_DIR/oj-ai-icon.png" --out "$ICONSET/icon_16x16@2x.png" >/dev/null 2>&1 || true',
        '  sips -z 128 128   "$SCRIPT_DIR/oj-ai-icon.png" --out "$ICONSET/icon_128x128.png" >/dev/null 2>&1 || true',
        '  sips -z 256 256   "$SCRIPT_DIR/oj-ai-icon.png" --out "$ICONSET/icon_128x128@2x.png" >/dev/null 2>&1 || true',
        '  sips -z 512 512   "$SCRIPT_DIR/oj-ai-icon.png" --out "$ICONSET/icon_512x512.png" >/dev/null 2>&1 || true',
        '  iconutil -c icns "$ICONSET" -o "$APP_DIR/Contents/Resources/AppIcon.icns" >/dev/null 2>&1 || true',
        'fi',
        '',
        'cat > "$APP_DIR/Contents/Info.plist" <<EOF',
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0"><dict>',
        '  <key>CFBundleName</key><string>OJ AI</string>',
        '  <key>CFBundleDisplayName</key><string>OJ AI</string>',
        '  <key>CFBundleIdentifier</key><string>com.ojai.launcher</string>',
        '  <key>CFBundleVersion</key><string>1.0.0</string>',
        '  <key>CFBundlePackageType</key><string>APPL</string>',
        '  <key>CFBundleExecutable</key><string>oj-ai</string>',
        '  <key>CFBundleIconFile</key><string>AppIcon</string>',
        '  <key>LSUIElement</key><false/>',
        '</dict></plist>',
        'EOF',
        '',
        'cat > "$APP_DIR/Contents/MacOS/oj-ai" <<\'EOF\'',
        '#!/usr/bin/env bash',
        `URL="${appUrl}"`,
        'if [ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then',
        '  open -na "Google Chrome" --args "--app=$URL"',
        'elif [ -d "/Applications/Microsoft Edge.app" ] || [ -d "$HOME/Applications/Microsoft Edge.app" ]; then',
        '  open -na "Microsoft Edge" --args "--app=$URL"',
        'elif [ -d "/Applications/Brave Browser.app" ] || [ -d "$HOME/Applications/Brave Browser.app" ]; then',
        '  open -na "Brave Browser" --args "--app=$URL"',
        'else',
        '  open "$URL"',
        'fi',
        'EOF',
        'chmod +x "$APP_DIR/Contents/MacOS/oj-ai"',
        '',
        'echo "Installed OJ AI.app into $APP_BASE"',
        'open "$APP_DIR"',
        '',
      ].join('\n');

      const readme = [
        'OJ AI Launcher for macOS',
        '========================',
        '',
        '1. Double-click the downloaded ZIP to extract it.',
        '2. Right-click "Install OJ AI.command" and choose Open (first time only if macOS asks).',
        '3. "OJ AI.app" will be added to your Applications folder and launch immediately.',
        '',
        `App URL: ${appUrl}`,
        '',
      ].join('\n');

      entries.push(
        { name: 'OJ-AI-macOS/Install OJ AI.command', data: Buffer.from(macScript, 'utf8'), mode: 0o755 },
        { name: 'OJ-AI-macOS/README.txt', data: Buffer.from(readme, 'utf8') }
      );
      if (iconBuf) {
        entries.push({ name: 'OJ-AI-macOS/oj-ai-icon.png', data: iconBuf });
      }
    } else {
      zipName = 'OJ-AI-Launcher-Linux.zip';
      const desktopEntry = [
        '[Desktop Entry]',
        'Version=1.0',
        'Type=Application',
        'Name=OJ AI',
        'Comment=Free AI Workbench & 3D Studio',
        `Exec=sh -c 'for b in google-chrome chromium chromium-browser microsoft-edge brave-browser; do if command -v "$b" >/dev/null 2>&1; then exec "$b" "--app=${appUrl}"; fi; done; exec xdg-open "${appUrl}"'`,
        'Icon=oj-ai',
        'Terminal=false',
        'Categories=Utility;Development;',
        '',
      ].join('\n');

      const installSh = [
        '#!/usr/bin/env bash',
        'set -e',
        'SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"',
        'mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/512x512/apps"',
        'if [ -f "$SCRIPT_DIR/oj-ai-icon.png" ]; then',
        '  cp "$SCRIPT_DIR/oj-ai-icon.png" "$HOME/.local/share/icons/hicolor/512x512/apps/oj-ai.png"',
        'fi',
        'cp "$SCRIPT_DIR/oj-ai.desktop" "$HOME/.local/share/applications/oj-ai.desktop"',
        'chmod +x "$HOME/.local/share/applications/oj-ai.desktop"',
        'echo "Installed OJ AI to your applications menu."',
        'for b in google-chrome chromium chromium-browser microsoft-edge brave-browser; do',
        '  if command -v "$b" >/dev/null 2>&1; then',
        `    nohup "$b" "--app=${appUrl}" >/dev/null 2>&1 &`,
        '    exit 0',
        '  fi',
        'done',
        `nohup xdg-open "${appUrl}" >/dev/null 2>&1 &`,
        '',
      ].join('\n');

      const readme = [
        'OJ AI Launcher for Linux',
        '========================',
        '',
        '1. Extract this folder.',
        '2. Run ./install-oj-ai.sh in a terminal (or copy oj-ai.desktop to ~/.local/share/applications/).',
        '3. Launch OJ AI from your application menu.',
        '',
        `App URL: ${appUrl}`,
        '',
      ].join('\n');

      entries.push(
        { name: 'OJ-AI-Linux/install-oj-ai.sh', data: Buffer.from(installSh, 'utf8'), mode: 0o755 },
        { name: 'OJ-AI-Linux/oj-ai.desktop', data: Buffer.from(desktopEntry, 'utf8'), mode: 0o755 },
        { name: 'OJ-AI-Linux/README.txt', data: Buffer.from(readme, 'utf8') }
      );
      if (iconBuf) {
        entries.push({ name: 'OJ-AI-Linux/oj-ai-icon.png', data: iconBuf });
      }
    }

    const zipBuf = buildZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(zipBuf);
  } catch {
    res.status(500).json({ error: 'Failed to generate launcher package.' });
  }
});

// ---------------------------------------------------------------------------
// Vite Dev Middleware / Production Static Assets
// ---------------------------------------------------------------------------

const NOOP_VITE_CLIENT_JS = `const sheetsMap = new Map();
const noop = () => {};

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
  }
  sheetsMap.delete(id);
}

export function createHotContext() {
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}

export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}

export class ErrorOverlay extends HTMLElement {
  constructor() {
    super();
  }
}
`;

// ---------- Composio Platform SDK Integration (@composio/core) ----------

const composioSessions = new Map<string, { sessionId: string; createdAt: number }>();

const POPULAR_COMPOSIO_APPS = [
  { slug: 'gmail', name: 'Gmail', description: 'Read, search, draft, and send emails in Gmail.' },
  { slug: 'googlecalendar', name: 'Google Calendar', description: 'View availability, create, and update calendar events.' },
  { slug: 'googledrive', name: 'Google Drive', description: 'Search, read, organize, and share Drive files.' },
  { slug: 'googlesheets', name: 'Google Sheets', description: 'Read and append spreadsheet rows and formulas.' },
  { slug: 'slack', name: 'Slack', description: 'Read channels, post messages, and reply in Slack workspaces.' },
  { slug: 'github', name: 'GitHub', description: 'Manage repositories, issues, pull requests, and code.' },
  { slug: 'notion', name: 'Notion', description: 'Search pages, update databases, and create Notion docs.' },
  { slug: 'discord', name: 'Discord', description: 'Send messages and read channels in Discord servers.' },
  { slug: 'linear', name: 'Linear', description: 'Create, triage, and update Linear issues and cycles.' },
  { slug: 'jira', name: 'Jira', description: 'Manage Jira issues, sprints, comments, and workflows.' },
  { slug: 'trello', name: 'Trello', description: 'Create cards, move lists, and update Trello boards.' },
  { slug: 'asana', name: 'Asana', description: 'Manage Asana tasks, projects, and due dates.' },
  { slug: 'hubspot', name: 'HubSpot', description: 'Work with CRM contacts, companies, deals, and notes.' },
  { slug: 'salesforce', name: 'Salesforce', description: 'Query and update Salesforce leads, accounts, and cases.' },
  { slug: 'airtable', name: 'Airtable', description: 'Read, filter, and update Airtable bases and records.' },
  { slug: 'dropbox', name: 'Dropbox', description: 'Browse, upload, and share files stored in Dropbox.' },
  { slug: 'spotify', name: 'Spotify', description: 'Search music, inspect playlists, and control playback.' },
  { slug: 'youtube', name: 'YouTube', description: 'Search videos, channels, playlists, and captions.' },
  { slug: 'hackernews', name: 'Hacker News', description: 'Fetch frontpage stories, top posts, and user info (no sign-in needed).' },
];

const POPULAR_APP_DESC = new Map(POPULAR_COMPOSIO_APPS.map((a) => [a.slug, a.description]));

function getComposioApiKey(): string {
  let raw = (process.env.COMPOSIO_API_KEY || '').trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    raw = raw.slice(1, -1).trim();
  }
  if (/^COMPOSIO_API_KEY\s*=\s*/i.test(raw)) {
    raw = raw.replace(/^COMPOSIO_API_KEY\s*=\s*/i, '').trim();
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
      raw = raw.slice(1, -1).trim();
    }
  }
  if (/^Bearer\s+/i.test(raw)) {
    raw = raw.replace(/^Bearer\s+/i, '').trim();
  }
  return raw;
}

type ComposioCredentialKind = 'missing' | 'masked' | 'consumer_ck' | 'ready';

function getComposioCredentialDiagnostics(): {
  configured: boolean;
  credentialKind: ComposioCredentialKind;
  startsWithAk?: boolean;
  keyLength?: number;
  hasWhitespace?: boolean;
  hint?: string;
} {
  const key = getComposioApiKey();
  if (!key) {
    return {
      configured: false,
      credentialKind: 'missing',
      hint: 'Add your Composio Platform API key (ak_...) as COMPOSIO_API_KEY in Settings -> Secrets.',
    };
  }
  if (/^\*+$|\*\*\*|•••|^your[_-]|^replace[_-]|placeholder/i.test(key) || key.length < 10) {
    return {
      configured: true,
      credentialKind: 'masked',
      startsWithAk: false,
      keyLength: key.length,
      hint: 'COMPOSIO_API_KEY appears masked or incomplete. Copy your full Platform key from dashboard.composio.dev -> Platform -> Getting Started -> Step 1.',
    };
  }
  if (/^ck_/i.test(key)) {
    return {
      configured: true,
      credentialKind: 'consumer_ck',
      startsWithAk: false,
      keyLength: key.length,
      hint: 'Detected a Composio For You consumer key (ck_...). App integrations in OJ AI require a Composio Platform project key (ak_...) from dashboard.composio.dev -> Platform -> Getting Started -> Step 1.',
    };
  }
  return {
    configured: true,
    credentialKind: 'ready',
    startsWithAk: /^ak_/i.test(key),
    keyLength: key.length,
    hasWhitespace: /\s/.test(key),
  };
}

let cachedComposioClient: { apiKey: string; client: Composio } | null = null;

function getComposioClient(): Composio {
  const diag = getComposioCredentialDiagnostics();
  const apiKey = getComposioApiKey();
  if (!apiKey) {
    throw new Error('COMPOSIO_API_KEY is not configured in Settings -> Secrets.');
  }
  if (diag.credentialKind === 'consumer_ck' || diag.credentialKind === 'masked') {
    throw new Error(diag.hint || 'Invalid COMPOSIO_API_KEY.');
  }
  if (cachedComposioClient && cachedComposioClient.apiKey === apiKey) {
    return cachedComposioClient.client;
  }
  const client = new Composio({ apiKey });
  cachedComposioClient = { apiKey, client };
  return client;
}

function sanitizeComposioMessage(msg: string): string {
  return msg.replace(/(ak|ck|sk)_[a-zA-Z0-9_-]{6,}/g, '$1_[REDACTED]');
}

function formatComposioError(err: unknown): { status: number; message: string; upstreamDetail?: string } {
  const diag = getComposioCredentialDiagnostics();
  if (diag.credentialKind === 'consumer_ck' || diag.credentialKind === 'masked') {
    return { status: 401, message: diag.hint || 'Invalid COMPOSIO_API_KEY.' };
  }
  const anyErr = err as { status?: number; message?: string; code?: string; error?: { message?: string } };
  const status = typeof anyErr?.status === 'number' && anyErr.status >= 400 ? anyErr.status : 400;
  const rawDetail = anyErr?.error?.message || (err instanceof Error ? err.message : 'Composio request failed.');
  const upstreamDetail = sanitizeComposioMessage(String(rawDetail));
  let message = upstreamDetail;
  if (status === 401 || /\b401\b|unauthorized|invalid api key/i.test(upstreamDetail)) {
    const formatNote = !diag.startsWithAk
      ? ' Note: the saved key does not start with "ak_" (Platform keys start with "ak_").'
      : diag.hasWhitespace
      ? ' Note: the saved key contains whitespace/newlines.'
      : '';
    message = `Composio rejected the API key (HTTP 401 Unauthorized: ${upstreamDetail}).${formatNote} Copy the Platform project key (ak_...) from dashboard.composio.dev -> Platform -> Getting Started -> Step 1 into Settings -> Secrets as COMPOSIO_API_KEY, then refresh.`;
  }
  return { status, message, upstreamDetail };
}

function validateComposioUserId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(s)) {
    throw new Error('Invalid userId format.');
  }
  return s;
}

function validateComposioSlug(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/^@/, '') : '';
  if (!/^[a-z0-9_-]{1,80}$/.test(s)) {
    throw new Error('Invalid app toolkit slug.');
  }
  return s;
}

async function getComposioSession(userId: string, forceNew = false) {
  const client = getComposioClient();
  const cached = composioSessions.get(userId);
  if (!forceNew && cached && Date.now() - cached.createdAt < 6 * 60 * 60 * 1000) {
    return await client.use(cached.sessionId);
  }
  const session = await client.create(userId);
  composioSessions.set(userId, { sessionId: session.sessionId, createdAt: Date.now() });
  return session;
}

async function withComposioSession<T>(
  userId: string,
  fn: (session: Awaited<ReturnType<typeof getComposioSession>>) => Promise<T>
): Promise<T> {
  const session = await getComposioSession(userId);
  try {
    return await fn(session);
  } catch (err) {
    const anyErr = err as { status?: number };
    if (anyErr?.status === 404) {
      const fresh = await getComposioSession(userId, true);
      return await fn(fresh);
    }
    throw err;
  }
}

app.get('/api/composio/status', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const diag = getComposioCredentialDiagnostics();
  const checkLive = req.query.live === '1';
  if (!checkLive || !diag.configured || diag.credentialKind !== 'ready') {
    res.json({
      configured: diag.configured,
      credentialKind: diag.credentialKind,
      hint: diag.hint,
      popularCount: POPULAR_COMPOSIO_APPS.length,
    });
    return;
  }
  try {
    const session = await getComposioSession('oj_status_probe');
    res.json({
      configured: true,
      credentialKind: 'ready',
      liveVerified: true,
      sessionId: session.sessionId,
      popularCount: POPULAR_COMPOSIO_APPS.length,
    });
  } catch (err) {
    const formatted = formatComposioError(err);
    res.json({
      configured: true,
      credentialKind: diag.credentialKind,
      liveVerified: false,
      hint: formatted.message,
      popularCount: POPULAR_COMPOSIO_APPS.length,
    });
  }
});

app.get('/api/composio/toolkits', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
  const onlyConnected = req.query.connected === '1' || req.query.connected === 'true';
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
  const limitRaw = Number(req.query.limit || 24);
  const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.round(limitRaw))) : 24;

  const diag = getComposioCredentialDiagnostics();
  if (!diag.configured) {
    const q = search.toLowerCase();
    const filtered = POPULAR_COMPOSIO_APPS.filter(
      (a) =>
        !onlyConnected &&
        (!q || a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q) || a.description.toLowerCase().includes(q))
    ).slice(0, limit);
    res.json({
      configured: false,
      items: filtered.map((a) => ({
        ...a,
        connected: false,
        connectedAccountId: null,
        popular: true,
      })),
      nextCursor: null,
      totalItems: filtered.length,
    });
    return;
  }

  try {
    const userId = validateComposioUserId(req.query.userId);
    const result = await withComposioSession(userId, (session) =>
      session.toolkits({
        limit,
        ...(search ? { search } : {}),
        ...(onlyConnected ? { isConnected: true } : {}),
        ...(cursor ? { cursor } : {}),
      })
    );

    const items = (result.items || [])
      .map((it) => {
        const isConnected =
          Boolean(it.connection?.isActive) ||
          (Boolean(it.connection?.connectedAccount?.id) &&
            (!it.connection?.connectedAccount?.status ||
              it.connection.connectedAccount.status.toUpperCase() === 'ACTIVE'));
        return {
          slug: it.slug,
          name: it.name || it.slug,
          description: POPULAR_APP_DESC.get(it.slug) || `${it.name || it.slug} integration via Composio`,
          logo: it.logo,
          connected: isConnected,
          connectedAccountId: it.connection?.connectedAccount?.id ?? null,
          isNoAuth: Boolean(it.isNoAuth),
          authSchemes: it.connection?.authConfig?.mode ? [it.connection.authConfig.mode] : [],
        };
      })
      .filter((i) => i.slug);

    res.json({
      configured: true,
      items,
      nextCursor: result.cursor ?? null,
      totalItems: items.length,
    });
  } catch (err) {
    const formatted = formatComposioError(err);
    res.status(formatted.status).json({
      configured: true,
      error: formatted.message,
      items: [],
    });
  }
});

app.post('/api/composio/connect', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  if (!getComposioApiKey()) {
    res.status(400).json({
      ok: false,
      code: 'COMPOSIO_NOT_CONFIGURED',
      error: 'COMPOSIO_API_KEY is not configured yet. Add it in Settings -> Secrets.',
    });
    return;
  }

  try {
    const userId = validateComposioUserId(req.body?.userId);
    const toolkit = validateComposioSlug(req.body?.toolkit);
    let callbackUrl: string | undefined;
    if (typeof req.body?.callbackUrl === 'string' && req.body.callbackUrl.trim()) {
      const parsedCb = new URL(req.body.callbackUrl.trim());
      const reqHost = req.get('host');
      const allowedHost = process.env.APP_URL ? new URL(process.env.APP_URL).host : reqHost;
      if (parsedCb.protocol !== 'https:' && parsedCb.protocol !== 'http:') {
        throw new Error('Invalid callbackUrl protocol.');
      }
      if (allowedHost && parsedCb.host !== allowedHost) {
        throw new Error('callbackUrl must match this application origin.');
      }
      callbackUrl = parsedCb.toString();
    }

    const connReq = await withComposioSession(userId, (session) =>
      session.authorize(toolkit, callbackUrl ? { callbackUrl } : undefined)
    );
    const redirectUrl = typeof connReq.redirectUrl === 'string' ? connReq.redirectUrl : '';
    if (!redirectUrl) {
      throw new Error(`Could not create Composio connection link for ${toolkit}.`);
    }

    const parsedRedirect = new URL(redirectUrl);
    if (parsedRedirect.protocol !== 'https:') {
      throw new Error('Composio returned a non-HTTPS redirect URL.');
    }

    res.json({
      ok: true,
      toolkit,
      redirectUrl: parsedRedirect.toString(),
      connectedAccountId: typeof connReq.id === 'string' ? connReq.id : null,
    });
  } catch (err) {
    const formatted = formatComposioError(err);
    res.status(formatted.status).json({
      ok: false,
      error: formatted.message,
    });
  }
});

app.post('/api/composio/disconnect', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  if (!getComposioApiKey()) {
    res.status(400).json({ ok: false, error: 'COMPOSIO_API_KEY is not configured.' });
    return;
  }

  try {
    const userId = validateComposioUserId(req.body?.userId);
    const connectedAccountId =
      typeof req.body?.connectedAccountId === 'string' ? req.body.connectedAccountId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{4,100}$/.test(connectedAccountId)) {
      throw new Error('Invalid connectedAccountId.');
    }

    const client = getComposioClient();
    const owned = await client.connectedAccounts.list({ userIds: [userId], limit: 100 });
    const matchesOwner = (owned.items || []).some((acc) => acc.id === connectedAccountId);
    if (!matchesOwner) {
      res.status(403).json({ ok: false, error: 'You cannot disconnect another user’s account.' });
      return;
    }

    await client.connectedAccounts.delete(connectedAccountId);
    res.json({ ok: true });
  } catch (err) {
    const formatted = formatComposioError(err);
    res.status(formatted.status).json({
      ok: false,
      error: formatted.message,
    });
  }
});

app.post('/api/composio/search-tools', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  if (!getComposioApiKey()) {
    res.status(400).json({ ok: false, error: 'COMPOSIO_API_KEY is not configured.' });
    return;
  }

  try {
    const userId = validateComposioUserId(req.body?.userId);
    const useCase = typeof req.body?.useCase === 'string' ? req.body.useCase.trim().slice(0, 500) : '';
    const knownFields =
      typeof req.body?.knownFields === 'string' ? req.body.knownFields.trim().slice(0, 500) : '';
    const toolkits = Array.isArray(req.body?.toolkits)
      ? req.body.toolkits.map((t: unknown) => validateComposioSlug(t))
      : undefined;
    if (!useCase) {
      throw new Error('useCase is required.');
    }

    const queryText = knownFields ? `${useCase} (${knownFields})` : useCase;
    const data = await withComposioSession(userId, (session) =>
      session.search({
        query: queryText,
        ...(toolkits && toolkits.length ? { toolkits } : {}),
      })
    );

    res.json({ ok: true, data });
  } catch (err) {
    const formatted = formatComposioError(err);
    res.status(formatted.status).json({
      ok: false,
      error: formatted.message,
    });
  }
});

app.post('/api/composio/execute', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  if (!getComposioApiKey()) {
    res.status(400).json({ ok: false, error: 'COMPOSIO_API_KEY is not configured.' });
    return;
  }

  try {
    const userId = validateComposioUserId(req.body?.userId);
    const toolSlug =
      typeof req.body?.toolSlug === 'string'
        ? req.body.toolSlug.trim()
        : typeof req.body?.tool_slug === 'string'
        ? req.body.tool_slug.trim()
        : '';
    if (!/^[a-zA-Z0-9_-]{2,120}$/.test(toolSlug)) {
      throw new Error('Invalid toolSlug.');
    }
    const args =
      req.body?.arguments && typeof req.body.arguments === 'object' && !Array.isArray(req.body.arguments)
        ? (req.body.arguments as Record<string, unknown>)
        : {};

    const result = await withComposioSession(userId, (session) => session.execute(toolSlug, args));

    res.json({
      ok: result.resultType === 'completed',
      logId: result.logId,
      resultType: result.resultType,
      error: result.error,
      data: result.data,
    });
  } catch (err) {
    const formatted = formatComposioError(err);
    res.status(formatted.status).json({
      ok: false,
      error: formatted.message,
    });
  }
});

// ---------- Background & Scheduled Chat Runner (works even while user is away from app) ----------

interface ServerBackgroundJob {
  id: string;
  clientKey: string;
  convId: string;
  assistantMsgId: string;
  prompt: string;
  model: string;
  models: string[];
  autoFallback: boolean;
  messages: Array<Record<string, unknown>>;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  composioUserId?: string;
  status: 'pending' | 'running' | 'done' | 'error';
  runAt: number;
  repeatEveryMinutes?: number;
  content?: string;
  reasoning?: string;
  toolCalls?: Array<{
    id: string;
    name: string;
    source: 'local' | 'mcp' | 'rest' | 'composio';
    arguments: string;
    result?: string;
    status: 'running' | 'done' | 'error';
    durationMs?: number;
  }>;
  error?: string;
  createdAt: number;
  completedAt?: number;
}

const BG_JOBS_FILE = path.join(DATA_DIR, 'oj-bg-jobs.json');
const backgroundJobs = new Map<string, ServerBackgroundJob>();
let bgTickBusy = false;

function loadBackgroundJobsFromDisk() {
  try {
    if (!fs.existsSync(BG_JOBS_FILE)) return;
    const raw = fs.readFileSync(BG_JOBS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const job = item as ServerBackgroundJob;
      if (typeof job.id !== 'string' || typeof job.clientKey !== 'string') continue;
      if (job.completedAt && now - job.completedAt > 7 * 24 * 60 * 60 * 1000) continue;
      // Resume any jobs that were mid-flight during a server restart
      if (job.status === 'running') job.status = 'pending';
      backgroundJobs.set(job.id, job);
    }
  } catch {
    // ignore corrupt cache file
  }
}

function saveBackgroundJobsToDisk() {
  try {
    const all = Array.from(backgroundJobs.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 200);
    if (backgroundJobs.size > 200) {
      const keepIds = new Set(all.map((j) => j.id));
      for (const id of backgroundJobs.keys()) {
        if (!keepIds.has(id)) backgroundJobs.delete(id);
      }
    }
    fs.writeFileSync(BG_JOBS_FILE, JSON.stringify(all, null, 2), 'utf8');
  } catch {
    // ignore disk errors
  }
}

loadBackgroundJobsFromDisk();

const SERVER_COMPOSIO_TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'composio_list_apps',
      description: 'Search Composio apps or list connected apps for this user.',
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Optional app name or keyword.' },
          connectedOnly: { type: 'boolean', description: 'True to return only connected apps.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'composio_connect_app',
      description: 'Generate a secure HTTPS Connect Link for a Composio app toolkit.',
      parameters: {
        type: 'object',
        properties: {
          toolkit: { type: 'string', description: 'Toolkit slug such as gmail, github, slack, notion.' },
        },
        required: ['toolkit'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'composio_search_tools',
      description: 'Search executable Composio tools for a user task before calling composio_execute_tool.',
      parameters: {
        type: 'object',
        properties: {
          useCase: { type: 'string', description: 'What the user wants to do with the app.' },
          knownFields: { type: 'string', description: 'Optional known details.' },
        },
        required: ['useCase'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'composio_execute_tool',
      description: 'Execute a specific Composio tool by toolSlug with its arguments object.',
      parameters: {
        type: 'object',
        properties: {
          toolSlug: { type: 'string', description: 'Exact tool slug from composio_search_tools.' },
          arguments: { type: 'object', description: 'Tool arguments object.' },
        },
        required: ['toolSlug'],
      },
    },
  },
];

async function executeServerComposioTool(
  composioUserId: string,
  name: string,
  args: Record<string, unknown>
): Promise<string> {
  if (name === 'composio_list_apps') {
    const search = typeof args.search === 'string' ? args.search.trim().slice(0, 80) : '';
    const isConnected = Boolean(args.connectedOnly);
    const result = await withComposioSession(composioUserId, (session) =>
      session.toolkits({ limit: 25, ...(search ? { search } : {}), ...(isConnected ? { isConnected: true } : {}) })
    );
    return JSON.stringify(
      (result.items || []).map((it) => ({
        slug: it.slug,
        name: it.name,
        connected: Boolean(it.connection?.isActive || it.connection?.connectedAccount?.id),
      }))
    );
  }
  if (name === 'composio_connect_app') {
    const toolkit = validateComposioSlug(args.toolkit);
    const connReq = await withComposioSession(composioUserId, (session) => session.authorize(toolkit));
    const parsedRedirect = new URL(connReq.redirectUrl || '');
    if (parsedRedirect.protocol !== 'https:') throw new Error('Invalid Connect Link URL.');
    return `Connect Link ready for ${toolkit}: [Connect ${toolkit}](${parsedRedirect.toString()})`;
  }
  if (name === 'composio_search_tools') {
    const useCase = String(args.useCase || '').trim().slice(0, 500);
    const known = typeof args.knownFields === 'string' ? args.knownFields.trim().slice(0, 500) : '';
    const data = await withComposioSession(composioUserId, (session) =>
      session.search({ query: known ? `${useCase} (${known})` : useCase })
    );
    return JSON.stringify(data).slice(0, 12000);
  }
  if (name === 'composio_execute_tool') {
    const toolSlug = String(args.toolSlug || args.tool_slug || '').trim();
    if (!/^[a-zA-Z0-9_-]{2,120}$/.test(toolSlug)) throw new Error('Invalid toolSlug.');
    const toolArgs =
      args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>)
        : {};
    const result = await withComposioSession(composioUserId, (session) => session.execute(toolSlug, toolArgs));
    return JSON.stringify({
      logId: result.logId,
      resultType: result.resultType,
      error: result.error,
      data: result.data ?? {},
    }).slice(0, 12000);
  }
  throw new Error(`Unsupported background tool: ${name}`);
}

async function runBackgroundChatJob(job: ServerBackgroundJob): Promise<void> {
  const isRepeating = Boolean(job.repeatEveryMinutes && job.repeatEveryMinutes >= 1);
  job.status = 'running';
  saveBackgroundJobsToDisk();

  const wireMessages = job.messages.map((m) => ({ ...m }));
  const canUseComposio =
    Boolean(job.composioUserId) &&
    getComposioCredentialDiagnostics().configured &&
    getComposioCredentialDiagnostics().credentialKind === 'ready';
  const traces: NonNullable<ServerBackgroundJob['toolCalls']> = [];
  let finalContent = '';
  let finalReasoning = '';
  let usedModel = job.model;

  try {
    for (let step = 0; step < 25; step++) {
      const chatPayload: Record<string, unknown> = {
        model: job.model,
        models: job.models,
        auto_fallback: job.autoFallback,
        messages: wireMessages,
        stream: false,
        ...(job.temperature !== undefined ? { temperature: job.temperature } : {}),
        ...(job.topP !== undefined ? { top_p: job.topP } : {}),
        ...(job.maxTokens !== undefined ? { max_tokens: job.maxTokens } : {}),
        ...(job.frequencyPenalty !== undefined ? { frequency_penalty: job.frequencyPenalty } : {}),
        ...(job.presencePenalty !== undefined ? { presence_penalty: job.presencePenalty } : {}),
        ...(canUseComposio ? { tools: SERVER_COMPOSIO_TOOL_DEFS, tool_choice: 'auto' } : {}),
      };

      const chatRes = await fetch(`http://127.0.0.1:${PORT}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(chatPayload),
        signal: AbortSignal.timeout(30 * 60 * 1000),
      });

      const activeModelHdr = chatRes.headers.get('X-OJ-Active-Model');
      if (activeModelHdr) usedModel = activeModelHdr;

      const json = (await chatRes.json().catch(() => ({}))) as {
        error?: string;
        choices?: Array<{
          message?: {
            content?: string | null;
            reasoning?: string;
            reasoning_content?: string;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };

      if (!chatRes.ok) {
        throw new Error(json.error || `Background chat failed (HTTP ${chatRes.status}).`);
      }

      const msg = json.choices?.[0]?.message;
      const rawContent = typeof msg?.content === 'string' ? msg.content : '';
      const rawReasoning =
        typeof msg?.reasoning === 'string'
          ? msg.reasoning
          : typeof msg?.reasoning_content === 'string'
          ? msg.reasoning_content
          : '';
      if (looksLikeTokenSalad(rawContent) || (!rawContent.trim() && looksLikeTokenSalad(rawReasoning))) {
        throw new Error('Model returned corrupted token output.');
      }
      const content = rawContent;
      const reasoning = rawReasoning;
      const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

      if (content) finalContent = finalContent ? `${finalContent}\n\n${content}` : content;
      if (reasoning) finalReasoning = finalReasoning ? `${finalReasoning}\n${reasoning}` : reasoning;

      if (!toolCalls.length || !canUseComposio || !job.composioUserId) {
        break;
      }

      wireMessages.push({
        role: 'assistant',
        content: content || '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const tcId = tc.id || `bg_tc_${Date.now().toString(36)}`;
        const name = tc.function?.name || 'unknown';
        const argsRaw = tc.function?.arguments || '{}';
        const trace: NonNullable<ServerBackgroundJob['toolCalls']>[number] = {
          id: tcId,
          name,
          source: 'composio',
          arguments: argsRaw,
          status: 'running',
        };
        traces.push(trace);
        const t0 = Date.now();
        let resultStr = '';
        try {
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(argsRaw);
          } catch {
            parsed = {};
          }
          resultStr = await executeServerComposioTool(job.composioUserId, name, parsed);
          trace.status = 'done';
        } catch (toolErr) {
          resultStr = `Error: ${toolErr instanceof Error ? toolErr.message : 'Tool failed.'}`;
          trace.status = 'error';
        }
        trace.durationMs = Date.now() - t0;
        trace.result = resultStr;
        wireMessages.push({
          role: 'tool',
          tool_call_id: tcId,
          name,
          content: resultStr,
        });
      }
    }

    const doneAt = Date.now();
    const resolvedFinalText =
      finalContent.trim() ||
      finalReasoning.trim() ||
      '(Completed with no text output.)';
    if (isRepeating && job.repeatEveryMinutes) {
      const deliveryId = `bg_deliv_${doneAt.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      backgroundJobs.set(deliveryId, {
        ...job,
        id: deliveryId,
        assistantMsgId: `msg_bg_${doneAt.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        repeatEveryMinutes: undefined,
        status: 'done',
        model: usedModel,
        content: resolvedFinalText,
        reasoning: finalReasoning,
        toolCalls: traces,
        createdAt: doneAt,
        completedAt: doneAt,
      });
      job.status = 'pending';
      job.runAt = doneAt + job.repeatEveryMinutes * 60 * 1000;
    } else {
      job.status = 'done';
      job.model = usedModel;
      job.content = resolvedFinalText;
      job.reasoning = finalReasoning;
      job.toolCalls = traces;
      job.completedAt = doneAt;
    }
  } catch (err) {
    const failAt = Date.now();
    const message = err instanceof Error ? err.message : 'Background chat failed.';
    if (isRepeating && job.repeatEveryMinutes) {
      job.status = 'pending';
      job.error = message;
      job.runAt = failAt + job.repeatEveryMinutes * 60 * 1000;
    } else {
      job.status = 'error';
      job.error = message;
      job.completedAt = failAt;
    }
  } finally {
    saveBackgroundJobsToDisk();
  }
}

async function processDueBackgroundJobs() {
  if (bgTickBusy) return;
  bgTickBusy = true;
  try {
    const now = Date.now();
    const due = Array.from(backgroundJobs.values()).filter(
      (j) => j.status === 'pending' && j.runAt <= now
    );
    for (const job of due.slice(0, 3)) {
      await runBackgroundChatJob(job);
    }
  } finally {
    bgTickBusy = false;
  }
}

setInterval(() => {
  void processDueBackgroundJobs();
}, 5000);

app.post('/api/chat/background', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    const clientKey = validateComposioUserId(req.body?.clientKey);
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    if (!messages.length) {
      res.status(400).json({ ok: false, error: 'At least one message is required.' });
      return;
    }

    const activeCount = Array.from(backgroundJobs.values()).filter(
      (j) => j.clientKey === clientKey && (j.status === 'pending' || j.status === 'running')
    ).length;
    if (activeCount >= 20) {
      res.status(429).json({ ok: false, error: 'Too many active background jobs (max 20).' });
      return;
    }

    const now = Date.now();
    const runAtRaw = Number(req.body?.runAt);
    const runAt = Number.isFinite(runAtRaw) && runAtRaw > now ? runAtRaw : now;
    const repeatRaw = Number(req.body?.repeatEveryMinutes);
    const repeatEveryMinutes =
      Number.isFinite(repeatRaw) && repeatRaw >= 1 ? Math.min(10080, Math.round(repeatRaw)) : undefined;

    const id = `bg_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const assistantMsgId =
      typeof req.body?.assistantMsgId === 'string' && req.body.assistantMsgId.trim()
        ? req.body.assistantMsgId.trim().slice(0, 80)
        : `msg_bg_${now.toString(36)}`;
    const convId =
      typeof req.body?.convId === 'string' && req.body.convId.trim()
        ? req.body.convId.trim().slice(0, 80)
        : '';

    const job: ServerBackgroundJob = {
      id,
      clientKey,
      convId,
      assistantMsgId,
      prompt: typeof req.body?.prompt === 'string' ? req.body.prompt.slice(0, 4000) : '',
      model: typeof req.body?.model === 'string' && req.body.model.trim() ? req.body.model.trim() : 'openrouter/free',
      models: Array.isArray(req.body?.models)
        ? req.body.models.filter((m: unknown) => typeof m === 'string').slice(0, 10)
        : [],
      autoFallback: req.body?.auto_fallback !== false,
      messages: messages.slice(-40),
      temperature: typeof req.body?.temperature === 'number' ? req.body.temperature : undefined,
      topP: typeof req.body?.top_p === 'number' ? req.body.top_p : undefined,
      maxTokens: typeof req.body?.max_tokens === 'number' ? req.body.max_tokens : undefined,
      frequencyPenalty: typeof req.body?.frequency_penalty === 'number' ? req.body.frequency_penalty : undefined,
      presencePenalty: typeof req.body?.presence_penalty === 'number' ? req.body.presence_penalty : undefined,
      composioUserId:
        typeof req.body?.composioUserId === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(req.body.composioUserId)
          ? req.body.composioUserId
          : undefined,
      status: 'pending',
      runAt,
      repeatEveryMinutes,
      createdAt: now,
    };

    backgroundJobs.set(id, job);
    saveBackgroundJobsToDisk();
    if (runAt <= now) {
      void runBackgroundChatJob(job);
    }

    res.json({
      ok: true,
      job: {
        id: job.id,
        convId: job.convId,
        assistantMsgId: job.assistantMsgId,
        prompt: job.prompt,
        model: job.model,
        status: job.status,
        runAt: job.runAt,
        repeatEveryMinutes: job.repeatEveryMinutes,
        createdAt: job.createdAt,
      },
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not schedule background message.',
    });
  }
});

app.get('/api/chat/background', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    const clientKey = validateComposioUserId(req.query.clientKey);
    const items = Array.from(backgroundJobs.values())
      .filter((j) => j.clientKey === clientKey)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 40)
      .map((j) => ({
        id: j.id,
        convId: j.convId,
        assistantMsgId: j.assistantMsgId,
        prompt: j.prompt,
        model: j.model,
        status: j.status,
        runAt: j.runAt,
        repeatEveryMinutes: j.repeatEveryMinutes,
        content: j.content,
        reasoning: j.reasoning,
        toolCalls: j.toolCalls,
        error: j.error,
        createdAt: j.createdAt,
        completedAt: j.completedAt,
      }));
    res.json({ ok: true, items });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid clientKey.',
      items: [],
    });
  }
});

app.delete('/api/chat/background/:id', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    const clientKey = validateComposioUserId(req.query.clientKey || req.body?.clientKey);
    const id = String(req.params.id || '').trim();
    const job = backgroundJobs.get(id);
    if (!job) {
      res.status(404).json({ ok: false, error: 'Background job not found.' });
      return;
    }
    if (job.clientKey !== clientKey) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    backgroundJobs.delete(id);
    saveBackgroundJobsToDisk();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Could not delete background job.',
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(NOOP_VITE_CLIENT_JS);
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(APP_ROOT_DIR, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders(res, filePath) {
            const base = path.basename(filePath);
            if (
              base === 'index.html' ||
              base === 'sw.js' ||
              base === 'registerSW.js' ||
              base === 'manifest.webmanifest' ||
              base === 'build-meta.json' ||
              /^workbox-.*\.js$/i.test(base)
            ) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
              res.setHeader('Pragma', 'no-cache');
              res.setHeader('Expires', '0');
            } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        setNoStoreHeaders(res);
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`OJ AI server running on http://${HOST}:${PORT}`);
  });
  server.requestTimeout = 0;
  server.headersTimeout = 120_000;
  server.keepAliveTimeout = 65_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
