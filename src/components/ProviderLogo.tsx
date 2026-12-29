import React from 'react';
import { OpenRouterModel } from '../types';

export interface ProviderMeta {
  slug: string;
  name: string;
  shortName: string;
  brandColor: string;
}

const PROVIDER_MAP: Record<string, ProviderMeta> = {
  nvidia: { slug: 'nvidia', name: 'NVIDIA', shortName: 'NVIDIA', brandColor: '#76B900' },
  google: { slug: 'google', name: 'Google', shortName: 'Google', brandColor: '#4285F4' },
  openai: { slug: 'openai', name: 'OpenAI', shortName: 'OpenAI', brandColor: '#10A37F' },
  anthropic: { slug: 'anthropic', name: 'Anthropic', shortName: 'Anthropic', brandColor: '#D97757' },
  'meta-llama': { slug: 'meta', name: 'Meta', shortName: 'Meta', brandColor: '#0081FB' },
  meta: { slug: 'meta', name: 'Meta', shortName: 'Meta', brandColor: '#0081FB' },
  mistralai: { slug: 'mistral', name: 'Mistral', shortName: 'Mistral', brandColor: '#FF7000' },
  mistral: { slug: 'mistral', name: 'Mistral', shortName: 'Mistral', brandColor: '#FF7000' },
  deepseek: { slug: 'deepseek', name: 'DeepSeek', shortName: 'DeepSeek', brandColor: '#4D6BFE' },
  qwen: { slug: 'qwen', name: 'Qwen', shortName: 'Qwen', brandColor: '#615CED' },
  alibaba: { slug: 'qwen', name: 'Qwen', shortName: 'Qwen', brandColor: '#615CED' },
  'x-ai': { slug: 'xai', name: 'xAI', shortName: 'xAI', brandColor: '#111111' },
  xai: { slug: 'xai', name: 'xAI', shortName: 'xAI', brandColor: '#111111' },
  openrouter: { slug: 'openrouter', name: 'OpenRouter', shortName: 'Router', brandColor: '#6366F1' },
  microsoft: { slug: 'microsoft', name: 'Microsoft', shortName: 'Microsoft', brandColor: '#00A4EF' },
  cohere: { slug: 'cohere', name: 'Cohere', shortName: 'Cohere', brandColor: '#39594D' },
  'z-ai': { slug: 'zai', name: 'Z.ai', shortName: 'Z.ai', brandColor: '#2563EB' },
  zhipu: { slug: 'zai', name: 'Z.ai', shortName: 'Z.ai', brandColor: '#2563EB' },
  thudm: { slug: 'zai', name: 'Z.ai', shortName: 'Z.ai', brandColor: '#2563EB' },
  'prime-intellect': {
    slug: 'prime-intellect',
    name: 'Prime Intellect',
    shortName: 'Prime',
    brandColor: '#0EA5E9',
  },
  liquid: { slug: 'liquid', name: 'Liquid AI', shortName: 'Liquid', brandColor: '#0891B2' },
  'particle-ai': { slug: 'particle', name: 'Particle AI', shortName: 'Particle', brandColor: '#7C3AED' },
  moonshotai: { slug: 'moonshot', name: 'Moonshot', shortName: 'Moonshot', brandColor: '#4F46E5' },
  moonshot: { slug: 'moonshot', name: 'Moonshot', shortName: 'Moonshot', brandColor: '#4F46E5' },
  minimax: { slug: 'minimax', name: 'MiniMax', shortName: 'MiniMax', brandColor: '#E11D48' },
  nousresearch: { slug: 'nous', name: 'Nous Research', shortName: 'Nous', brandColor: '#0D9488' },
  perplexity: { slug: 'perplexity', name: 'Perplexity', shortName: 'Perplexity', brandColor: '#1F9D97' },
  amazon: { slug: 'amazon', name: 'Amazon', shortName: 'Amazon', brandColor: '#FF9900' },
  bytedance: { slug: 'bytedance', name: 'ByteDance', shortName: 'ByteDance', brandColor: '#3C8CFF' },
  'bytedance-seed': { slug: 'bytedance', name: 'ByteDance', shortName: 'ByteDance', brandColor: '#3C8CFF' },
  'arcee-ai': { slug: 'arcee', name: 'Arcee AI', shortName: 'Arcee', brandColor: '#8B5CF6' },
  allenai: { slug: 'allenai', name: 'AllenAI', shortName: 'AllenAI', brandColor: '#EC4899' },
  baidu: { slug: 'baidu', name: 'Baidu', shortName: 'Baidu', brandColor: '#2932E1' },
  tencent: { slug: 'tencent', name: 'Tencent', shortName: 'Tencent', brandColor: '#0052D9' },
  stepfun: { slug: 'stepfun', name: 'StepFun', shortName: 'StepFun', brandColor: '#2563EB' },
  ibm: { slug: 'ibm', name: 'IBM', shortName: 'IBM', brandColor: '#0F62FE' },
  'ibm-granite': { slug: 'ibm', name: 'IBM', shortName: 'IBM', brandColor: '#0F62FE' },
  ai21: { slug: 'ai21', name: 'AI21', shortName: 'AI21', brandColor: '#E11D48' },
  inflection: { slug: 'inflection', name: 'Inflection', shortName: 'Inflection', brandColor: '#059669' },
  tngtech: { slug: 'tng', name: 'TNG Tech', shortName: 'TNG', brandColor: '#0284C7' },
  cognitivecomputations: { slug: 'dolphin', name: 'Cognitive', shortName: 'Cognitive', brandColor: '#06B6D4' },
  dolphin: { slug: 'dolphin', name: 'Cognitive', shortName: 'Cognitive', brandColor: '#06B6D4' },
  xiaomi: { slug: 'xiaomi', name: 'Xiaomi', shortName: 'Xiaomi', brandColor: '#FF6900' },
  nace: { slug: 'nace', name: 'Nace.AI', shortName: 'Nace', brandColor: '#6366F1' },
  freeai: { slug: 'freeai', name: 'FreeAI', shortName: 'FreeAI', brandColor: '#10B981' },
  apinex: { slug: 'apinex', name: 'APInex', shortName: 'APInex', brandColor: '#3B82F6' },
  pollinations: { slug: 'pollinations', name: 'Pollinations', shortName: 'Pollinations', brandColor: '#EC4899' },
  experiential: { slug: 'experiential', name: 'Experiential Labs', shortName: 'Experiential', brandColor: '#8B5CF6' },
  recursive: { slug: 'recursive', name: 'Recursive', shortName: 'Recursive', brandColor: '#F97316' },
  scaledown: { slug: 'scaledown', name: 'ScaleDown', shortName: 'ScaleDown', brandColor: '#8B5CF6' },
  glyph: { slug: 'glyph', name: 'Glyph', shortName: 'Glyph', brandColor: '#06B6D4' },
  beam: { slug: 'beam', name: 'Beam', shortName: 'Beam', brandColor: '#0EA5E9' },
};

function toTitleCase(input: string): string {
  return input
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

export function inferProviderFromModelId(modelId: string): string {
  const slug = (modelId || '').trim().toLowerCase();
  if (!slug) return 'unknown';
  if (slug.startsWith('deepseek')) return 'deepseek';
  if (slug.startsWith('claude')) return 'anthropic';
  if (slug.startsWith('gemini') || slug.startsWith('gemma')) return 'google';
  if (slug.startsWith('gpt') || /^(o1|o3|o4)\b/.test(slug)) return 'openai';
  if (slug.startsWith('glm') || slug.startsWith('chatglm')) return 'z-ai';
  if (slug.startsWith('kimi') || /^k[23](\.|$|-)/.test(slug)) return 'moonshotai';
  if (slug.startsWith('minimax')) return 'minimax';
  if (slug.startsWith('qwen')) return 'qwen';
  if (slug.startsWith('grok')) return 'x-ai';
  if (slug.startsWith('llama') || slug.startsWith('muse')) return 'meta';
  if (
    slug.startsWith('mistral') ||
    slug.startsWith('mixtral') ||
    slug.startsWith('devstral') ||
    slug.startsWith('codestral') ||
    slug.startsWith('pixtral')
  ) {
    return 'mistralai';
  }
  if (slug.startsWith('nemotron')) return 'nvidia';
  if (slug.startsWith('hy4') || slug.startsWith('hy-') || slug.startsWith('hunyuan')) return 'tencent';
  if (slug.startsWith('mimo')) return 'xiaomi';
  if (slug.startsWith('drex')) return 'nace';
  if (slug.startsWith('doubao') || slug.startsWith('seed')) return 'bytedance';
  if (slug.startsWith('ernie')) return 'baidu';
  if (slug.startsWith('step')) return 'stepfun';
  if (slug.startsWith('command')) return 'cohere';
  return 'unknown';
}

export function resolveModelProviderKey(
  model?: Pick<OpenRouterModel, 'id' | 'provider'>,
  fallbackId?: string
): string {
  const rawProvider = (model?.provider || '').trim().toLowerCase();
  const id = (model?.id || fallbackId || '').trim();
  if (rawProvider) {
    return rawProvider;
  }
  if (id) {
    return !id.includes('/') ? inferProviderFromModelId(id) : id;
  }
  return rawProvider || 'unknown';
}

export function extractProviderKey(providerOrId: string): string {
  const clean = (providerOrId || '').trim().toLowerCase().replace(/^~+/, '');
  if (!clean) return 'unknown';
  return clean.includes('/') ? clean.split('/')[0].replace(/^~+/, '') : clean;
}

export function getProviderMeta(providerOrId: string): ProviderMeta {
  const key = extractProviderKey(providerOrId);
  if (PROVIDER_MAP[key]) return PROVIDER_MAP[key];

  // Partial matching for variants like "meta-llama-3" or "google-vertex"
  for (const [k, meta] of Object.entries(PROVIDER_MAP)) {
    if (key.startsWith(`${k}-`) || key.startsWith(`${k}.`)) return meta;
  }

  const label = key === 'unknown' ? 'Model' : toTitleCase(key);
  return {
    slug: key,
    name: label,
    shortName: label.split(' ')[0],
    brandColor: '#525252',
  };
}

/**
 * Cleans OpenRouter display names like "Google: Gemma 4 31B IT (free)"
 * into crisp labels like "Gemma 4 31B IT" so company logos pair cleanly without repetition.
 */
export function getCleanModelName(model?: Pick<OpenRouterModel, 'id' | 'name' | 'provider'>, fallbackId?: string): string {
  if (!model) {
    if (!fallbackId) return 'Select model';
    const part = fallbackId.split('/')[1] || fallbackId;
    return part.replace(/:free$/i, '').replace(/[-_]+/g, ' ').trim();
  }

  if (model.id === 'openrouter/free') return 'Auto Router';

  let name = (model.name || model.id || '').trim();
  // Strip leading "Company: " prefix
  const colonIdx = name.indexOf(':');
  if (colonIdx > 0 && colonIdx < 28) {
    name = name.slice(colonIdx + 1).trim();
  }
  // Strip trailing "(free)" or ":free"
  name = name.replace(/\s*\(free\)\s*$/i, '').replace(/:free$/i, '').trim();
  return name || model.id;
}

interface ProviderLogoProps {
  provider: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  bare?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: { box: 'w-4 h-4 rounded-[5px]', icon: 11 },
  sm: { box: 'w-6 h-6 rounded-[7px]', icon: 14 },
  md: { box: 'w-8 h-8 rounded-[10px]', icon: 18 },
  lg: { box: 'w-10 h-10 rounded-xl', icon: 22 },
} as const;

export const ProviderLogo: React.FC<ProviderLogoProps> = ({
  provider,
  size = 'md',
  bare = false,
  className = '',
}) => {
  const gradId = React.useId().replace(/:/g, '');
  const meta = getProviderMeta(provider);
  const dim = SIZE_MAP[size];

  const renderGlyph = (px: number) => {
    switch (meta.slug) {
      case 'openai':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 2.75a4.2 4.2 0 0 1 3.74 2.3l.08.16 2.86 1.65a4.2 4.2 0 0 1 1.68 5.45l-.08.16a4.2 4.2 0 0 1-1.6 5.66l-.16.1-2.85 1.64a4.2 4.2 0 0 1-5.58-1.45l-.1-.15-2.86-1.65a4.2 4.2 0 0 1-1.68-5.45l.08-.16a4.2 4.2 0 0 1 1.6-5.66l.16-.1 2.85-1.64A4.2 4.2 0 0 1 12 2.75Z"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="12" r="2.75" stroke="currentColor" strokeWidth="1.9" />
            <path d="M12 9.25V5M14.38 13.38 18 15.5M9.62 13.38 6 15.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        );

      case 'google':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#4285F4" />
                <stop offset="52%" stopColor="#8B5CF6" />
                <stop offset="100%" stopColor="#EC4899" />
              </linearGradient>
            </defs>
            <path
              d="M12 2.2c.45 5.25 4.55 9.35 9.8 9.8-5.25.45-9.35 4.55-9.8 9.8-.45-5.25-4.55-9.35-9.8-9.8 5.25-.45 9.35-4.55 9.8-9.8Z"
              fill={`url(#${gradId})`}
            />
          </svg>
        );

      case 'nvidia':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M2.5 11.9C4.7 8.4 8.2 6.5 12.2 6.5c3.5 0 6.8 1.7 9.3 5.4-2.1 3.7-5.4 5.6-9.3 5.6-3.7 0-7.2-1.8-9.7-5.6Z"
              fill="#76B900"
            />
            <path
              d="M12.2 9.1c1.7 0 3.2.8 4.4 2.7-1.1 1.7-2.6 2.6-4.4 2.6-1.9 0-3.4-.9-4.5-2.6 1.1-1.9 2.6-2.7 4.5-2.7Z"
              className="fill-white dark:fill-[#1C1C1E]"
            />
            <circle cx="12.2" cy="11.8" r="1.4" fill="#76B900" />
          </svg>
        );

      case 'anthropic':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M9.6 5.5h2.2l4.7 13h-2.3l-1-3H8.3l-1 3H5l4.6-13Zm1.1 3.1-1.8 5h3.5l-1.7-5Z" fill="#D97757" />
            <path d="M14.2 5.5h2.2l4.6 13h-2.3l-4.5-13Z" fill="#D97757" />
          </svg>
        );

      case 'meta':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4.2 14.5c0-3.3 1.7-6 3.7-6 1.8 0 2.9 1.6 4.1 3.7 1.2-2.1 2.3-3.7 4.1-3.7 2 0 3.7 2.7 3.7 6 0 2.2-1.1 3.5-2.7 3.5-1.5 0-2.6-1.2-4-3.6l-1.1-1.9-1.1 1.9c-1.4 2.4-2.5 3.6-4 3.6-1.6 0-2.7-1.3-2.7-3.5Z"
              stroke="#0081FB"
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
          </svg>
        );

      case 'mistral':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3.5" y="5" width="3.4" height="3.4" fill="#FFAF00" />
            <rect x="17.1" y="5" width="3.4" height="3.4" fill="#FFAF00" />
            <rect x="3.5" y="8.4" width="6.8" height="3.4" fill="#FF8205" />
            <rect x="13.7" y="8.4" width="6.8" height="3.4" fill="#FF8205" />
            <rect x="3.5" y="11.8" width="17" height="3.4" fill="#FA500F" />
            <rect x="3.5" y="15.2" width="3.4" height="3.6" fill="#E10500" />
            <rect x="10.3" y="15.2" width="3.4" height="3.6" fill="#E10500" />
            <rect x="17.1" y="15.2" width="3.4" height="3.6" fill="#E10500" />
          </svg>
        );

      case 'deepseek':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4.2 13.8c1.5-4.3 5.2-6.8 9.2-6.8 2.4 0 4.3 1.2 5.4 3.2.5-.3 1.2-.5 1.8-.4-.2 1.2-.8 2.1-1.6 2.7-.2 3.1-2.5 5.8-6.4 6.1-3.3.2-6.4-1.3-8.4-4.8Z"
              fill="#4D6BFE"
            />
            <circle cx="14.2" cy="11.6" r="1.15" className="fill-white dark:fill-[#1C1C1E]" />
          </svg>
        );

      case 'qwen':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3 19.8 7.5v9L12 21l-7.8-4.5v-9L12 3Z"
              stroke="#615CED"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path d="m12 7.2 4.2 2.4v4.8L12 16.8l-4.2-2.4V9.6L12 7.2Z" fill="#615CED" />
          </svg>
        );

      case 'xai':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 4.5h3.2L19 19.5h-3.2L5 4.5Z" fill="currentColor" />
            <path d="M19 4.5h-2.9L5 19.5h2.9L19 4.5Z" fill="currentColor" fillOpacity="0.45" />
          </svg>
        );

      case 'openrouter':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4.5 12h4.2l3.8-5.5h5.2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M8.7 12l3.8 5.5h5.2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M15.8 4.4 19 6.5l-3.2 2.1" stroke="#6366F1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M15.8 15.4 19 17.5l-3.2 2.1" stroke="#6366F1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );

      case 'microsoft':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="7.2" height="7.2" rx="1" fill="#F25022" />
            <rect x="12.8" y="4" width="7.2" height="7.2" rx="1" fill="#7FBA00" />
            <rect x="4" y="12.8" width="7.2" height="7.2" rx="1" fill="#00A4EF" />
            <rect x="12.8" y="12.8" width="7.2" height="7.2" rx="1" fill="#FFB900" />
          </svg>
        );

      case 'cohere':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="5.5" width="14" height="6" rx="3" fill="#39594D" />
            <rect x="10" y="12.5" width="10" height="6" rx="3" fill="#D18EE2" />
            <circle cx="6.8" cy="15.5" r="2.8" fill="#FF7759" />
          </svg>
        );

      case 'zai':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M5.5 6.5h13l-9.2 11h9.2"
              stroke="#2563EB"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );

      case 'prime-intellect':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3.2 19.6 7.6v8.8L12 20.8l-7.6-4.4V7.6L12 3.2Z"
              stroke="#0EA5E9"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="12" r="2.6" fill="#0EA5E9" />
          </svg>
        );

      case 'liquid':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3.5c3.2 4.2 6.2 7.4 6.2 10.6a6.2 6.2 0 1 1-12.4 0C5.8 10.9 8.8 7.7 12 3.5Z"
              fill="#0891B2"
            />
            <path
              d="M9.5 14.2a2.8 2.8 0 0 0 2.8 2.5"
              stroke="white"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        );

      case 'particle':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="2.8" fill="#7C3AED" />
            <circle cx="6.2" cy="8.2" r="1.8" fill="#A78BFA" />
            <circle cx="17.8" cy="7.8" r="1.8" fill="#7C3AED" />
            <circle cx="16.8" cy="17" r="1.9" fill="#A78BFA" />
            <circle cx="6.8" cy="16.6" r="1.5" fill="#7C3AED" />
          </svg>
        );

      case 'moonshot':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M16.8 15.2A7.2 7.2 0 0 1 9 6.6a7.3 7.3 0 1 0 9.4 9.5c-.5-.3-1.1-.6-1.6-.9Z"
              fill="currentColor"
            />
          </svg>
        );

      case 'perplexity':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3v18M5.5 7.5 12 12l6.5-4.5M5.5 16.5 12 12l6.5 4.5" stroke="#1F9D97" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="7" y="7" width="10" height="10" rx="1.5" stroke="#1F9D97" strokeWidth="1.6" />
          </svg>
        );

      case 'minimax':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4.5 16V9.5c0-1.4 1.1-2.5 2.5-2.5s2.5 1.1 2.5 2.5V16m5-6.5V16m0-6.5c0-1.4 1.1-2.5 2.5-2.5s2.5 1.1 2.5 2.5V16M9.5 9.5c0-1.4 1.1-2.5 2.5-2.5s2.5 1.1 2.5 2.5" stroke="#E11D48" strokeWidth="2.1" strokeLinecap="round" />
          </svg>
        );

      case 'nous':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3.5 19 12l-7 8.5L5 12l7-8.5Z" stroke="#0D9488" strokeWidth="2" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="2.2" fill="#0D9488" />
          </svg>
        );

      case 'amazon':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 14.2c3.8 3 9.2 3.3 13.8.5" stroke="#FF9900" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M16.8 13.4l2.7 1.1-1.3 2.5" stroke="#FF9900" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );

      case 'ibm':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 6.5h16M4 10h16M4 13.5h16M4 17h16" stroke="#0F62FE" strokeWidth="2" strokeLinecap="round" />
          </svg>
        );

      case 'bytedance':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4.5" y="7" width="3" height="10" rx="1" fill="#3C8CFF" />
            <rect x="9.5" y="10" width="3" height="7" rx="1" fill="#00C8D7" />
            <rect x="14.5" y="5" width="3" height="12" rx="1" fill="#3C8CFF" />
          </svg>
        );

      case 'tencent':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M5.5 11.2C6.4 7.4 9.5 5 13 5c2.9 0 5.1 1.4 6.1 3.7"
              stroke="#0052D9"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M18.5 12.8C17.6 16.6 14.5 19 11 19c-2.9 0-5.1-1.4-6.1-3.7"
              stroke="#2B85FF"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="2.2" fill="#0052D9" />
          </svg>
        );

      case 'xiaomi':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="5.2" fill="#FF6900" />
            <path
              d="M7.2 15.6V9.2h4.2c1.4 0 2.3.9 2.3 2.3v4.1h-1.8v-3.7c0-.6-.3-.9-.9-.9H9v4.6H7.2Zm3.1 0v-3.4H12v3.4h-1.7Zm5.3 0V9.2h1.8v6.4h-1.8Z"
              fill="#FFFFFF"
            />
          </svg>
        );

      case 'nace':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 17.5V6.5l7.5 11V6.5" stroke="#6366F1" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="18.2" cy="12" r="2.4" fill="#0EA5E9" />
          </svg>
        );

      case 'freeai':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M13.2 3.2 5.4 13h5.4l-1 7.8L18.6 10h-5.4l0-6.8Z"
              fill="#10B981"
              stroke="#059669"
              strokeWidth="1.1"
              strokeLinejoin="round"
            />
          </svg>
        );

      case 'apinex':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3.5 19.5 19h-3.4l-1.5-3.3H9.4L7.9 19H4.5L12 3.5Zm0 5.4-1.6 3.7h3.2L12 8.9Z"
              fill="#3B82F6"
            />
          </svg>
        );

      case 'pollinations':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="3" fill="#F59E0B" />
            <circle cx="12" cy="5.5" r="2.2" fill="#EC4899" />
            <circle cx="12" cy="18.5" r="2.2" fill="#EC4899" />
            <circle cx="5.5" cy="12" r="2.2" fill="#EC4899" />
            <circle cx="18.5" cy="12" r="2.2" fill="#EC4899" />
          </svg>
        );

      case 'recursive':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3.4 20.2 12 12 20.6 3.8 12 12 3.4Z"
              stroke="#F97316"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M12 7.8 16.2 12 12 16.2 7.8 12 12 7.8Z"
              fill="#F97316"
            />
          </svg>
        );

      case 'scaledown':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M8.5 6.5 4.2 12l4.3 5.5M15.5 6.5l4.3 5.5-4.3 5.5"
              stroke="#8B5CF6"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="12" r="2.2" fill="#A78BFA" />
          </svg>
        );

      case 'glyph':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4.5" y="4.5" width="5.5" height="5.5" rx="1.5" fill="#06B6D4" />
            <rect x="14" y="4.5" width="5.5" height="5.5" rx="1.5" fill="#22D3EE" />
            <rect x="4.5" y="14" width="5.5" height="5.5" rx="1.5" fill="#22D3EE" />
            <circle cx="16.75" cy="16.75" r="2.75" fill="#0891B2" />
          </svg>
        );

      case 'beam':
        return (
          <svg width={px} height={px} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4.5 18.5 19.5 5.5"
              stroke="#0EA5E9"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M4.5 12.2 13.5 5.5M10.5 18.5 19.5 11.8"
              stroke="#38BDF8"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </svg>
        );

      default: {
        const initials = meta.name
          .split(/\s+/)
          .map((w) => w[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        return (
          <span
            className="font-semibold leading-none tracking-tight select-none"
            style={{ fontSize: Math.max(8, Math.round(px * 0.56)) }}
          >
            {initials || 'AI'}
          </span>
        );
      }
    }
  };

  if (bare) {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 text-[#0D0D0D] dark:text-[#ECECEC] ${className}`}
        title={meta.name}
        aria-hidden="true"
      >
        {renderGlyph(dim.icon)}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 border border-black/[0.06] dark:border-white/[0.09] bg-[#F5F5F6] dark:bg-[#262629] text-[#0D0D0D] dark:text-[#ECECEC] ${dim.box} ${className}`}
      title={meta.name}
      aria-hidden="true"
    >
      {renderGlyph(dim.icon)}
    </span>
  );
};
