import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FolderCode,
  Globe,
  Menu,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plug,
  Plus,
  Search,
  Settings,
  Sliders,
  Sparkles,
  SquarePen,
  Sun,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppSettings,
  BackgroundChatJob,
  ChatMessage,
  ComposioToolkit,
  Conversation,
  CustomLocalTool,
  GeneratedMediaItem,
  McpServerConfig,
  OpenRouterModel,
  Persona,
  RestConnector,
  SelfEditEntry,
  ServerStatus,
  Skill,
  SlashCommand,
  ToolCallTrace,
  UserFork,
  UserForkSnapshot,
  VfsMap,
  ViewId,
} from './types';
import {
  BUILTIN_LOCAL_TOOLS,
  CURATED_FREE_MODELS,
  DEFAULT_FREE_MODEL,
  DEFAULT_PERSONAS,
  DEFAULT_SETTINGS,
  DEFAULT_SKILLS,
  DEFAULT_SLASH_COMMANDS,
  DEFAULT_VFS,
  STORAGE_KEYS,
  loadJson,
  saveJson,
  uid,
} from './lib/defaults';
import { executeTerminalCommand } from './lib/terminal';
import { listChildren, normalizePath, writeFile } from './lib/vfs';
import { runSandboxedJs } from './lib/sandbox';
import {
  DEFAULT_USER_FORK,
  applyForkUpdate,
  applyUserForkToDom,
  restoreForkFromSnapshot,
  runUserForkHook,
} from './lib/userFork';
import { ChatView } from './components/ChatView';
import { ModelsView } from './components/ModelsView';
import { ConnectionsView } from './components/ConnectionsView';
import { FilesView } from './components/FilesView';
import { BrowserActionLog, BrowserBridgeCommand, BrowserState, BrowserView } from './components/BrowserView';
import { DesktopView } from './components/DesktopView';
import { CustomizeView } from './components/CustomizeView';
import { TerminalDrawer, TerminalEntry } from './components/TerminalDrawer';
import { OfflineIndicator, PWAInstallButton, usePWAInstall } from './components/PWAInstall';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { setAppUpdateBusy } from './lib/autoUpdate';
import { ModelPickerSheet } from './components/ModelPickerSheet';
import { getCleanModelName, getProviderMeta, ProviderLogo, resolveModelProviderKey } from './components/ProviderLogo';
import { registerDownloadHandler, triggerBlobDownload } from './lib/download';
import { COLOR_THEMES, getColorTheme } from './lib/themes';

interface OpenAiToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface ResolvedToolBinding {
  def: OpenAiToolDef;
  source: 'local' | 'mcp' | 'rest' | 'composio';
  run: (args: Record<string, unknown>) => Promise<string>;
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

function createConversation(personaId: string, modelId: string): Conversation {
  const now = Date.now();
  return {
    id: uid('chat'),
    title: 'New chat',
    messages: [],
    personaId,
    modelId,
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const raw = loadJson<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
    const merged = { ...DEFAULT_SETTINGS, ...raw };
    try {
      const migKey = 'ojai.migrated.deep30';
      if (!localStorage.getItem(migKey)) {
        if ((merged.maxToolSteps || 0) < 30) {
          merged.maxToolSteps = 30;
        }
        localStorage.setItem(migKey, '1');
      }
    } catch {
      // ignore storage errors
    }
    return merged;
  });
  const [personas, setPersonas] = useState<Persona[]>(() => {
    const saved = loadJson<Persona[]>(STORAGE_KEYS.personas, []);
    if (!saved || !saved.length) return DEFAULT_PERSONAS;
    const savedMap = new Map(saved.map((p) => [p.id, p]));
    let bumpDefaults = false;
    try {
      const tokMigKey = 'ojai.migrated.tokens16k';
      if (!localStorage.getItem(tokMigKey)) {
        bumpDefaults = true;
        localStorage.setItem(tokMigKey, '1');
      }
    } catch {
      // ignore
    }
    const merged = DEFAULT_PERSONAS.map((dp) => {
      if (!savedMap.has(dp.id)) return dp;
      const existing = savedMap.get(dp.id)!;
      const next = { ...dp, ...existing };
      if (bumpDefaults && existing.maxTokens <= 6144) {
        next.maxTokens = dp.maxTokens;
      }
      return next;
    });
    const custom = saved.filter((p) => !DEFAULT_PERSONAS.some((dp) => dp.id === p.id));
    return [...merged, ...custom];
  });
  const [slashCommands, setSlashCommands] = useState<SlashCommand[]>(() =>
    loadJson<SlashCommand[]>(STORAGE_KEYS.slashCommands, DEFAULT_SLASH_COMMANDS)
  );
  const [skills, setSkills] = useState<Skill[]>(() => {
    const saved = loadJson<Skill[]>(STORAGE_KEYS.skills, []);
    if (!saved || !saved.length) return DEFAULT_SKILLS;
    const savedMap = new Map(saved.map((s) => [s.id, s]));
    const mergedDefaults = DEFAULT_SKILLS.map((d) =>
      savedMap.has(d.id) ? { ...d, ...savedMap.get(d.id) } : d
    );
    const custom = saved.filter((s) => !DEFAULT_SKILLS.some((d) => d.id === s.id));
    return [...mergedDefaults, ...custom];
  });
  const [selfEdits, setSelfEdits] = useState<SelfEditEntry[]>(() =>
    loadJson<SelfEditEntry[]>(STORAGE_KEYS.selfEdits, [])
  );
  const [userFork, setUserFork] = useState<UserFork>(() => {
    const saved = loadJson<Partial<UserFork>>(STORAGE_KEYS.userFork, DEFAULT_USER_FORK);
    const safeMode =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('safe') === '1';
    return {
      ...DEFAULT_USER_FORK,
      ...saved,
      enabled: safeMode ? false : saved.enabled !== false,
      history: Array.isArray(saved.history) ? saved.history : [],
    };
  });
  const [vfs, setVfs] = useState<VfsMap>(() => loadJson<VfsMap>(STORAGE_KEYS.vfs, DEFAULT_VFS));
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>(() =>
    loadJson<McpServerConfig[]>(STORAGE_KEYS.mcpServers, [])
  );
  const [localTools, setLocalTools] = useState<CustomLocalTool[]>(() => {
    const saved = loadJson<CustomLocalTool[]>(STORAGE_KEYS.localTools, []);
    if (!saved.length) return BUILTIN_LOCAL_TOOLS;
    const savedMap = new Map(saved.map((t) => [t.id, t]));
    const mergedBuiltins = BUILTIN_LOCAL_TOOLS.map((b) =>
      savedMap.has(b.id) ? { ...b, enabled: savedMap.get(b.id)!.enabled } : b
    );
    const custom = saved.filter((t) => !t.builtIn);
    return [...mergedBuiltins, ...custom];
  });
  const [restConnectors, setRestConnectors] = useState<RestConnector[]>(() =>
    loadJson<RestConnector[]>(STORAGE_KEYS.restConnectors, [])
  );
  const [composioUserId] = useState<string>(() => {
    const key = 'ojai.composio.userId.v1';
    try {
      const existing = localStorage.getItem(key);
      if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) return existing;
      const raw =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '')
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
      const next = `oj_${raw}`.slice(0, 64);
      localStorage.setItem(key, next);
      return next;
    } catch {
      return `oj_${Date.now().toString(36)}`;
    }
  });
  const [composioConfigured, setComposioConfigured] = useState(false);
  const [composioConnectedApps, setComposioConnectedApps] = useState<ComposioToolkit[]>([]);
  const [composioCatalogApps, setComposioCatalogApps] = useState<ComposioToolkit[]>([]);
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundChatJob[]>([]);
  const [prefillComposerText, setPrefillComposerText] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const saved = loadJson<Conversation[]>(STORAGE_KEYS.conversations, []);
    if (!saved.length) return [createConversation(DEFAULT_PERSONAS[0].id, DEFAULT_FREE_MODEL)];
    return saved.map((c) => (!c.modelId ? { ...c, modelId: DEFAULT_FREE_MODEL } : c));
  });
  const [activeConvId, setActiveConvId] = useState<string>(() => conversations[0]?.id || '');

  const [view, setView] = useState<ViewId>(() => {
    if (typeof window === 'undefined') return 'chat';
    const raw = (new URLSearchParams(window.location.search).get('view') || '').toLowerCase();
    if (raw === 'download' || raw === 'desktop') return 'desktop';
    if (
      raw === 'browser' ||
      raw === 'files' ||
      raw === 'models' ||
      raw === 'connections' ||
      raw === 'customize' ||
      raw === 'chat'
    ) {
      return raw as ViewId;
    }
    return 'chat';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [headerModelMenuOpen, setHeaderModelMenuOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isPhoneViewport, setIsPhoneViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );
  const [selectedFilePath, setSelectedFilePath] = useState('/workspace/README.md');
  const [resetPending, setResetPending] = useState(false);
  const { isInstalled } = usePWAInstall();
  const [activeDownloadModal, setActiveDownloadModal] = useState<{
    url: string;
    filename: string;
    blobUrl?: string;
  } | null>(null);

  const [toast, setToast] = useState<{ id: number; message: string; tone: 'success' | 'info' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string, tone: 'success' | 'info' = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    registerDownloadHandler((info) => {
      setActiveDownloadModal(info);
    });
    return () => registerDownloadHandler(null);
  }, []);

  // Standard robust layout without viewport snapping black screen flashes

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const syncViewport = () => setIsPhoneViewport(mq.matches);
    syncViewport();
    mq.addEventListener('change', syncViewport);
    return () => mq.removeEventListener('change', syncViewport);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const current = url.searchParams.get('view');
      const desired = view === 'desktop' ? 'download' : null;
      if (desired && current !== desired) {
        url.searchParams.set('view', desired);
        window.history.replaceState(window.history.state, '', url.toString());
      } else if (!desired && current) {
        url.searchParams.delete('view');
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {
      // ignore URL history errors
    }
  }, [view]);

  useEffect(() => {
    if (!mobileActionsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-mobile-actions="true"]')) {
        setMobileActionsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileActionsOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileActionsOpen]);

  // Server & OpenRouter live models state
  const [serverStatus, setServerStatus] = useState<ServerStatus>({
    openRouterConfigured: true,
    customConfigured: false,
    customModelCount: 0,
    chatConfigured: true,
    cachedModelCount: 0,
    version: '1.0.0',
  });
  const [models, setModels] = useState<OpenRouterModel[]>(CURATED_FREE_MODELS);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelsFetchedAt, setModelsFetchedAt] = useState<number | null>(null);

  // Streaming state & turn guards
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const turnTokenRef = useRef(0);
  const lastSendGuardRef = useRef<{ ts: number; sig: string }>({ ts: 0, sig: '' });
  const activeTurnRef = useRef<{
    token: number;
    convId: string;
    assistantMsgId: string;
    prompt: string;
    model: string;
    models: string[];
    autoFallback: boolean;
    messages: Record<string, unknown>[];
    temperature: number;
    topP: number;
    maxTokens: number;
    frequencyPenalty: number;
    presencePenalty: number;
    finished: boolean;
    handedOff: boolean;
  } | null>(null);
  const deliveredBgJobsRef = useRef<Set<string>>((() => {
    try {
      const raw = localStorage.getItem('ojai.deliveredBgJobs.v1');
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((x): x is string => typeof x === 'string').slice(-200));
      }
    } catch {
      // ignore storage errors
    }
    return new Set<string>();
  })());
  const urlPromptSentRef = useRef(false);

  useEffect(() => {
    setAppUpdateBusy(isStreaming);
  }, [isStreaming]);

  // Terminal state
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalBusy, setTerminalBusy] = useState(false);
  const [cwd, setCwd] = useState('/workspace');
  const [terminalHistory, setTerminalHistory] = useState<string[]>(() =>
    loadJson<string[]>(STORAGE_KEYS.terminalHistory, [])
  );
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([
    {
      id: 'welcome',
      cwd: '/workspace',
      command: '',
      output: 'OJ AI local browser shell. Type "help" to list commands or press Tab to autocomplete.',
      timestamp: Date.now(),
    },
  ]);

  // Built-in Google Browser & sandboxed App Tester state
  const [browserState, setBrowserState] = useState<BrowserState>({
    mode: 'google',
    address: 'https://www.google.com',
    searchQuery: '',
    localPath: '/workspace/preview.html',
  });
  const [browserLog, setBrowserLog] = useState<BrowserActionLog[]>([]);
  const [pendingBridgeCmd, setPendingBridgeCmd] = useState<BrowserBridgeCommand | null>(null);
  const bridgeResolversRef = useRef<Map<string, (res: unknown) => void>>(new Map());

  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('oj_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('oj_sidebar_collapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);

  const clampedSplitPercent = Math.min(85, Math.max(18, Math.round(settings.browserSplitPercent || 50)));

  useEffect(() => {
    if (!isResizingSplit) return;
    const onMove = (e: PointerEvent) => {
      const el = splitContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const isVertical = settings.browserSplitSide === 'bottom' || window.innerWidth < 768;
      let raw = 50;
      if (isVertical) {
        if (settings.browserSplitSide === 'left') {
          raw = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
        } else {
          raw = ((rect.bottom - e.clientY) / Math.max(1, rect.height)) * 100;
        }
      } else if (settings.browserSplitSide === 'left') {
        raw = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      } else {
        raw = ((rect.right - e.clientX) / Math.max(1, rect.width)) * 100;
      }
      if (raw <= 12) {
        setSettings((prev) => ({
          ...prev,
          browserSplitOpen: false,
          browserSplitPercent: 50,
        }));
        setIsResizingSplit(false);
        return;
      }
      const next = Math.min(85, Math.max(18, Math.round(raw)));
      setSettings((prev) => ({ ...prev, browserSplitPercent: next }));
    };
    const onUp = () => setIsResizingSplit(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isResizingSplit, settings.browserSplitSide]);

  const logBrowserAction = useCallback(
    (action: string, detail: string, status: 'ok' | 'error' = 'ok') => {
      setBrowserLog((prev) => [
        { id: uid('act'), action, detail, status, timestamp: Date.now() },
        ...prev.slice(0, 99),
      ]);
    },
    []
  );

  const handleBridgeResult = useCallback((requestId: string, result: unknown) => {
    const resolver = bridgeResolversRef.current.get(requestId);
    if (resolver) {
      bridgeResolversRef.current.delete(requestId);
      resolver(result);
    }
    setPendingBridgeCmd((cur) => (cur?.requestId === requestId ? null : cur));
  }, []);

  const ensureBrowserVisible = useCallback(() => {
    setSettings((prev) => (prev.browserSplitOpen ? prev : { ...prev, browserSplitOpen: true }));
  }, []);

  const sendBridgeCommand = useCallback(
    (
      type: BrowserBridgeCommand['type'],
      payload: Omit<BrowserBridgeCommand, 'requestId' | 'type'> = {}
    ) => {
      ensureBrowserVisible();
      return new Promise<unknown>((resolve) => {
        const requestId = uid('cmd');
        const timer = window.setTimeout(() => {
          if (bridgeResolversRef.current.has(requestId)) {
            bridgeResolversRef.current.delete(requestId);
            setPendingBridgeCmd((cur) => (cur?.requestId === requestId ? null : cur));
            resolve({ error: 'Timed out waiting for the App Tester viewport to respond.' });
          }
        }, 6000);

        bridgeResolversRef.current.set(requestId, (res) => {
          window.clearTimeout(timer);
          resolve(res);
        });

        window.setTimeout(() => {
          setPendingBridgeCmd({ requestId, type, ...payload });
        }, 120);
      });
    },
    [ensureBrowserVisible]
  );

  const handleOpenBrowser = useCallback(
    (opts: { mode: 'google' | 'reader' | 'app'; query?: string; url?: string; path?: string }) => {
      if (opts.mode === 'google') {
        const q = (opts.query || '').trim();
        setBrowserState((prev) => ({
          mode: 'google',
          address: q ? `https://www.google.com/search?q=${encodeURIComponent(q)}` : 'https://www.google.com',
          searchQuery: q,
          localPath: prev.localPath,
        }));
        logBrowserAction('google_search', q || 'Google Home');
      } else if (opts.mode === 'reader' && opts.url) {
        setBrowserState((prev) => ({
          mode: 'reader',
          address: opts.url!,
          searchQuery: '',
          localPath: prev.localPath,
        }));
        logBrowserAction('open_url', opts.url);
      } else if (opts.mode === 'app' && opts.path) {
        setBrowserState({
          mode: 'app',
          address: `local://${opts.path}`,
          searchQuery: '',
          localPath: opts.path,
        });
        logBrowserAction('app_open', opts.path);
      }
      ensureBrowserVisible();
    },
    [logBrowserAction, ensureBrowserVisible]
  );

  // Refs for latest state inside async tool loops
  const vfsRef = useRef(vfs);
  vfsRef.current = vfs;
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const skillsRef = useRef(skills);
  skillsRef.current = skills;
  const commandsRef = useRef(slashCommands);
  commandsRef.current = slashCommands;
  const localToolsRef = useRef(localTools);
  localToolsRef.current = localTools;
  const userForkRef = useRef(userFork);
  userForkRef.current = userFork;
  const composioConnectedAppsRef = useRef(composioConnectedApps);
  composioConnectedAppsRef.current = composioConnectedApps;
  const restConnectorsRef = useRef(restConnectors);
  restConnectorsRef.current = restConnectors;
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const activeMediaCollectorRef = useRef<((item: GeneratedMediaItem) => void) | null>(null);

  // Apply 15-theme preset, glassmorphism, accessibility toggles, accent, and font settings
  useEffect(() => {
    const root = document.documentElement;
    const preset = getColorTheme(settings.colorTheme, settings.theme);
    const isDark = preset.mode === 'dark';
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');

    root.setAttribute('data-color-theme', preset.id);
    root.setAttribute('data-glass', settings.glassEffects === false ? 'false' : 'true');
    root.setAttribute('data-high-contrast', settings.highContrast ? 'true' : 'false');
    root.setAttribute('data-reduced-motion', settings.reducedMotion ? 'true' : 'false');
    root.setAttribute('data-accent', settings.accent);

    root.style.setProperty('--oj-bg', preset.bg);
    root.style.setProperty('--oj-surface', preset.surface);
    root.style.setProperty('--oj-surface-2', preset.surface2);
    root.style.setProperty('--oj-border', preset.border);
    root.style.setProperty('--oj-text', preset.text);
    root.style.setProperty('--oj-muted', preset.muted);
    root.style.setProperty('--oj-glow', preset.glow);
    root.style.setProperty('--oj-ambient', preset.ambient);

    if (settings.accent === 'indigo') {
      root.style.setProperty('--accent', preset.accent);
      root.style.setProperty('--accent-hover', preset.accentHover);
      root.style.setProperty('--accent-fg', preset.accentFg);
      root.style.setProperty('--accent-text', preset.accent);
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-hover');
      root.style.removeProperty('--accent-fg');
      root.style.removeProperty('--accent-text');
    }

    root.style.backgroundColor = preset.bg;
    root.style.color = preset.text;
    root.style.colorScheme = isDark ? 'dark' : 'light';
    if (document.body) {
      document.body.style.backgroundColor = preset.bg;
      document.body.style.color = preset.text;
    }
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute('content', preset.bg);

    const fontFamily =
      settings.font === 'plus-jakarta'
        ? "'Plus Jakarta Sans', system-ui, sans-serif"
        : settings.font === 'mono'
        ? "'JetBrains Mono', ui-monospace, monospace"
        : "'DM Sans', system-ui, sans-serif";
    root.style.setProperty('--font-body', fontFamily);
  }, [
    settings.colorTheme,
    settings.theme,
    settings.accent,
    settings.font,
    settings.glassEffects,
    settings.highContrast,
    settings.reducedMotion,
  ]);

  // Apply user's personal local fork (custom CSS, accent hex, app title) after theme updates
  useEffect(() => {
    applyUserForkToDom(userFork);
  }, [userFork, settings.theme, settings.accent]);

  // Persist slices to localStorage
  useEffect(() => saveJson(STORAGE_KEYS.settings, settings), [settings]);
  useEffect(() => saveJson(STORAGE_KEYS.personas, personas), [personas]);
  useEffect(() => saveJson(STORAGE_KEYS.slashCommands, slashCommands), [slashCommands]);
  useEffect(() => saveJson(STORAGE_KEYS.skills, skills), [skills]);
  useEffect(() => saveJson(STORAGE_KEYS.selfEdits, selfEdits.slice(0, 50)), [selfEdits]);
  useEffect(() => saveJson(STORAGE_KEYS.userFork, userFork), [userFork]);
  useEffect(() => saveJson(STORAGE_KEYS.vfs, vfs), [vfs]);
  useEffect(() => saveJson(STORAGE_KEYS.mcpServers, mcpServers), [mcpServers]);
  useEffect(() => saveJson(STORAGE_KEYS.localTools, localTools), [localTools]);
  useEffect(() => saveJson(STORAGE_KEYS.restConnectors, restConnectors), [restConnectors]);
  useEffect(() => saveJson(STORAGE_KEYS.conversations, conversations), [conversations]);
  useEffect(() => saveJson(STORAGE_KEYS.terminalHistory, terminalHistory.slice(-100)), [terminalHistory]);

  // Fetch server status & live free models
  const lastModelSyncRef = useRef(0);
  const loadModels = useCallback(async (force = false, silent = false) => {
    if (!silent) {
      setModelsLoading(true);
      setModelsError(null);
    }
    try {
      const res = await fetch(`/api/models${force ? '?refresh=1' : ''}`, {
        cache: 'no-store',
      });
      const data = (await res.json()) as {
        models?: OpenRouterModel[];
        fetchedAt?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const list = Array.isArray(data.models) ? data.models : [];
      if (list.length > 0) {
        lastModelSyncRef.current = Date.now();
        setModels(list);
        setModelsFetchedAt(data.fetchedAt ?? Date.now());
        const preferred =
          list.find((m) => m.id === DEFAULT_FREE_MODEL)?.id ||
          list.find((m) => m.id === 'openrouter/free')?.id ||
          list[0].id;
        setConversations((prev) =>
          prev.map((c) =>
            !c.modelId || !list.some((m) => m.id === c.modelId)
              ? { ...c, modelId: preferred }
              : c
          )
        );
      }
    } catch (err) {
      if (!silent) {
        setModelsError(err instanceof Error ? err.message : 'Unable to fetch OpenRouter free models.');
      }
    } finally {
      if (!silent) {
        setModelsLoading(false);
      }
    }
  }, []);

  const loadComposioApps = useCallback(async () => {
    try {
      const catParams = new URLSearchParams({ userId: composioUserId, limit: '36' });
      const res = await fetch(`/api/composio/toolkits?${catParams.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        configured?: boolean;
        items?: ComposioToolkit[];
      };
      const configured = Boolean(data.configured);
      setComposioConfigured(configured);
      const catalog = Array.isArray(data.items) ? data.items : [];
      setComposioCatalogApps(catalog);
      if (configured) {
        const connParams = new URLSearchParams({
          userId: composioUserId,
          limit: '50',
          connected: '1',
        });
        const connRes = await fetch(`/api/composio/toolkits?${connParams.toString()}`, {
          cache: 'no-store',
        });
        if (connRes.ok) {
          const connData = (await connRes.json()) as { items?: ComposioToolkit[] };
          setComposioConnectedApps(Array.isArray(connData.items) ? connData.items : []);
        }
      } else {
        setComposioConnectedApps([]);
      }
    } catch {
      // Keep previous list on transient network errors
    }
  }, [composioUserId]);

  const refreshStatusAndModels = useCallback(
    (force = false) => {
      if (!force && Date.now() - lastModelSyncRef.current < 20_000) return;
      fetch('/api/status', { cache: 'no-store' })
        .then((r) => r.json())
        .then((s: ServerStatus) => setServerStatus(s))
        .catch(() => {});
      void loadModels(false, true);
      void loadComposioApps();
    },
    [loadModels, loadComposioApps]
  );

  useEffect(() => {
    fetch('/api/status', { cache: 'no-store' })
      .then((r) => r.json())
      .then((s: ServerStatus) => setServerStatus(s))
      .catch(() => {});
    void loadModels(false, false);
    void loadComposioApps();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshStatusAndModels(false);
      }
    };
    const onFocus = () => refreshStatusAndModels(false);
    const onOnline = () => refreshStatusAndModels(true);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshStatusAndModels(false);
      }
    }, 120_000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.clearInterval(intervalId);
    };
  }, [loadModels, loadComposioApps, refreshStatusAndModels]);

  // Global Ctrl+` shortcut for terminal drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || conversations[0],
    [conversations, activeConvId]
  );

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activeConversation?.personaId) || personas[0],
    [personas, activeConversation?.personaId]
  );

  const activeModelId = activeConversation?.modelId || models[0]?.id || '';
  const activeModel = useMemo(
    () => models.find((m) => m.id === activeModelId),
    [models, activeModelId]
  );

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateConversation = useCallback((id: string, updater: (c: Conversation) => Conversation) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? updater(c) : c)));
  }, []);

  const markBgJobDelivered = useCallback((jobId: string) => {
    deliveredBgJobsRef.current.add(jobId);
    try {
      const arr = Array.from(deliveredBgJobsRef.current).slice(-200);
      localStorage.setItem('ojai.deliveredBgJobs.v1', JSON.stringify(arr));
    } catch {
      // ignore storage errors
    }
  }, []);

  const notifyBackgroundReply = useCallback((title: string, body: string) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const cleanBody = body.replace(/\s+/g, ' ').trim().slice(0, 160) || 'Finished your message.';
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            return reg.showNotification(title, {
              body: cleanBody,
              icon: '/pwa-192x192.png',
              tag: 'oj-ai-bg-reply',
            });
          }
          new Notification(title, { body: cleanBody });
          return undefined;
        })
        .catch(() => {
          try {
            new Notification(title, { body: cleanBody });
          } catch {
            // ignore notification errors
          }
        });
    } else {
      try {
        new Notification(title, { body: cleanBody });
      } catch {
        // ignore notification errors
      }
    }
  }, []);

  const syncBackgroundJobs = useCallback(async () => {
    try {
      const r = await fetch(`/api/chat/background?clientKey=${encodeURIComponent(composioUserId)}`, {
        cache: 'no-store',
      });
      if (!r.ok) return;
      const data = (await r.json()) as { ok?: boolean; items?: BackgroundChatJob[] };
      const items = Array.isArray(data.items) ? data.items : [];
      const activeItems = items.filter((j) => j.status === 'pending' || j.status === 'running');
      setBackgroundJobs(activeItems);

      const completed = items.filter((j) => j.status === 'done' || j.status === 'error');
      for (const job of completed) {
        if (deliveredBgJobsRef.current.has(job.id)) {
          void fetch(
            `/api/chat/background/${encodeURIComponent(job.id)}?clientKey=${encodeURIComponent(composioUserId)}`,
            { method: 'DELETE' }
          ).catch(() => {});
          continue;
        }
        markBgJobDelivered(job.id);
        void fetch(
          `/api/chat/background/${encodeURIComponent(job.id)}?clientKey=${encodeURIComponent(composioUserId)}`,
          { method: 'DELETE' }
        ).catch(() => {});

        const targetConvId =
          (job.convId && conversationsRef.current.some((c) => c.id === job.convId) && job.convId) ||
          conversationsRef.current[0]?.id;
        if (!targetConvId) continue;

        const replyContent =
          job.status === 'error'
            ? job.error || 'Background message failed.'
            : job.content || '(Completed with no text output.)';

        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== targetConvId) return c;
            const hasAssistant = c.messages.some((m) => m.id === job.assistantMsgId);
            if (hasAssistant) {
              return {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === job.assistantMsgId
                    ? {
                        ...m,
                        content: replyContent,
                        reasoning: job.reasoning ?? m.reasoning,
                        modelId: job.model || m.modelId,
                        toolCalls: job.toolCalls?.length ? job.toolCalls : m.toolCalls,
                        error: job.status === 'error',
                        timestamp: job.completedAt || Date.now(),
                      }
                    : m
                ),
                updatedAt: Date.now(),
              };
            }

            const newMsgs: ChatMessage[] = [];
            if (job.prompt) {
              newMsgs.push({
                id: `${job.assistantMsgId}_u`,
                role: 'user',
                content: job.prompt,
                timestamp: job.createdAt || Date.now(),
              });
            }
            newMsgs.push({
              id: job.assistantMsgId || uid('msg'),
              role: 'assistant',
              content: replyContent,
              reasoning: job.reasoning || '',
              modelId: job.model,
              toolCalls: job.toolCalls || [],
              error: job.status === 'error',
              timestamp: job.completedAt || Date.now(),
            });
            return {
              ...c,
              title: c.messages.length === 0 && job.prompt ? job.prompt.slice(0, 44) : c.title,
              messages: [...c.messages, ...newMsgs],
              updatedAt: Date.now(),
            };
          })
        );

        if (typeof document !== 'undefined' && document.hidden) {
          notifyBackgroundReply('OJ AI', replyContent);
        }
      }
    } catch {
      // ignore transient poll failures
    }
  }, [composioUserId, markBgJobDelivered, notifyBackgroundReply]);

  useEffect(() => {
    void syncBackgroundJobs();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncBackgroundJobs();
      }
    };
    const onFocus = () => void syncBackgroundJobs();
    const onOnline = () => void syncBackgroundJobs();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [syncBackgroundJobs]);

  useEffect(() => {
    if (!backgroundJobs.length) return;
    const id = window.setInterval(() => {
      void syncBackgroundJobs();
    }, 5000);
    return () => window.clearInterval(id);
  }, [backgroundJobs.length, syncBackgroundJobs]);

  // Automatic background handoff when user genuinely leaves/closes the app mid-generation
  useEffect(() => {
    let hiddenTimer: number | null = null;

    const dispatchBackgroundHandoff = (shouldAbortForegroundImmediately: boolean) => {
      const turn = activeTurnRef.current;
      if (!turn || turn.finished || turn.handedOff) return;
      turn.handedOff = true;

      // Compact messages to stay well below the browser 64KB keepalive body limit
      const compactMessages = turn.messages
        .map((m, idx) => {
          const rawContent = typeof m.content === 'string'
            ? m.content
            : Array.isArray(m.content)
            ? m.content
                .map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text?: unknown }).text || '') : '[Image]'))
                .join('\n')
            : '';
          const limit = idx === 0 ? 3500 : 2500;
          return {
            role: m.role,
            content: rawContent.slice(0, limit),
          };
        })
        .filter((m, idx, arr) => idx === 0 || idx >= Math.max(1, arr.length - 12));

      const payload = {
        clientKey: composioUserId,
        composioUserId,
        convId: turn.convId,
        assistantMsgId: turn.assistantMsgId,
        prompt: turn.prompt.slice(0, 2000),
        model: turn.model,
        models: turn.models,
        auto_fallback: turn.autoFallback,
        messages: compactMessages,
        temperature: turn.temperature,
        top_p: turn.topP,
        max_tokens: turn.maxTokens,
        frequency_penalty: turn.frequencyPenalty,
        presence_penalty: turn.presencePenalty,
      };
      const serialized = JSON.stringify(payload);
      const canKeepAlive = serialized.length < 55_000;

      fetch('/api/chat/background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
        ...(canKeepAlive ? { keepalive: true } : {}),
      })
        .then((res) => {
          if (res.ok) {
            setBackgroundJobs((prev) => [
              {
                id: `local_${turn.assistantMsgId}`,
                convId: turn.convId,
                assistantMsgId: turn.assistantMsgId,
                prompt: turn.prompt,
                model: turn.model,
                status: 'running',
                runAt: Date.now(),
                createdAt: Date.now(),
              },
              ...prev.filter((j) => j.assistantMsgId !== turn.assistantMsgId),
            ]);
            void syncBackgroundJobs();
            if (!shouldAbortForegroundImmediately && document.visibilityState === 'hidden') {
              abortRef.current?.abort();
            }
          } else {
            turn.handedOff = false;
          }
        })
        .catch(() => {
          turn.handedOff = false;
        });

      if (shouldAbortForegroundImmediately) {
        abortRef.current?.abort();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (hiddenTimer !== null) window.clearTimeout(hiddenTimer);
        hiddenTimer = window.setTimeout(() => {
          hiddenTimer = null;
          if (document.visibilityState === 'hidden') {
            dispatchBackgroundHandoff(false);
          }
        }, 1600);
      } else if (hiddenTimer !== null) {
        window.clearTimeout(hiddenTimer);
        hiddenTimer = null;
      }
    };
    const onPageHide = () => dispatchBackgroundHandoff(true);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      if (hiddenTimer !== null) window.clearTimeout(hiddenTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [composioUserId, syncBackgroundJobs]);

  const handleSetActiveModel = useCallback(
    (modelId: string) => {
      if (!activeConversation) return;
      updateConversation(activeConversation.id, (c) => ({ ...c, modelId, updatedAt: Date.now() }));
    },
    [activeConversation, updateConversation]
  );

  const handleSelectPersona = useCallback(
    (personaId: string) => {
      if (!activeConversation) return;
      const p = personas.find((x) => x.id === personaId);
      updateConversation(activeConversation.id, (c) => ({
        ...c,
        personaId,
        modelId: p?.defaultModelId || c.modelId,
        updatedAt: Date.now(),
      }));
    },
    [activeConversation, personas, updateConversation]
  );

  const handleExportWorkspace = useCallback(() => {
    const bundle = {
      exportedAt: new Date().toISOString(),
      settings,
      personas,
      slashCommands,
      skills,
      selfEdits,
      userFork,
      vfs,
      mcpServers,
      localTools: localTools.filter((t) => !t.builtIn),
      restConnectors,
      conversations,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, `oj-ai-workspace-${new Date().toISOString().slice(0, 10)}.json`);
  }, [settings, personas, slashCommands, skills, selfEdits, userFork, vfs, mcpServers, localTools, restConnectors, conversations]);

  const handleImportWorkspace = useCallback((jsonText: string) => {
    try {
      const data = JSON.parse(jsonText) as Partial<{
        settings: AppSettings;
        personas: Persona[];
        slashCommands: SlashCommand[];
        skills: Skill[];
        selfEdits: SelfEditEntry[];
        userFork: UserFork;
        vfs: VfsMap;
        mcpServers: McpServerConfig[];
        localTools: CustomLocalTool[];
        restConnectors: RestConnector[];
        conversations: Conversation[];
      }>;
      if (data.settings) setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
      if (Array.isArray(data.personas) && data.personas.length) setPersonas(data.personas);
      if (Array.isArray(data.slashCommands)) setSlashCommands(data.slashCommands);
      if (Array.isArray(data.skills)) setSkills(data.skills);
      if (Array.isArray(data.selfEdits)) setSelfEdits(data.selfEdits);
      if (data.userFork && typeof data.userFork === 'object') {
        setUserFork({ ...DEFAULT_USER_FORK, ...data.userFork });
      }
      if (data.vfs && typeof data.vfs === 'object') setVfs(data.vfs);
      if (Array.isArray(data.mcpServers)) setMcpServers(data.mcpServers);
      if (Array.isArray(data.localTools)) setLocalTools([...BUILTIN_LOCAL_TOOLS, ...data.localTools]);
      if (Array.isArray(data.restConnectors)) setRestConnectors(data.restConnectors);
      if (Array.isArray(data.conversations) && data.conversations.length) {
        setConversations(data.conversations);
        setActiveConvId(data.conversations[0].id);
      }
      return { ok: true, message: 'Workspace backup restored.' };
    } catch {
      return { ok: false, message: 'Could not parse backup JSON.' };
    }
  }, []);

  const handleResetAll = useCallback(() => {
    if (!resetPending) {
      setResetPending(true);
      window.setTimeout(() => setResetPending(false), 4000);
      return;
    }
    setResetPending(false);
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    setSettings(DEFAULT_SETTINGS);
    setPersonas(DEFAULT_PERSONAS);
    setSlashCommands(DEFAULT_SLASH_COMMANDS);
    setSkills(DEFAULT_SKILLS);
    setSelfEdits([]);
    setUserFork(DEFAULT_USER_FORK);
    setVfs(DEFAULT_VFS);
    setMcpServers([]);
    setLocalTools(BUILTIN_LOCAL_TOOLS);
    setRestConnectors([]);
    const fresh = createConversation(DEFAULT_PERSONAS[0].id, models[0]?.id || '');
    setConversations([fresh]);
    setActiveConvId(fresh.id);
    setTerminalHistory([]);
    setTerminalEntries([
      {
        id: uid('term'),
        cwd: '/workspace',
        command: '',
        output: 'Workspace reset to defaults.',
        timestamp: Date.now(),
      },
    ]);
  }, [resetPending, models]);

  // Execute terminal command helper (used by both TerminalDrawer and AI tool `terminal_run`)
  const runTerminal = useCallback(
    async (command: string, openDrawer = true): Promise<string> => {
      if (openDrawer) setTerminalOpen(true);
      const startCwd = cwdRef.current;
      setTerminalBusy(true);
      setTerminalHistory((prev) => [...prev, command].slice(-100));

      const res = await executeTerminalCommand(command, {
        cwd: startCwd,
        setCwd: (next) => {
          cwdRef.current = next;
          setCwd(next);
        },
        vfs: vfsRef.current,
        setVfs: (next) => {
          vfsRef.current = next;
          setVfs(next);
        },
        history: terminalHistory,
        settings: settingsRef.current,
        updateSettings,
        models: modelsRef.current,
        activeModelId,
        setActiveModelId: handleSetActiveModel,
        mcpServers,
        onExportWorkspace: handleExportWorkspace,
        onClearScreen: () => setTerminalEntries([]),
        onOpenFile: (path) => {
          setSelectedFilePath(path);
          setView('files');
        },
        onOpenBrowser: handleOpenBrowser,
        onAskModel: async (prompt) => {
          const r = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: activeModelId,
              messages: [{ role: 'user', content: prompt }],
              stream: false,
            }),
          });
          const d = (await r.json()) as {
            choices?: { message?: { content?: string } }[];
            error?: string;
          };
          if (!r.ok) return `Error: ${d.error || r.status}`;
          return d.choices?.[0]?.message?.content || '(empty response)';
        },
      });

      setTerminalBusy(false);
      if (command.trim() !== 'clear') {
        setTerminalEntries((prev) => [
          ...prev,
          {
            id: uid('term'),
            cwd: startCwd,
            command,
            output: res.output,
            isError: res.isError,
            timestamp: Date.now(),
          },
        ]);
      }
      return res.output || '(no output)';
    },
    [terminalHistory, updateSettings, activeModelId, handleSetActiveModel, mcpServers, handleExportWorkspace, handleOpenBrowser]
  );

  // Build unified OpenAI tool bindings from enabled Local, MCP, and REST connectors
  const toolBindings = useMemo<ResolvedToolBinding[]>(() => {
    const out: ResolvedToolBinding[] = [];

    for (const t of localTools) {
      if (!t.enabled) continue;
      out.push({
        source: 'local',
        def: {
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema as unknown as Record<string, unknown>,
          },
        },
        run: async (args) => {
          if (t.name === 'clock_now') {
            return JSON.stringify({
              iso: new Date().toISOString(),
              local: new Date().toString(),
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            });
          }
          if (t.name === 'fs_list') {
            const target = normalizePath(String(args.path || '/workspace'), cwdRef.current);
            const items = listChildren(vfsRef.current, target);
            return JSON.stringify({ path: target, items });
          }
          if (t.name === 'fs_read') {
            const target = normalizePath(String(args.path || ''), cwdRef.current);
            const node = vfsRef.current[target];
            if (!node || node.type !== 'file') return `Error: file not found: ${target}`;
            return node.content ?? '';
          }
          if (t.name === 'fs_write') {
            const target = normalizePath(String(args.path || ''), cwdRef.current);
            const content = String(args.content ?? '');
            const next = writeFile(vfsRef.current, target, content);
            vfsRef.current = next;
            setVfs(next);
            return `Wrote ${content.length} chars to ${target}`;
          }
          if (t.name === 'terminal_run') {
            return await runTerminal(String(args.command || ''), false);
          }
          if (t.name === 'js_eval') {
            const r = await runSandboxedJs(String(args.code || ''));
            return r.ok ? r.output : `Error: ${r.error}`;
          }
          if (t.name === 'web_fetch') {
            const r = await fetch('/api/fetch-url', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: String(args.url || '') }),
            });
            const d = (await r.json()) as { title?: string; text?: string; error?: string };
            if (!r.ok) return `Error: ${d.error || 'Fetch failed'}`;
            return `${d.title ? `# ${d.title}\n\n` : ''}${d.text || ''}`;
          }
          if (t.name === 'web_search') {
            const r = await fetch('/api/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                query: String(args.query || ''),
                limit: Number(args.limit) || 6,
              }),
            });
            const d = (await r.json()) as {
              results?: { title: string; url: string; snippet: string }[];
              error?: string;
            };
            if (!r.ok) return `Error: ${d.error || 'Search failed'}`;
            return JSON.stringify(d.results || [], null, 2);
          }
          if (t.name === 'fs_patch') {
            const target = normalizePath(String(args.path || ''), cwdRef.current);
            const findStr = String(args.find ?? '');
            const replaceStr = String(args.replace ?? '');
            const node = vfsRef.current[target];
            if (!node || node.type !== 'file') return `Error: file not found: ${target}`;
            const cur = node.content ?? '';
            if (!findStr || !cur.includes(findStr)) {
              return `Error: could not find exact text snippet in ${target}.`;
            }
            const next = writeFile(vfsRef.current, target, cur.replace(findStr, replaceStr));
            vfsRef.current = next;
            setVfs(next);
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'fs_patch', target, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Patched ${target} successfully.`;
          }
          if (t.name === 'skill_list') {
            return JSON.stringify(
              {
                skills: skillsRef.current.map((s) => ({
                  name: s.name,
                  trigger: s.trigger,
                  description: s.description,
                  enabled: s.enabled,
                })),
                commands: commandsRef.current.map((c) => ({ trigger: c.trigger, label: c.label })),
                customTools: localToolsRef.current
                  .filter((x) => !x.builtIn)
                  .map((x) => ({ name: x.name, description: x.description, enabled: x.enabled })),
                settings: {
                  theme: settingsRef.current.theme,
                  accent: settingsRef.current.accent,
                  font: settingsRef.current.font,
                  density: settingsRef.current.density,
                  messageStyle: settingsRef.current.messageStyle,
                  sidebarSide: settingsRef.current.sidebarSide,
                  autoFallback: settingsRef.current.autoFallback,
                },
              },
              null,
              2
            );
          }
          if (t.name === 'skill_upsert') {
            const name = String(args.name || '').trim();
            const instructions = String(args.instructions || '').trim();
            if (!name || !instructions) return 'Error: name and instructions are required.';
            const rawTrig = String(args.trigger || '').trim();
            const trigger = rawTrig ? (rawTrig.startsWith('/') ? rawTrig : `/${rawTrig}`) : '';
            const desc = String(args.description || '').trim();
            const enabled = args.enabled !== false;
            setSkills((prev) => {
              const idx = prev.findIndex(
                (s) =>
                  s.name.toLowerCase() === name.toLowerCase() ||
                  (trigger && s.trigger.toLowerCase() === trigger.toLowerCase())
              );
              const nextSkill: Skill = {
                id: idx >= 0 ? prev[idx].id : uid('skill'),
                name,
                trigger: trigger || (idx >= 0 ? prev[idx].trigger : ''),
                description: desc || (idx >= 0 ? prev[idx].description : ''),
                instructions,
                enabled,
                updatedAt: Date.now(),
              };
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = nextSkill;
                return copy;
              }
              return [...prev, nextSkill];
            });
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'skill_upsert', target: `${name}${trigger ? ` (${trigger})` : ''}`, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Saved skill "${name}"${trigger ? ` with trigger ${trigger}` : ''}.`;
          }
          if (t.name === 'skill_delete') {
            const key = String(args.name_or_trigger || '').trim().toLowerCase();
            if (!key) return 'Error: name_or_trigger is required.';
            setSkills((prev) =>
              prev.filter((s) => s.name.toLowerCase() !== key && s.trigger.toLowerCase() !== key)
            );
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'skill_delete', target: key, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Deleted skill matching "${key}".`;
          }
          if (t.name === 'command_upsert') {
            const rawTrig = String(args.trigger || '').trim();
            const template = String(args.template || '').trim();
            if (!rawTrig || !template) return 'Error: trigger and template are required.';
            const trigger = rawTrig.startsWith('/') ? rawTrig : `/${rawTrig}`;
            const label = String(args.label || trigger).trim();
            setSlashCommands((prev) => {
              const idx = prev.findIndex((c) => c.trigger.toLowerCase() === trigger.toLowerCase());
              const nextCmd: SlashCommand = {
                id: idx >= 0 ? prev[idx].id : uid('cmd'),
                trigger,
                label,
                template,
              };
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = nextCmd;
                return copy;
              }
              return [...prev, nextCmd];
            });
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'command_upsert', target: trigger, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Saved slash command ${trigger}.`;
          }
          if (t.name === 'tool_upsert') {
            const name = String(args.name || '')
              .trim()
              .replace(/[^a-zA-Z0-9_]/g, '_');
            const description = String(args.description || '').trim();
            const code = String(args.code || '');
            if (!name || !description || !code) {
              return 'Error: name, description, and code are required.';
            }
            let inputSchema: CustomLocalTool['inputSchema'] = { type: 'object', properties: {} };
            if (typeof args.parameters_json === 'string' && args.parameters_json.trim()) {
              try {
                inputSchema = JSON.parse(args.parameters_json);
              } catch {
                return 'Error: parameters_json must be valid JSON.';
              }
            }
            setLocalTools((prev) => {
              const existing = prev.find((x) => x.name === name && !x.builtIn);
              if (existing) {
                return prev.map((x) =>
                  x.id === existing.id ? { ...x, description, code, inputSchema, enabled: true } : x
                );
              }
              return [...prev, { id: uid('tool'), name, description, code, inputSchema, enabled: true }];
            });
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'tool_upsert', target: name, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Saved sandboxed custom tool "${name}". It is now enabled for future turns.`;
          }
          if (t.name === 'persona_update') {
            setPersonas((prev) =>
              prev.map((p) => {
                if (p.id !== activePersona.id) return p;
                return {
                  ...p,
                  ...(typeof args.systemPrompt === 'string' ? { systemPrompt: args.systemPrompt } : {}),
                  ...(typeof args.name === 'string' && args.name.trim() ? { name: args.name.trim() } : {}),
                  ...(typeof args.temperature === 'number'
                    ? { temperature: Math.min(2, Math.max(0, args.temperature)) }
                    : {}),
                  ...(typeof args.maxTokens === 'number'
                    ? { maxTokens: Math.min(16384, Math.max(256, Math.round(args.maxTokens))) }
                    : {}),
                };
              })
            );
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'persona_update', target: activePersona.name, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Updated active persona "${activePersona.name}".`;
          }
          if (t.name === 'app_config_update') {
            const patch: Partial<AppSettings> = {};
            if (args.theme === 'dark' || args.theme === 'light') patch.theme = args.theme;
            if (['indigo', 'teal', 'cobalt', 'amber', 'plum'].includes(String(args.accent))) {
              patch.accent = args.accent as AppSettings['accent'];
            }
            if (['dm-sans', 'plus-jakarta', 'mono'].includes(String(args.font))) {
              patch.font = args.font as AppSettings['font'];
            }
            if (['compact', 'default', 'comfortable'].includes(String(args.density))) {
              patch.density = args.density as AppSettings['density'];
            }
            if (args.messageStyle === 'editorial' || args.messageStyle === 'surface') {
              patch.messageStyle = args.messageStyle;
            }
            if (args.sidebarSide === 'left' || args.sidebarSide === 'right') {
              patch.sidebarSide = args.sidebarSide;
            }
            if (typeof args.browserSplitOpen === 'boolean') {
              patch.browserSplitOpen = args.browserSplitOpen;
            }
            if (typeof args.browserSplitPercent === 'number') {
              patch.browserSplitPercent = Math.min(85, Math.max(18, Math.round(args.browserSplitPercent)));
            }
            if (args.browserSplitSide === 'left' || args.browserSplitSide === 'right' || args.browserSplitSide === 'bottom') {
              patch.browserSplitSide = args.browserSplitSide;
            }
            if (typeof args.autoFallback === 'boolean') patch.autoFallback = args.autoFallback;
            if (typeof args.aliasKey === 'string' && args.aliasKey.trim() && typeof args.aliasCommand === 'string') {
              patch.aliases = {
                ...settingsRef.current.aliases,
                [args.aliasKey.trim()]: args.aliasCommand.trim(),
              };
            }
            updateSettings(patch);
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'app_config_update', target: Object.keys(patch).join(', ') || 'settings', timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Updated OJ AI settings: ${JSON.stringify(patch)}`;
          }
          if (t.name === 'self_code_read') {
            const f = userForkRef.current;
            return JSON.stringify(
              {
                scope: 'local-user-only (never affects shared app or other users)',
                enabled: f.enabled,
                appTitle: f.appTitle || 'OJ AI',
                welcomeMessage: f.welcomeMessage || 'What can I help with?',
                accentHex: f.accentHex,
                customCss: f.customCss,
                userCode: f.userCode,
                snapshotCount: f.history.length,
              },
              null,
              2
            );
          }
          if (t.name === 'self_code_update') {
            const summary = String(args.summary || 'AI updated local code copy').trim();
            const patch: Partial<
              Pick<UserFork, 'enabled' | 'appTitle' | 'welcomeMessage' | 'accentHex' | 'customCss' | 'userCode'>
            > = {};
            if (typeof args.enabled === 'boolean') patch.enabled = args.enabled;
            if (typeof args.appTitle === 'string') patch.appTitle = args.appTitle;
            if (typeof args.welcomeMessage === 'string') patch.welcomeMessage = args.welcomeMessage;
            if (typeof args.accentHex === 'string') patch.accentHex = args.accentHex;
            if (typeof args.customCss === 'string') patch.customCss = args.customCss;
            if (typeof args.userCode === 'string') patch.userCode = args.userCode;
            if (!Object.keys(patch).length) {
              return 'Error: provide at least one field (customCss, userCode, appTitle, welcomeMessage, accentHex, or enabled).';
            }
            const next = applyForkUpdate(userForkRef.current, patch, summary);
            userForkRef.current = next;
            setUserFork(next);
            setSelfEdits((prev) => [
              {
                id: uid('edit'),
                action: 'self_code_update',
                target: `${summary} [${Object.keys(patch).join(', ')}]`,
                timestamp: Date.now(),
              },
              ...prev.slice(0, 49),
            ]);
            return `Updated THIS user's personal local copy of OJ AI (${Object.keys(patch).join(', ')}). A snapshot was saved so it can be undone anytime in Settings -> My AI Code. Other users and the shared app are untouched.`;
          }
          if (t.name === 'self_code_patch') {
            const field = args.field === 'userCode' ? 'userCode' : args.field === 'customCss' ? 'customCss' : null;
            const findStr = String(args.find ?? '');
            const replaceStr = String(args.replace ?? '');
            const summary = String(args.summary || `AI patched ${field}`).trim();
            if (!field || !findStr) return 'Error: field ("customCss" or "userCode") and find are required.';
            const cur = userForkRef.current[field] || '';
            if (!cur.includes(findStr)) {
              return `Error: could not find exact text snippet inside ${field}. Call self_code_read first to inspect it.`;
            }
            const updatedVal = cur.replace(findStr, replaceStr);
            const next = applyForkUpdate(userForkRef.current, { [field]: updatedVal }, summary);
            userForkRef.current = next;
            setUserFork(next);
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'self_code_patch', target: `${field}: ${summary}`, timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return `Patched ${field} in THIS user's local copy of OJ AI. Snapshot saved for undo.`;
          }
          if (t.name === 'self_code_reset') {
            const mode = args.mode === 'undo' ? 'undo' : 'default';
            if (mode === 'undo') {
              const latest = userForkRef.current.history[0];
              if (!latest) return 'No previous local snapshot available to undo.';
              const next = restoreForkFromSnapshot(userForkRef.current, latest);
              userForkRef.current = next;
              setUserFork(next);
              setSelfEdits((prev) => [
                { id: uid('edit'), action: 'self_code_undo', target: latest.summary, timestamp: Date.now() },
                ...prev.slice(0, 49),
              ]);
              return `Restored previous local snapshot: "${latest.summary}".`;
            }
            userForkRef.current = DEFAULT_USER_FORK;
            setUserFork(DEFAULT_USER_FORK);
            setSelfEdits((prev) => [
              { id: uid('edit'), action: 'self_code_reset', target: 'defaults', timestamp: Date.now() },
              ...prev.slice(0, 49),
            ]);
            return 'Reset THIS user\'s personal local code copy back to defaults.';
          }
          if (t.name === 'browser_google') {
            const query = String(args.query || '').trim();
            if (!query) return 'Error: query is required.';
            setBrowserState((prev) => ({
              mode: 'google',
              address: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
              searchQuery: query,
              localPath: prev.localPath,
            }));
            ensureBrowserVisible();
            logBrowserAction('browser_google', query);
            const r = await fetch('/api/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ query, limit: Number(args.limit) || 8 }),
            });
            const d = (await r.json()) as {
              results?: { title: string; url: string; snippet: string }[];
              error?: string;
            };
            if (!r.ok) {
              logBrowserAction('browser_google', d.error || 'Search failed', 'error');
              return `Error: ${d.error || 'Search failed'}`;
            }
            return JSON.stringify(d.results || [], null, 2);
          }
          if (t.name === 'browser_open') {
            const raw = String(args.url || '').trim();
            if (!raw) return 'Error: url is required.';
            if (/^(javascript|vbscript|data):/i.test(raw)) {
              logBrowserAction('browser_open', `Blocked unsafe URL: ${raw}`, 'error');
              return 'Error: unsafe URL scheme blocked.';
            }
            if (raw.startsWith('local://') || raw.startsWith('/workspace/')) {
              const target = normalizePath(raw.replace(/^local:\/\//, ''), cwdRef.current);
              const node = vfsRef.current[target];
              if (!node || node.type !== 'file') {
                logBrowserAction('app_open', `Not found: ${target}`, 'error');
                return `Error: file not found: ${target}`;
              }
              setBrowserState({
                mode: 'app',
                address: `local://${target}`,
                searchQuery: '',
                localPath: target,
              });
              ensureBrowserVisible();
              logBrowserAction('app_open', target);
              return `Opened ${target} in the local App Tester viewport.`;
            }
            const isLikelyDomain = /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(raw) && !raw.includes(' ');
            const normalizedUrl = /^https?:\/\//i.test(raw)
              ? raw
              : isLikelyDomain
              ? `https://${raw}`
              : '';
            if (!normalizedUrl) {
              setBrowserState((prev) => ({
                mode: 'google',
                address: `https://www.google.com/search?q=${encodeURIComponent(raw)}`,
                searchQuery: raw,
                localPath: prev.localPath,
              }));
              ensureBrowserVisible();
              logBrowserAction('browser_google', raw);
              const sr = await fetch('/api/search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: raw, limit: 8 }),
              });
              const sd = (await sr.json()) as { results?: unknown[]; error?: string };
              return sr.ok ? JSON.stringify(sd.results || [], null, 2) : `Error: ${sd.error || 'Search failed'}`;
            }
            setBrowserState((prev) => ({
              mode: 'reader',
              address: normalizedUrl,
              searchQuery: '',
              localPath: prev.localPath,
            }));
            ensureBrowserVisible();
            logBrowserAction('browser_open', normalizedUrl);
            const r = await fetch('/api/fetch-url', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: normalizedUrl }),
            });
            const d = (await r.json()) as { title?: string; text?: string; error?: string };
            if (!r.ok) {
              logBrowserAction('browser_open', d.error || 'Fetch failed', 'error');
              return `Error: ${d.error || 'Fetch failed'}`;
            }
            return `${d.title ? `# ${d.title}\n\n` : ''}${d.text || ''}`;
          }
          if (t.name === 'app_open') {
            const target = normalizePath(String(args.path || '/workspace/preview.html'), cwdRef.current);
            const node = vfsRef.current[target];
            if (!node || node.type !== 'file') {
              logBrowserAction('app_open', `Not found: ${target}`, 'error');
              return `Error: file not found: ${target}`;
            }
            setBrowserState({
              mode: 'app',
              address: `local://${target}`,
              searchQuery: '',
              localPath: target,
            });
            ensureBrowserVisible();
            logBrowserAction('app_open', target);
            return `Opened ${target} in the App Tester viewport. You can now use app_inspect, app_click, app_type, app_scroll, app_press_key, and app_assert.`;
          }
          if (t.name === 'app_inspect') {
            const res = (await sendBridgeCommand('inspect')) as { error?: string };
            logBrowserAction('app_inspect', res?.error || 'Inspected app viewport', res?.error ? 'error' : 'ok');
            return JSON.stringify(res, null, 2);
          }
          if (t.name === 'app_click') {
            const selector = typeof args.selector === 'string' ? args.selector : undefined;
            const text = typeof args.text === 'string' ? args.text : undefined;
            const res = (await sendBridgeCommand('click', { selector, text })) as { error?: string };
            logBrowserAction(
              'app_click',
              res?.error || `Clicked ${selector || text || 'element'}`,
              res?.error ? 'error' : 'ok'
            );
            return JSON.stringify(res, null, 2);
          }
          if (t.name === 'app_type') {
            const selector = typeof args.selector === 'string' ? args.selector : undefined;
            const value = String(args.value ?? '');
            const res = (await sendBridgeCommand('type', { selector, value })) as { error?: string };
            logBrowserAction(
              'app_type',
              res?.error || `Typed into ${selector || 'input'}`,
              res?.error ? 'error' : 'ok'
            );
            return JSON.stringify(res, null, 2);
          }
          if (t.name === 'app_scroll') {
            const direction =
              args.direction === 'up' ||
              args.direction === 'down' ||
              args.direction === 'top' ||
              args.direction === 'bottom'
                ? args.direction
                : 'down';
            const selector = typeof args.selector === 'string' ? args.selector : undefined;
            const amount = typeof args.amount === 'number' ? args.amount : 320;
            const res = (await sendBridgeCommand('scroll', { direction, selector, amount })) as { error?: string };
            logBrowserAction(
              'app_scroll',
              res?.error || `Scrolled ${selector || direction}`,
              res?.error ? 'error' : 'ok'
            );
            return JSON.stringify(res, null, 2);
          }
          if (t.name === 'app_press_key') {
            const key = String(args.key || 'Enter');
            const selector = typeof args.selector === 'string' ? args.selector : undefined;
            const res = (await sendBridgeCommand('press_key', { key, selector })) as { error?: string };
            logBrowserAction(
              'app_press_key',
              res?.error || `Pressed ${key}`,
              res?.error ? 'error' : 'ok'
            );
            return JSON.stringify(res, null, 2);
          }
          if (t.name === 'app_assert') {
            const text = typeof args.text === 'string' ? args.text : undefined;
            const selector = typeof args.selector === 'string' ? args.selector : undefined;
            const noErrors = args.noErrors !== false;
            const res = (await sendBridgeCommand('assert', { text, selector, noErrors })) as {
              passed?: boolean;
              error?: string;
            };
            logBrowserAction(
              'app_assert',
              res?.error || `${res?.passed ? 'PASS' : 'FAIL'}: ${text || selector || 'no errors'}`,
              res?.error || !res?.passed ? 'error' : 'ok'
            );
            return JSON.stringify(res, null, 2);
          }
          if (t.name === 'add_api_key') {
            const apiKey = typeof args.apiKey === 'string' ? args.apiKey.trim() : '';
            if (!apiKey) return 'Error: apiKey is required.';
            try {
              const r = await fetch('/api/keys/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  apiKey,
                  provider: typeof args.provider === 'string' ? args.provider.trim() : undefined,
                  baseUrl: typeof args.baseUrl === 'string' ? args.baseUrl.trim() : undefined,
                  label: typeof args.label === 'string' ? args.label.trim() : undefined,
                }),
              });
              const d = (await r.json().catch(() => ({}))) as {
                ok?: boolean;
                provider?: string;
                providerName?: string;
                keyMasked?: string;
                baseUrl?: string;
                label?: string;
                modelsCount?: number;
                sampleModels?: string[];
                topModelId?: string;
                error?: string;
              };
              if (!r.ok || !d.ok) {
                return `Error: ${d.error || 'Failed to add and verify API key.'}`;
              }
              await loadModels(true, true);
              if (d.topModelId) {
                handleSetActiveModel(d.topModelId);
              }
              setServerStatus((s) => ({
                ...s,
                chatConfigured: true,
                ...(d.provider === 'experiential' ? { experientialConfigured: true } : {}),
              }));
              return JSON.stringify(
                {
                  ok: true,
                  provider: d.providerName || d.provider,
                  keyMasked: d.keyMasked,
                  baseUrl: d.baseUrl,
                  modelsAddedCount: d.modelsCount,
                  sampleModels: d.sampleModels,
                  selectedModelId: d.topModelId,
                  message: `Added ${d.providerName || d.provider} API key (${d.keyMasked}), discovered ${d.modelsCount} model(s), refreshed the model list, and selected ${d.topModelId}.`,
                },
                null,
                2
              );
            } catch (err) {
              return `Error: ${err instanceof Error ? err.message : 'Network error adding API key.'}`;
            }
          }
          if (t.name === 'list_api_keys') {
            try {
              const r = await fetch('/api/keys', { cache: 'no-store' });
              const d = (await r.json().catch(() => ({}))) as { keys?: unknown[]; error?: string };
              if (!r.ok) return `Error: ${d.error || 'Could not load API keys.'}`;
              return JSON.stringify(d.keys || [], null, 2);
            } catch (err) {
              return `Error: ${err instanceof Error ? err.message : 'Failed to list API keys.'}`;
            }
          }
          // Custom user tool
          const r = await runSandboxedJs(t.code, args);
          return r.ok ? r.output : `Error: ${r.error}`;
        },
      });
    }

    for (const s of mcpServers) {
      if (!s.enabled) continue;
      for (const tool of s.tools) {
        if (!tool.enabled) continue;
        const safeName = `mcp_${s.name.replace(/[^a-zA-Z0-9]/g, '_')}_${tool.name}`.slice(0, 64);
        out.push({
          source: 'mcp',
          def: {
            type: 'function',
            function: {
              name: safeName,
              description: `[MCP ${s.name}] ${tool.description}`,
              parameters: tool.inputSchema as unknown as Record<string, unknown>,
            },
          },
          run: async (args) => {
            const r = await fetch('/api/mcp/call', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url: s.url,
                headers: s.headers,
                name: tool.name,
                arguments: args,
              }),
            });
            const d = await r.json();
            return JSON.stringify(d);
          },
        });
      }
    }

    for (const c of restConnectors) {
      if (!c.enabled || !c.exposeAsTool) continue;
      out.push({
        source: 'rest',
        def: {
          type: 'function',
          function: {
            name: `rest_${c.name}`.slice(0, 64),
            description: `[REST ${c.method}] ${c.description}`,
            parameters: {
              type: 'object',
              properties: {
                input: { type: 'string', description: 'Optional input value interpolated into body template.' },
              },
            },
          },
        },
        run: async (args) => {
          const body = c.bodyTemplate
            ? c.bodyTemplate.replace(/\{\{input\}\}/g, String(args.input ?? ''))
            : undefined;
          const r = await fetch('/api/connector/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: c.url,
              method: c.method,
              headers: c.headers,
              body,
            }),
          });
          const d = (await r.json()) as { status?: number; body?: string; error?: string };
          if (!r.ok) return `Error: ${d.error || 'Request failed'}`;
          return d.body || `HTTP ${d.status}`;
        },
      });
    }

    out.push(
      {
        source: 'local',
        def: {
          type: 'function',
          function: {
            name: 'run_code',
            description:
              'Compile and run code on the server in an isolated sandbox. Supports cpp (C++20), c (C17), python (Python 3), javascript (Node.js), typescript, perl, and bash.',
            parameters: {
              type: 'object',
              properties: {
                language: {
                  type: 'string',
                  enum: ['cpp', 'c', 'python', 'javascript', 'typescript', 'perl', 'bash'],
                  description: 'Programming language to execute.',
                },
                code: { type: 'string', description: 'Source code to compile/run.' },
                stdin: { type: 'string', description: 'Optional standard input.' },
              },
              required: ['language', 'code'],
            },
          },
        },
        run: async (args) => {
          const r = await fetch('/api/run-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              language: String(args.language || ''),
              code: String(args.code || ''),
              stdin: typeof args.stdin === 'string' ? args.stdin : '',
            }),
          });
          const d = (await r.json()) as {
            ok?: boolean;
            exitCode?: number | null;
            stdout?: string;
            stderr?: string;
            compileError?: string;
            timedOut?: boolean;
            durationMs?: number;
            error?: string;
          };
          if (!r.ok && d.error) return `Error: ${d.error}`;
          return JSON.stringify(d, null, 2);
        },
      },
      {
        source: 'local',
        def: {
          type: 'function',
          function: {
            name: 'generate_image',
            description: 'Generate a high-quality photo or illustration from a text prompt and display it inline in the chat.',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: 'Detailed visual description of the photo.' },
                aspectRatio: {
                  type: 'string',
                  enum: ['1:1', '16:9', '9:16', '4:3', '3:4'],
                  description: 'Optional aspect ratio (default 1:1).',
                },
              },
              required: ['prompt'],
            },
          },
        },
        run: async (args) => {
          const prompt = String(args.prompt || '').trim();
          const aspectRatio = String(args.aspectRatio || '1:1');
          const r = await fetch('/api/generate-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt, aspectRatio }),
          });
          const d = (await r.json()) as {
            ok?: boolean;
            id?: string;
            imageUrl?: string;
            mimeType?: string;
            model?: string;
            error?: string;
          };
          if (!r.ok || !d.ok || !d.imageUrl) return `Error: ${d.error || 'Image generation failed.'}`;
          activeMediaCollectorRef.current?.({
            id: d.id || uid('img'),
            kind: 'image',
            url: d.imageUrl,
            mimeType: d.mimeType || 'image/png',
            prompt,
            aspectRatio,
            model: d.model,
          });
          return `Generated photo for "${prompt}" and attached it inline above.`;
        },
      },
      {
        source: 'local',
        def: {
          type: 'function',
          function: {
            name: 'generate_video',
            description: 'Generate an AI video clip (3s to 120s / 2 minutes; longer videos auto-extend and stitch seamlessly) and display it inline in chat.',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: 'Detailed scene, motion, and lighting description.' },
                aspectRatio: {
                  type: 'string',
                  enum: ['16:9', '9:16'],
                  description: 'Aspect ratio (default 16:9).',
                },
                duration: {
                  type: 'string',
                  description: 'Custom clip duration from 3s to 120s (e.g. "6s", "15s", "30s", "45s", "60s", "1m30s"). Default 6s.',
                },
              },
              required: ['prompt'],
            },
          },
        },
        run: async (args) => {
          const prompt = String(args.prompt || '').trim();
          const aspectRatio = String(args.aspectRatio || '16:9');
          const duration = String(args.duration || '6s');
          const r = await fetch('/api/generate-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt, aspectRatio, duration }),
          });
          const d = (await r.json()) as {
            ok?: boolean;
            id?: string;
            videoUrl?: string;
            mimeType?: string;
            duration?: string;
            model?: string;
            error?: string;
          };
          if (!r.ok || !d.ok || !d.videoUrl) return `Error: ${d.error || 'Video generation failed.'}`;
          activeMediaCollectorRef.current?.({
            id: d.id || uid('vid'),
            kind: 'video',
            url: d.videoUrl,
            mimeType: d.mimeType || 'video/mp4',
            prompt,
            aspectRatio,
            duration: d.duration || duration,
            model: d.model,
          });
          return `Generated video for "${prompt}" (${duration}, ${aspectRatio}) and attached it inline above.`;
        },
      }
    );

    // Built-in Composio app connector tools (always available so @app mentions work seamlessly)
    out.push(
      {
        source: 'composio',
        def: {
          type: 'function',
          function: {
            name: 'composio_list_apps',
            description:
              'Search Composio apps/websites or list connected apps for this user. Use when the user asks what apps are available or connected, or mentions @app.',
            parameters: {
              type: 'object',
              properties: {
                search: { type: 'string', description: 'Optional app name or keyword to search (e.g. gmail, github, notion, slack).' },
                connectedOnly: { type: 'boolean', description: 'Set true to return only already-connected apps.' },
              },
            },
          },
        },
        run: async (args) => {
          const params = new URLSearchParams({ userId: composioUserId, limit: '25' });
          if (args.search) params.set('search', String(args.search).trim());
          if (args.connectedOnly) params.set('connected', '1');
          const r = await fetch(`/api/composio/toolkits?${params.toString()}`, { cache: 'no-store' });
          const d = (await r.json()) as {
            configured?: boolean;
            items?: ComposioToolkit[];
            error?: string;
          };
          if (!r.ok) return `Error: ${d.error || 'Could not list Composio apps.'}`;
          const list = Array.isArray(d.items) ? d.items : [];
          if (!d.configured) {
            return JSON.stringify({
              configured: false,
              note: 'COMPOSIO_API_KEY is not configured on the server yet. Ask the user to add COMPOSIO_API_KEY in Settings -> Secrets to enable live OAuth connections.',
              popularApps: list.slice(0, 15).map((a) => ({ slug: a.slug, name: a.name })),
            });
          }
          return JSON.stringify({
            configured: true,
            count: list.length,
            apps: list.map((a) => ({
              slug: a.slug,
              name: a.name,
              connected: Boolean(a.connected),
              description: a.description?.slice(0, 120) || '',
            })),
          });
        },
      },
      {
        source: 'composio',
        def: {
          type: 'function',
          function: {
            name: 'composio_connect_app',
            description:
              'Generate a secure HTTPS sign-in / Connect Link for a Composio app toolkit (e.g. gmail, slack, notion, github, googlecalendar). Always return the markdown link to the user so they can tap it to authorize.',
            parameters: {
              type: 'object',
              properties: {
                toolkit: { type: 'string', description: 'App toolkit slug (lowercase, e.g. gmail, github, notion, slack).' },
              },
              required: ['toolkit'],
            },
          },
        },
        run: async (args) => {
          const toolkit = String(args.toolkit || '').trim().toLowerCase().replace(/^@/, '');
          if (!toolkit) return 'Error: toolkit slug is required.';
          const r = await fetch('/api/composio/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: composioUserId, toolkit }),
          });
          const d = (await r.json()) as {
            ok?: boolean;
            redirectUrl?: string;
            error?: string;
            code?: string;
          };
          if (!r.ok || !d.redirectUrl) {
            return `Error: ${d.error || 'Could not generate a Connect Link.'}`;
          }
          void loadComposioApps();
          return `Connect Link ready for ${toolkit}. Share this exact clickable link with the user so they can sign in:\n[Connect ${toolkit}](${d.redirectUrl})`;
        },
      },
      {
        source: 'composio',
        def: {
          type: 'function',
          function: {
            name: 'composio_search_tools',
            description:
              'Search executable Composio actions/tools for a user task or @app mention (e.g. "list unread emails in gmail", "create github issue", "send slack message"). Call this BEFORE composio_execute_tool to get the exact tool_slug and input schema.',
            parameters: {
              type: 'object',
              properties: {
                useCase: { type: 'string', description: 'What the user wants to do with the app.' },
                knownFields: { type: 'string', description: 'Optional known details like app slug, channel, repo, or email.' },
              },
              required: ['useCase'],
            },
          },
        },
        run: async (args) => {
          const useCase = String(args.useCase || '').trim();
          if (!useCase) return 'Error: useCase is required.';
          const knownFields = args.knownFields ? String(args.knownFields).trim() : undefined;
          const r = await fetch('/api/composio/search-tools', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: composioUserId, useCase, knownFields }),
          });
          const d = (await r.json()) as { ok?: boolean; data?: unknown; error?: string };
          if (!r.ok || !d.ok) {
            return `Error: ${d.error || 'Could not search Composio tools.'}`;
          }
          return JSON.stringify(d.data ?? {}).slice(0, 14000);
        },
      },
      {
        source: 'composio',
        def: {
          type: 'function',
          function: {
            name: 'composio_execute_tool',
            description:
              'Execute a specific Composio tool by tool_slug with its arguments object. First obtain the exact tool_slug and parameter names via composio_search_tools.',
            parameters: {
              type: 'object',
              properties: {
                toolSlug: { type: 'string', description: 'Exact Composio tool slug returned by composio_search_tools.' },
                arguments: { type: 'object', description: 'Arguments matching the tool input schema.' },
              },
              required: ['toolSlug'],
            },
          },
        },
        run: async (args) => {
          const toolSlug = String(args.toolSlug || args.tool_slug || '').trim();
          if (!toolSlug) return 'Error: toolSlug is required.';
          const toolArgs =
            args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
              ? (args.arguments as Record<string, unknown>)
              : {};
          const r = await fetch('/api/composio/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: composioUserId,
              toolSlug,
              arguments: toolArgs,
            }),
          });
          const d = (await r.json()) as {
            ok?: boolean;
            logId?: string;
            resultType?: string;
            data?: unknown;
            error?: string;
          };
          if (!r.ok || !d.ok) {
            return `Error: ${d.error || 'Composio tool execution failed.'}`;
          }
          void loadComposioApps();
          return JSON.stringify({
            logId: d.logId,
            resultType: d.resultType,
            data: d.data ?? {},
          }).slice(0, 14000);
        },
      }
    );

    return out;
  }, [localTools, mcpServers, restConnectors, composioUserId, loadComposioApps, loadModels, handleSetActiveModel, runTerminal, logBrowserAction, sendBridgeCommand]);

  const handleSaveSnippet = useCallback(
    (code: string, lang: string) => {
      const l = lang.toLowerCase();
      const ext = l.includes('cpp') || l === 'c++' || l === 'cc' || l === 'cxx'
        ? 'cpp'
        : l === 'c'
        ? 'c'
        : l.includes('py')
        ? 'py'
        : l.includes('ts')
        ? 'ts'
        : l.includes('js')
        ? 'js'
        : l.includes('rs') || l.includes('rust')
        ? 'rs'
        : l === 'go'
        ? 'go'
        : l.includes('java')
        ? 'java'
        : l.includes('sh') || l.includes('bash') || l.includes('zsh')
        ? 'sh'
        : l.includes('pl') || l.includes('perl')
        ? 'pl'
        : l.includes('sql')
        ? 'sql'
        : l.includes('css')
        ? 'css'
        : l.includes('html')
        ? 'html'
        : l.includes('json')
        ? 'json'
        : l.includes('yaml') || l.includes('yml')
        ? 'yml'
        : l.includes('toml')
        ? 'toml'
        : l.includes('md')
        ? 'md'
        : 'txt';
      const path = `/workspace/snippet_${Date.now().toString(36).slice(-4)}.${ext}`;
      setVfs((prev) => writeFile(prev, path, code));
      setSelectedFilePath(path);
      setView('files');
    },
    []
  );

  // Core chat + streaming + multi-step tool loop
  const runAssistantTurn = useCallback(
    async (convId: string, baseMessages: ChatMessage[]) => {
      if (!activeModelId) {
        updateConversation(convId, (c) => ({
          ...c,
          messages: [
            ...c.messages,
            {
              id: uid('msg'),
              role: 'assistant',
              content: 'No OpenRouter free model is selected yet. Open Models to pick one.',
              timestamp: Date.now(),
              error: true,
            },
          ],
        }));
        return;
      }

      // Abort any previous in-flight turn so two turns can never race
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }

      const myToken = ++turnTokenRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);

      const assistantMsgId = uid('msg');
      const initialAssistant: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        modelId: activeModelId,
        reasoning: '',
        toolCalls: [],
        timestamp: Date.now(),
      };

      updateConversation(convId, (c) => ({
        ...c,
        messages: [...baseMessages, initialAssistant],
        updatedAt: Date.now(),
      }));

      // Build OpenAI-compatible wire transcript
      const apiMessages: Record<string, unknown>[] = [];
      const activeSkills = skillsRef.current.filter((s) => s.enabled);
      const skillsContext = activeSkills.length
        ? `\n\nActive OJ AI Skills:\n${activeSkills
            .map((s) => `- ${s.name}${s.trigger ? ` (${s.trigger})` : ''}: ${s.instructions}`)
            .join('\n')}`
        : '';
      const fastThinking = settingsRef.current.fastThinking !== false;
      const unhurriedProtocol = fastThinking
        ? `\n\nResponse Speed & Clarity:\n- Keep your thinking fast and focused. Give clear, direct, helpful answers without overthinking, unnecessary repetition, or rambling. Use only the minimum tool steps needed to complete the task accurately.`
        : `\n\nThoroughness & Pacing:\n- Take as much time and as many tool steps as needed to complete the user's request carefully, accurately, and completely. Never rush, skip verification, or truncate answers early.`;
      const browserProtocol = `\n\nLocal Browser Access (available to ALL models):\nYou can open anything directly inside the user's built-in OJ AI browser. Never say you cannot open websites or browse.\n- If you have native tools (browser_open, browser_google, app_open, app_inspect, app_click, app_type, app_scroll, app_press_key, app_assert), call them directly.\n- If you do NOT have native tool calling, emit one of these exact tags on its own line and OJ AI will immediately execute it in the local browser:\n  [[OPEN_URL:https://example.com]] (opens any website or URL)\n  [[SEARCH:your search query]] (runs a live web search)\n  [[OPEN_APP:/workspace/preview.html]] (opens a workspace HTML file in the App Tester)`;
      const codeAndMediaProtocol = `\n\nCode Execution & Media Generation (available to ALL models):\n- You can write and run real code in C++20, C17, Python 3, JavaScript, TypeScript, Perl, and Bash (plus write any other language like Rust, Go, Java, Swift, SQL, HTML/CSS). Use the run_code tool to compile/test code, or provide fenced code blocks with the language tag so the user can tap Run right in chat.\n- For photos, ALWAYS use generate_image (or emit [[GEN_IMAGE:detailed visual prompt]] on its own line) so the photo appears inline in chat.\n- For videos or animations (custom duration 3s to 120s / 2 minutes), ALWAYS use generate_video (or emit [[GEN_VIDEO:duration|detailed visual scene, motion, camera, and lighting prompt]] or [[GEN_VIDEO:prompt]]) so the video appears directly inline in chat.`;
      const selfModProtocol = `\n\nPer-User Self-Modification (local copy ONLY — never affects other users or the shared app):\n- You can modify THIS user's own browser version of OJ AI live using self_code_read, self_code_update, self_code_patch, and self_code_reset:\n  * customCss: restyle the app UI immediately (themes, colors, bubbles, fonts, animations).\n  * userCode: sandboxed JS defining optional onUserMessage(text, ctx) and/or onAssistantMessage(text, ctx) hooks that transform messages.\n  * appTitle, welcomeMessage, accentHex: customize branding in this user's browser.\n- Always note clearly that changes only apply to this user's local copy and can be undone in Settings -> My AI Code (or ?safe=1 to pause).`;
      const latestUserMsg = [...baseMessages].reverse().find((m) => m.role === 'user');
      const mentionedApps = Array.from(
        new Set(
          Array.from(
            (latestUserMsg?.content || '').matchAll(/(^|\s)@([a-zA-Z0-9_-]{2,40})/g)
          ).map((match) => match[2].toLowerCase())
        )
      );
      const connectedSlugsList = composioConnectedAppsRef.current.map((a) => a.slug);
      const customRestList = restConnectorsRef.current
        .filter((c) => c.enabled && c.exposeAsTool)
        .map((c) => c.name);
      const mentionHint = mentionedApps.length
        ? `\n- The user explicitly mentioned: ${mentionedApps.map((s) => `@${s}`).join(', ')}. Immediately act on those app(s): call composio_search_tools first (and composio_execute_tool to perform the action), or if an app is not connected yet call composio_connect_app and present the clickable Connect Link. If a mention matches a custom REST connector (${customRestList.join(', ') || 'none'}), call that REST tool directly.`
        : '';
      const composioProtocol = `\n\nConnected Apps & @mentions (Composio):\n- You can connect and act inside external apps/websites via composio_list_apps, composio_connect_app, composio_search_tools, and composio_execute_tool.\n- Currently connected Composio app slugs: ${connectedSlugsList.length ? connectedSlugsList.join(', ') : '(none connected yet)'}.\n- When the user types @appname (e.g. @gmail, @github, @notion, @slack), treat it as a request to use that app right now: check/search its tools with composio_search_tools and run them with composio_execute_tool, or call composio_connect_app if the user hasn't authorized it yet.${mentionHint}`;
      const apiKeyProtocol = `\n\nAPI Key Management:\n- When the user gives you an API key (for example starting with xpl_, sk-or-, sk-apx, fai_, gsk_, sk-proj-, or sk_) or asks to add a new API key, ALWAYS call the add_api_key tool with the key (and optional provider/baseUrl/label if provided). It verifies the key, discovers all its models, adds them to the Models catalog, and automatically selects the top model from that key.\n- Never repeat the full raw API key back in your reply; only reference its masked form returned by the tool.\n- Call list_api_keys if the user asks which API keys are currently active.`;
      const sysPrompt = `${activePersona.systemPrompt.trim()}${unhurriedProtocol}${skillsContext}${browserProtocol}${codeAndMediaProtocol}${selfModProtocol}${composioProtocol}${apiKeyProtocol}`.trim();
      if (sysPrompt) {
        apiMessages.push({ role: 'system', content: sysPrompt });
      }
      const supportsVision = Boolean(
        modelsRef.current.find((m) => m.id === activeModelId)?.supportsVision
      );
      for (const m of baseMessages) {
        if (m.role === 'user') {
          let content = m.content;
          const imageAtts = (m.attachments || []).filter((a) =>
            a.content.startsWith('data:image/')
          );
          const textAtts = (m.attachments || []).filter(
            (a) => !a.content.startsWith('data:image/')
          );
          if (textAtts.length) {
            const filesBlock = textAtts
              .map((a) => `\n\n--- File: ${a.path} ---\n${a.content.slice(0, 12000)}`)
              .join('');
            content += filesBlock;
          }
          if (imageAtts.length && supportsVision) {
            apiMessages.push({
              role: 'user',
              content: [
                { type: 'text', text: content || 'What is in this image?' },
                ...imageAtts.map((a) => ({
                  type: 'image_url',
                  image_url: { url: a.content },
                })),
              ],
            });
          } else {
            if (imageAtts.length) {
              const names = imageAtts.map((a) => a.name).join(', ');
              content += `\n\n[Attached image(s): ${names}. The current model is text-only and cannot inspect images; switch to a vision-capable free model to analyze them.]`;
            }
            apiMessages.push({ role: 'user', content });
          }
        } else if (m.role === 'assistant' && !m.error && m.content.trim()) {
          if (looksLikeTokenSalad(m.content)) {
            apiMessages.push({
              role: 'assistant',
              content: '[Previous response had a temporary display glitch and was omitted.]',
            });
          } else {
            apiMessages.push({ role: 'assistant', content: m.content });
          }
        }
      }

      activeTurnRef.current = {
        token: myToken,
        convId,
        assistantMsgId,
        prompt: latestUserMsg?.content || '',
        model: activeModelId,
        models: settings.autoFallback ? settings.fallbackModels : [],
        autoFallback: settings.autoFallback,
        messages: apiMessages.map((x) => ({ ...x })),
        temperature: activePersona.temperature,
        topP: activePersona.topP,
        maxTokens: activePersona.maxTokens,
        frequencyPenalty: activePersona.frequencyPenalty,
        presencePenalty: activePersona.presencePenalty,
        finished: false,
        handedOff: false,
      };

      const enableTools = activePersona.enableTools && toolBindings.length > 0;
      const toolDefs = enableTools ? toolBindings.map((b) => b.def) : undefined;
      const traces: ToolCallTrace[] = [];
      const turnGeneratedMedia: GeneratedMediaItem[] = [];
      let totalContent = '';
      let totalReasoning = '';
      let usageInfo: ChatMessage['usage'] = undefined;
      let usedModelId = activeModelId;
      const effectiveMaxSteps = Math.max(1, Math.min(50, settings.maxToolSteps || 30));

      const syncAssistant = (patch: Partial<ChatMessage>) => {
        if (turnTokenRef.current !== myToken) return;
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === assistantMsgId ? { ...m, ...patch } : m)),
          updatedAt: Date.now(),
        }));
      };

      activeMediaCollectorRef.current = (item: GeneratedMediaItem) => {
        if (turnTokenRef.current !== myToken) return;
        turnGeneratedMedia.push(item);
        syncAssistant({ generatedMedia: [...turnGeneratedMedia] });
      };

      const runSingleStepRequest = async (opts: {
        model: string;
        stream: boolean;
        includeTools: boolean;
      }) => {
        const reqBody: Record<string, unknown> = {
          model: opts.model,
          models: settings.autoFallback ? settings.fallbackModels : [],
          auto_fallback: settings.autoFallback,
          messages: apiMessages,
          stream: opts.stream,
          temperature: activePersona.temperature,
          top_p: activePersona.topP,
          max_tokens: activePersona.maxTokens,
          frequency_penalty: activePersona.frequencyPenalty,
          presence_penalty: activePersona.presencePenalty,
        };
        if (opts.includeTools && toolDefs) reqBody.tools = toolDefs;

        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
          signal: controller.signal,
        });

        const headerSwitchedFrom = res.headers.get('X-OJ-Switched-From') || undefined;
        const headerActiveModel = res.headers.get('X-OJ-Active-Model') || undefined;
        const headerSwitchReasonRaw = res.headers.get('X-OJ-Switch-Reason');
        const headerSwitchReason = headerSwitchReasonRaw
          ? decodeURIComponent(headerSwitchReasonRaw)
          : undefined;

        if (headerSwitchedFrom && headerActiveModel && headerActiveModel !== activeModelId) {
          usedModelId = headerActiveModel;
          if (turnTokenRef.current === myToken) {
            updateConversation(convId, (c) => ({
              ...c,
              modelId: headerActiveModel,
              updatedAt: Date.now(),
            }));
            syncAssistant({
              modelId: headerActiveModel,
              switchedFrom: headerSwitchedFrom,
              switchReason: headerSwitchReason,
            });
          }
        }

        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          if (errJson.code === 'MISSING_API_KEY') {
            setServerStatus((s) => ({
              ...s,
              openRouterConfigured: false,
              customConfigured: false,
              chatConfigured: false,
            }));
          }
          throw new Error(errJson.error || `Request failed (HTTP ${res.status})`);
        }

        let stepContent = '';
        let stepReasoning = '';
        const stepToolCalls: { id: string; name: string; arguments: string }[] = [];
        const basePrefixContent = totalContent;
        const basePrefixReasoning = totalReasoning;

        if (!opts.stream) {
          const data = (await res.json()) as {
            error?: { message?: string } | string;
            model?: string;
            ojSwitchedFrom?: string;
            ojActiveModel?: string;
            ojSwitchReason?: string;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
            choices?: {
              message?: {
                content?: string;
                reasoning?: string;
                reasoning_content?: string;
                tool_calls?: {
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }[];
              };
            }[];
          };
          const errTxt =
            typeof data.error === 'string'
              ? data.error
              : data.error && typeof data.error === 'object'
              ? data.error.message
              : undefined;
          if (errTxt) throw new Error(errTxt);

          if (data.ojActiveModel) {
            usedModelId = data.ojActiveModel;
            if (turnTokenRef.current === myToken) {
              updateConversation(convId, (c) => ({
                ...c,
                modelId: data.ojActiveModel!,
                updatedAt: Date.now(),
              }));
            }
          } else if (data.model) {
            usedModelId = data.model;
          }
          if (data.usage) {
            usageInfo = {
              promptTokens: data.usage.prompt_tokens,
              completionTokens: data.usage.completion_tokens,
              totalTokens: data.usage.total_tokens,
            };
          }
          const msg = data.choices?.[0]?.message;
          stepContent = msg?.content || '';
          stepReasoning = msg?.reasoning || msg?.reasoning_content || '';
          if (Array.isArray(msg?.tool_calls)) {
            for (const tc of msg.tool_calls) {
              stepToolCalls.push({
                id: tc.id || uid('tc'),
                name: tc.function?.name || '',
                arguments: tc.function?.arguments || '{}',
              });
            }
          }
          const mergedContent = basePrefixContent && stepContent
            ? `${basePrefixContent}\n\n${stepContent}`
            : basePrefixContent || stepContent;
          const mergedReasoning = basePrefixReasoning && stepReasoning
            ? `${basePrefixReasoning}\n${stepReasoning}`
            : basePrefixReasoning || stepReasoning;
          totalContent = mergedContent;
          totalReasoning = mergedReasoning;
          syncAssistant({
            content: totalContent,
            reasoning: totalReasoning,
            modelId: usedModelId,
            switchedFrom: data.ojSwitchedFrom || headerSwitchedFrom,
            switchReason: data.ojSwitchReason || headerSwitchReason,
            usage: usageInfo,
          });
        } else {
          const reader = res.body?.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>();

          const processSseLine = (rawLine: string) => {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) return;
            const payloadStr = line.slice(5).trim();
            if (!payloadStr || payloadStr === '[DONE]') return;

            let chunk: {
              error?: { message?: string } | string;
              model?: string;
              usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
              choices?: {
                delta?: {
                  content?: string;
                  reasoning?: string;
                  reasoning_content?: string;
                  tool_calls?: {
                    index?: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }[];
                };
              }[];
            } | null = null;
            try {
              chunk = JSON.parse(payloadStr);
            } catch {
              return;
            }
            if (!chunk) return;
            if (typeof chunk.error === 'string' && chunk.error) throw new Error(chunk.error);
            if (chunk.error && typeof chunk.error === 'object' && chunk.error.message) {
              throw new Error(chunk.error.message);
            }
            if (chunk.model) usedModelId = chunk.model;
            if (chunk.usage) {
              usageInfo = {
                promptTokens: chunk.usage.prompt_tokens,
                completionTokens: chunk.usage.completion_tokens,
                totalTokens: chunk.usage.total_tokens,
              };
            }
            const delta = chunk.choices?.[0]?.delta;
            if (!delta) return;

            if (delta.reasoning || delta.reasoning_content) {
              const rPiece = delta.reasoning || delta.reasoning_content || '';
              stepReasoning += rPiece;
              totalReasoning =
                basePrefixReasoning && stepReasoning
                  ? `${basePrefixReasoning}\n${stepReasoning}`
                  : basePrefixReasoning || stepReasoning;
            }
            if (delta.content) {
              stepContent += delta.content;
              if (stepContent.length >= 64 && looksLikeTokenSalad(stepContent)) {
                throw new Error('__GLITCH_OUTPUT__');
              }
              totalContent =
                basePrefixContent && stepContent
                  ? `${basePrefixContent}\n\n${stepContent}`
                  : basePrefixContent || stepContent;
            }
            if (Array.isArray(delta.tool_calls)) {
              for (let i = 0; i < delta.tool_calls.length; i++) {
                const tc = delta.tool_calls[i];
                const idx = tc.index ?? i;
                const existing = toolCallMap.get(idx) || {
                  id: tc.id || uid('tc'),
                  name: '',
                  arguments: '',
                };
                if (tc.id) existing.id = tc.id;
                if (tc.function?.name) existing.name += tc.function.name;
                if (tc.function?.arguments) existing.arguments += tc.function.arguments;
                toolCallMap.set(idx, existing);
              }
            }

            syncAssistant({
              content: totalContent,
              reasoning: totalReasoning,
              modelId: usedModelId,
              usage: usageInfo,
              toolCalls: [...traces],
            });
          };

          if (reader) {
            const readNextWithStallGuard = async () => {
              let timer: number | null = null;
              try {
                return await Promise.race([
                  reader.read(),
                  new Promise<never>((_resolve, reject) => {
                    timer = window.setTimeout(() => {
                      void reader.cancel().catch(() => {});
                      reject(new Error('Model stopped responding mid-stream; switching automatically.'));
                    }, 90_000);
                  }),
                ]);
              } finally {
                if (timer !== null) window.clearTimeout(timer);
              }
            };

            while (true) {
              const { done, value } = await readNextWithStallGuard();
              if (done) {
                buffer += decoder.decode();
                break;
              }
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const rawLine of lines) {
                processSseLine(rawLine);
              }
            }
            if (buffer.trim()) {
              for (const remLine of buffer.split('\n')) {
                processSseLine(remLine);
              }
            }
          }

          toolCallMap.forEach((v) => {
            if (v.name) stepToolCalls.push(v);
          });
        }

        return { stepContent, stepReasoning, stepToolCalls };
      };

      try {
        for (let step = 0; step < effectiveMaxSteps; step++) {
          let stepContent = '';
          let stepReasoning = '';
          let stepToolCalls: { id: string; name: string; arguments: string }[] = [];

          // Automatic self-healing retry if an upstream free model glitches or returns empty
          let stepErr: unknown = null;
          const hasPollinations = modelsRef.current.some((m) => m.id === 'pollinations/openai/gpt-5.4-nano');
          const hasFreeAi = modelsRef.current.some((m) => m.id === 'freeai/auto/chat:free');
          for (let attempt = 0; attempt < 3; attempt++) {
            const attemptModel =
              attempt === 0
                ? activeModelId
                : settings.autoFallback
                ? attempt === 1
                  ? hasPollinations
                    ? 'pollinations/openai/gpt-5.4-nano'
                    : 'nvidia/nemotron-3.5-super-vl:free'
                  : hasFreeAi
                  ? 'freeai/auto/chat:free'
                  : 'google/gemma-4-31b-it:free'
                : activeModelId;
            const attemptStream = attempt === 0 ? settings.streamResponses : false;
            const attemptTools = attempt === 2 ? false : Boolean(toolDefs);
            const contentBeforeAttempt = totalContent;
            const reasoningBeforeAttempt = totalReasoning;

            try {
              const stepOut = await runSingleStepRequest({
                model: attemptModel,
                stream: attemptStream,
                includeTools: attemptTools,
              });
              stepContent = stepOut.stepContent;
              stepReasoning = stepOut.stepReasoning;
              stepToolCalls = stepOut.stepToolCalls;

              if (looksLikeTokenSalad(stepContent)) {
                if (attempt < 2) {
                  totalContent = contentBeforeAttempt;
                  totalReasoning = reasoningBeforeAttempt;
                  syncAssistant({ content: totalContent, reasoning: totalReasoning });
                  await new Promise((r) => setTimeout(r, 350));
                  continue;
                }
                throw new Error('The model returned corrupted output. Please try sending again or pick another model.');
              }

              // If model returned only reasoning and empty content with no tools, ask once for the direct answer
              if (!stepContent.trim() && stepReasoning.trim() && !stepToolCalls.length && attempt === 0) {
                apiMessages.push({
                  role: 'user',
                  content: 'Now output your final response clearly and directly.',
                });
                const rescueOut = await runSingleStepRequest({
                  model: attemptModel,
                  stream: false,
                  includeTools: false,
                });
                if (rescueOut.stepContent.trim() && !looksLikeTokenSalad(rescueOut.stepContent)) {
                  stepContent = rescueOut.stepContent;
                } else if (!looksLikeTokenSalad(stepReasoning)) {
                  stepContent = stepReasoning.trim();
                  totalContent = contentBeforeAttempt
                    ? `${contentBeforeAttempt}\n\n${stepContent}`
                    : stepContent;
                }
              }

              // If a step yielded zero content, zero reasoning, and zero tool calls, retry next attempt
              if (!stepContent.trim() && !stepToolCalls.length && !turnGeneratedMedia.length) {
                if (attempt < 2 && settings.autoFallback) {
                  totalContent = contentBeforeAttempt;
                  totalReasoning = reasoningBeforeAttempt;
                  await new Promise((r) => setTimeout(r, 450));
                  continue;
                }
              }

              stepErr = null;
              break;
            } catch (err) {
              const isGlitchErr = err instanceof Error && err.message === '__GLITCH_OUTPUT__';
              const errName = (err as Error)?.name || '';
              const errMsgLower = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
              const isTimeoutOrNetErr =
                errName === 'TimeoutError' ||
                errMsgLower.includes('aborted due to timeout') ||
                errMsgLower.includes('load failed') ||
                errMsgLower.includes('failed to fetch') ||
                errMsgLower.includes('networkerror');
              const isUserAbort =
                !isGlitchErr &&
                !isTimeoutOrNetErr &&
                (errName === 'AbortError' || controller.signal.aborted);
              if (isUserAbort) {
                throw err;
              }
              stepErr = isGlitchErr
                ? new Error('Model emitted glitched text; switched automatically.')
                : isTimeoutOrNetErr
                ? new Error('Connection timed out on mobile network; please retry or switch models.')
                : err;
              // Retry if no visible output was committed or if we caught a corrupted glitch / transient network drop
              if (attempt < 2 && (isGlitchErr || isTimeoutOrNetErr || totalContent === contentBeforeAttempt)) {
                totalContent = contentBeforeAttempt;
                totalReasoning = reasoningBeforeAttempt;
                if (isGlitchErr || isTimeoutOrNetErr) {
                  syncAssistant({ content: totalContent, reasoning: totalReasoning });
                }
                await new Promise((r) => setTimeout(r, isTimeoutOrNetErr ? 700 : 450));
                continue;
              }
              throw stepErr;
            }
          }

          if (stepErr) throw stepErr;

          if (!stepToolCalls.length) {
            // Fallback bridge: execute inline browser/media directives emitted by ANY model
            const directiveRegex = /\[\[(OPEN_URL|SEARCH|OPEN_APP|GEN_IMAGE|GEN_VIDEO):([^\]]+)\]\]/gi;
            let match: RegExpExecArray | null;
            let matchedAny = false;
            while ((match = directiveRegex.exec(stepContent)) !== null) {
              const kind = match[1].toUpperCase();
              const rawTarget = match[2].trim();
              if (!rawTarget) continue;
              matchedAny = true;

              if (kind === 'GEN_IMAGE' || kind === 'GEN_VIDEO') {
                const isVideo = kind === 'GEN_VIDEO';
                let directiveDuration = '6s';
                let mediaPrompt = rawTarget;
                if (isVideo) {
                  const pipeMatch = rawTarget.match(/^(\d+(?:\.\d+)?s|\d+m(?:\d+s)?|\d{1,2}:\d{2})\s*\|\s*(.+)$/i);
                  if (pipeMatch) {
                    directiveDuration = pipeMatch[1].trim();
                    mediaPrompt = pipeMatch[2].trim();
                  }
                }
                const traceId = uid('dir');
                traces.push({
                  id: traceId,
                  name: isVideo ? 'generate_video' : 'generate_image',
                  source: 'local',
                  arguments: JSON.stringify({
                    prompt: mediaPrompt,
                    ...(isVideo ? { duration: directiveDuration } : {}),
                  }),
                  status: 'running',
                });
                syncAssistant({ toolCalls: [...traces] });
                const tStart = performance.now();
                try {
                  const endpoint = isVideo ? '/api/generate-video' : '/api/generate-image';
                  const res = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      prompt: mediaPrompt,
                      aspectRatio: isVideo ? '16:9' : '1:1',
                      ...(isVideo ? { duration: directiveDuration } : {}),
                    }),
                    signal: controller.signal,
                  });
                  const d = (await res.json()) as {
                    ok?: boolean;
                    id?: string;
                    imageUrl?: string;
                    videoUrl?: string;
                    mimeType?: string;
                    duration?: string;
                    model?: string;
                    error?: string;
                  };
                  const url = isVideo ? d.videoUrl : d.imageUrl;
                  if (!res.ok || !d.ok || !url) {
                    throw new Error(d.error || `Failed to generate ${isVideo ? 'video' : 'photo'}.`);
                  }
                  turnGeneratedMedia.push({
                    id: d.id || uid(isVideo ? 'vid' : 'img'),
                    kind: isVideo ? 'video' : 'image',
                    url,
                    mimeType: d.mimeType || (isVideo ? 'video/mp4' : 'image/png'),
                    prompt: mediaPrompt,
                    aspectRatio: isVideo ? '16:9' : '1:1',
                    ...(isVideo ? { duration: d.duration || directiveDuration } : {}),
                    model: d.model,
                  });
                  const idx = traces.findIndex((x) => x.id === traceId);
                  if (idx >= 0) {
                    traces[idx] = {
                      ...traces[idx],
                      status: 'done',
                      durationMs: Math.round(performance.now() - tStart),
                      result: `Generated ${isVideo ? 'video' : 'photo'} successfully.`,
                    };
                  }
                  syncAssistant({
                    toolCalls: [...traces],
                    generatedMedia: [...turnGeneratedMedia],
                  });
                } catch (mediaErr) {
                  const idx = traces.findIndex((x) => x.id === traceId);
                  if (idx >= 0) {
                    traces[idx] = {
                      ...traces[idx],
                      status: 'error',
                      durationMs: Math.round(performance.now() - tStart),
                      result: mediaErr instanceof Error ? mediaErr.message : 'Media generation failed.',
                    };
                  }
                  syncAssistant({ toolCalls: [...traces] });
                }
                continue;
              }

              if (kind === 'SEARCH') {
                setBrowserState((prev) => ({
                  mode: 'google',
                  address: `https://www.google.com/search?q=${encodeURIComponent(rawTarget)}`,
                  searchQuery: rawTarget,
                  localPath: prev.localPath,
                }));
                ensureBrowserVisible();
                logBrowserAction('browser_google', rawTarget);
                traces.push({
                  id: uid('dir'),
                  name: 'browser_google',
                  source: 'local',
                  arguments: JSON.stringify({ query: rawTarget }),
                  result: `Opened search "${rawTarget}" in local browser.`,
                  status: 'done',
                  durationMs: 0,
                });
              } else if (kind === 'OPEN_APP') {
                const targetPath = normalizePath(rawTarget.replace(/^local:\/\//, ''), cwdRef.current);
                const node = vfsRef.current[targetPath];
                if (node && node.type === 'file') {
                  setBrowserState({
                    mode: 'app',
                    address: `local://${targetPath}`,
                    searchQuery: '',
                    localPath: targetPath,
                  });
                  ensureBrowserVisible();
                  logBrowserAction('app_open', targetPath);
                  traces.push({
                    id: uid('dir'),
                    name: 'app_open',
                    source: 'local',
                    arguments: JSON.stringify({ path: targetPath }),
                    result: `Opened ${targetPath} in App Tester.`,
                    status: 'done',
                    durationMs: 0,
                  });
                } else {
                  logBrowserAction('app_open', `Not found: ${targetPath}`, 'error');
                  traces.push({
                    id: uid('dir'),
                    name: 'app_open',
                    source: 'local',
                    arguments: JSON.stringify({ path: targetPath }),
                    result: `Error: file not found: ${targetPath}`,
                    status: 'error',
                    durationMs: 0,
                  });
                }
              } else if (kind === 'OPEN_URL') {
                if (/^(javascript|vbscript|data):/i.test(rawTarget)) {
                  logBrowserAction('browser_open', `Blocked unsafe URL: ${rawTarget}`, 'error');
                  traces.push({
                    id: uid('dir'),
                    name: 'browser_open',
                    source: 'local',
                    arguments: JSON.stringify({ url: rawTarget }),
                    result: 'Error: unsafe URL scheme blocked.',
                    status: 'error',
                    durationMs: 0,
                  });
                } else if (rawTarget.startsWith('local://') || rawTarget.startsWith('/workspace/')) {
                  const targetPath = normalizePath(rawTarget.replace(/^local:\/\//, ''), cwdRef.current);
                  const node = vfsRef.current[targetPath];
                  if (node && node.type === 'file') {
                    setBrowserState({
                      mode: 'app',
                      address: `local://${targetPath}`,
                      searchQuery: '',
                      localPath: targetPath,
                    });
                    ensureBrowserVisible();
                    logBrowserAction('app_open', targetPath);
                    traces.push({
                      id: uid('dir'),
                      name: 'app_open',
                      source: 'local',
                      arguments: JSON.stringify({ path: targetPath }),
                      result: `Opened ${targetPath} in App Tester.`,
                      status: 'done',
                      durationMs: 0,
                    });
                  }
                } else {
                  const looksLikeDomain =
                    /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(rawTarget) && !rawTarget.includes(' ');
                  const safeUrl = /^https?:\/\//i.test(rawTarget)
                    ? rawTarget
                    : looksLikeDomain
                    ? `https://${rawTarget}`
                    : '';
                  if (safeUrl) {
                    setBrowserState((prev) => ({
                      mode: 'reader',
                      address: safeUrl,
                      searchQuery: '',
                      localPath: prev.localPath,
                    }));
                    ensureBrowserVisible();
                    logBrowserAction('browser_open', safeUrl);
                    traces.push({
                      id: uid('dir'),
                      name: 'browser_open',
                      source: 'local',
                      arguments: JSON.stringify({ url: safeUrl }),
                      result: `Opened ${safeUrl} in local browser.`,
                      status: 'done',
                      durationMs: 0,
                    });
                  } else {
                    setBrowserState((prev) => ({
                      mode: 'google',
                      address: `https://www.google.com/search?q=${encodeURIComponent(rawTarget)}`,
                      searchQuery: rawTarget,
                      localPath: prev.localPath,
                    }));
                    ensureBrowserVisible();
                    logBrowserAction('browser_google', rawTarget);
                    traces.push({
                      id: uid('dir'),
                      name: 'browser_google',
                      source: 'local',
                      arguments: JSON.stringify({ query: rawTarget }),
                      result: `Searched "${rawTarget}" in local browser.`,
                      status: 'done',
                      durationMs: 0,
                    });
                  }
                }
              }
            }
            if (matchedAny) {
              const cleaned = totalContent
                .replace(/\[\[(OPEN_URL|SEARCH|OPEN_APP|GEN_IMAGE|GEN_VIDEO):[^\]]+\]\]/gi, '')
                .replace(/\n{3,}/g, '\n\n')
                .trim();
              const finalRaw =
                cleaned ||
                (turnGeneratedMedia.length > 0
                  ? `Created ${turnGeneratedMedia[0].kind === 'video' ? 'video' : 'photo'}: ${turnGeneratedMedia[0].prompt}`
                  : 'Opened in the local browser.');
              const hooked = await runUserForkHook('onAssistantMessage', finalRaw, userForkRef.current, {
                modelId: usedModelId,
                personaId: activePersona.id,
              });
              syncAssistant({
                content: hooked.text,
                reasoning: totalReasoning,
                modelId: usedModelId,
                usage: usageInfo,
                toolCalls: [...traces],
                ...(turnGeneratedMedia.length ? { generatedMedia: [...turnGeneratedMedia] } : {}),
              });
            } else if (userForkRef.current.enabled && userForkRef.current.userCode.trim() && totalContent) {
              const hooked = await runUserForkHook(
                'onAssistantMessage',
                totalContent,
                userForkRef.current,
                { modelId: usedModelId, personaId: activePersona.id }
              );
              if (hooked.text !== totalContent) {
                syncAssistant({
                  content: hooked.text,
                  reasoning: totalReasoning,
                  modelId: usedModelId,
                  usage: usageInfo,
                  toolCalls: [...traces],
                });
              }
            } else if (!totalContent.trim() && !turnGeneratedMedia.length && traces.length) {
              syncAssistant({
                content: 'Finished executing the requested actions.',
                reasoning: totalReasoning,
                modelId: usedModelId,
                usage: usageInfo,
                toolCalls: [...traces],
              });
            }
            break;
          }

          // Append assistant tool call request to wire transcript (empty string instead of null for max compatibility)
          apiMessages.push({
            role: 'assistant',
            content: stepContent || '',
            tool_calls: stepToolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: { name: tc.name, arguments: tc.arguments || '{}' },
            })),
          });

          // Run each tool call locally or via MCP/REST/Composio proxy
          for (const tc of stepToolCalls) {
            const binding = toolBindings.find((b) => b.def.function.name === tc.name);
            const trace: ToolCallTrace = {
              id: tc.id,
              name: tc.name,
              source: binding?.source || 'local',
              arguments: tc.arguments,
              status: 'running',
            };
            traces.push(trace);
            syncAssistant({ toolCalls: [...traces] });

            const tStart = performance.now();
            let resultStr = '';
            try {
              if (!binding) {
                throw new Error(`Tool "${tc.name}" is not enabled or unavailable.`);
              }
              let parsedArgs: Record<string, unknown> = {};
              try {
                parsedArgs = JSON.parse(tc.arguments || '{}');
              } catch {
                parsedArgs = {};
              }
              resultStr = await binding.run(parsedArgs);
              trace.status = 'done';
            } catch (err) {
              resultStr = `Error: ${err instanceof Error ? err.message : 'Tool execution failed'}`;
              trace.status = 'error';
            }
            trace.durationMs = Math.round(performance.now() - tStart);
            trace.result = resultStr;
            syncAssistant({ toolCalls: [...traces] });

            apiMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: resultStr.slice(0, 16000),
            });
          }

          if (activeTurnRef.current?.token === myToken) {
            activeTurnRef.current.messages = apiMessages.map((x) => ({ ...x }));
          }
        }
        if (activeTurnRef.current?.token === myToken) {
          activeTurnRef.current.finished = true;
        }
        if (turnTokenRef.current === myToken) {
          const finalMsgState = conversationsRef.current
            .find((c) => c.id === convId)
            ?.messages.find((m) => m.id === assistantMsgId);
          if (
            finalMsgState &&
            !finalMsgState.content.trim() &&
            !turnGeneratedMedia.length &&
            !traces.length
          ) {
            if (totalReasoning.trim() && !looksLikeTokenSalad(totalReasoning)) {
              syncAssistant({ content: totalReasoning.trim(), reasoning: totalReasoning });
            } else {
              syncAssistant({
                content:
                  'No response came back from the model this time. Please tap retry or send your message again.',
                error: true,
              });
            }
          }
        }
      } catch (err) {
        const errName = (err as Error)?.name || '';
        const rawErrMsg = err instanceof Error ? err.message : 'Unexpected chat error.';
        const lowerErrMsg = rawErrMsg.toLowerCase();
        const isTimeoutErr =
          errName === 'TimeoutError' || lowerErrMsg.includes('aborted due to timeout');
        const isLoadFail =
          lowerErrMsg.includes('load failed') || lowerErrMsg.includes('failed to fetch');

        if (errName === 'AbortError' && !isTimeoutErr) {
          const handedOff = activeTurnRef.current?.token === myToken && activeTurnRef.current.handedOff;
          if (handedOff) {
            syncAssistant({
              content: totalContent || 'Continuing in the background — safe to leave the app.',
              toolCalls: [...traces],
            });
          } else {
            syncAssistant({
              content: totalContent || 'Stopped.',
              toolCalls: [...traces],
            });
          }
        } else {
          const friendlyMsg = isTimeoutErr
            ? 'The request timed out before finishing. Tap retry or try again.'
            : isLoadFail
            ? 'Network connection dropped before finishing. Tap retry to continue.'
            : rawErrMsg;
          syncAssistant({
            content: totalContent ? `${totalContent}\n\nNote: ${friendlyMsg}` : friendlyMsg,
            error: !totalContent,
            toolCalls: [...traces],
          });
        }
      } finally {
        if (activeTurnRef.current?.token === myToken) {
          activeTurnRef.current = null;
        }
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        if (turnTokenRef.current === myToken || abortRef.current === null) {
          activeMediaCollectorRef.current = null;
          setIsStreaming(false);
        }
      }
    },
    [activeModelId, activePersona, ensureBrowserVisible, logBrowserAction, settings, toolBindings, updateConversation]
  );

  const handleGeneratedMedia = useCallback(
    (media: GeneratedMediaItem) => {
      if (!activeConversation) return;
      const assistantMsg: ChatMessage = {
        id: uid('msg'),
        role: 'assistant',
        content: `Created ${media.kind === 'video' ? 'video' : 'photo'}: ${media.prompt}`,
        modelId: media.model || activeModelId,
        generatedMedia: [media],
        timestamp: Date.now(),
      };
      updateConversation(activeConversation.id, (c) => ({
        ...c,
        title: c.messages.length === 0 ? media.prompt.slice(0, 44) || 'Generated media' : c.title,
        messages: [...c.messages, assistantMsg],
        updatedAt: Date.now(),
      }));
    },
    [activeConversation, activeModelId, updateConversation]
  );

  const handleSend = useCallback(
    (text: string, attachments: { path: string; name: string; content: string }[]) => {
      const targetConv = conversationsRef.current.find((c) => c.id === activeConvId) || conversationsRef.current[0];
      if (!targetConv) return;

      // Prevent accidental duplicate message sends (e.g. double-tap, IME Enter, async race)
      const now = Date.now();
      const sig = `${targetConv.id}::${text.trim()}::${attachments.map((a) => a.path).join(',')}`;
      if (now - lastSendGuardRef.current.ts < 1500 && lastSendGuardRef.current.sig === sig) {
        return;
      }
      lastSendGuardRef.current = { ts: now, sig };

      const dispatchMessage = (finalText: string) => {
        const latestConv =
          conversationsRef.current.find((c) => c.id === targetConv.id) || targetConv;
        const userMsg: ChatMessage = {
          id: uid('msg'),
          role: 'user',
          content: finalText,
          attachments: attachments.length ? attachments : undefined,
          timestamp: Date.now(),
        };
        const nextMessages = [...latestConv.messages, userMsg];
        const nextTitle =
          latestConv.messages.length === 0
            ? finalText.slice(0, 44) || attachments[0]?.name || 'New chat'
            : latestConv.title;

        updateConversation(latestConv.id, (c) => ({
          ...c,
          title: nextTitle,
          messages: nextMessages,
          updatedAt: Date.now(),
        }));
        void runAssistantTurn(latestConv.id, nextMessages);
      };

      if (userForkRef.current.enabled && userForkRef.current.userCode.trim()) {
        void runUserForkHook('onUserMessage', text, userForkRef.current, {
          conversationId: targetConv.id,
          personaId: activePersona.id,
        }).then((hooked) => dispatchMessage(hooked.text));
      } else {
        dispatchMessage(text);
      }
    },
    [activeConvId, activePersona.id, runAssistantTurn, updateConversation]
  );

  const handleScheduleBackgroundMessage = useCallback(
    async (opts: {
      prompt: string;
      delayMinutes?: number;
      runAt?: number;
      repeatEveryMinutes?: number;
    }): Promise<{ ok: boolean; error?: string }> => {
      const targetConv = conversationsRef.current.find((c) => c.id === activeConvId) || conversationsRef.current[0];
      if (!targetConv) return { ok: false, error: 'No active conversation.' };
      const cleanPrompt = opts.prompt.trim();
      if (!cleanPrompt) return { ok: false, error: 'Please enter a prompt.' };

      const runAt =
        typeof opts.runAt === 'number' && opts.runAt > Date.now()
          ? opts.runAt
          : opts.delayMinutes && opts.delayMinutes > 0
          ? Date.now() + opts.delayMinutes * 60 * 1000
          : Date.now();
      const isImmediate = runAt <= Date.now() + 2000;
      const assistantMsgId = uid('msg');

      const historyMsgs = targetConv.messages
        .filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.error && m.content.trim()))
        .slice(-20)
        .map((m) => ({ role: m.role, content: m.content }));

      const connectedSlugs = composioConnectedAppsRef.current.map((a) => a.slug);
      const sys = `${activePersona.systemPrompt.trim()}\n\nTake as much time and as many tool steps as needed to finish carefully.\nConnected Composio apps: ${connectedSlugs.length ? connectedSlugs.join(', ') : '(none connected yet)'}. You can use composio_list_apps, composio_connect_app, composio_search_tools, composio_execute_tool.`;
      const wireMessages: Record<string, unknown>[] = [
        { role: 'system', content: sys },
        ...historyMsgs,
        { role: 'user', content: cleanPrompt },
      ];

      if (isImmediate && !opts.repeatEveryMinutes) {
        const userMsg: ChatMessage = {
          id: uid('msg'),
          role: 'user',
          content: cleanPrompt,
          timestamp: Date.now(),
        };
        const placeholderAssistant: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: 'Running in background — safe to leave or close the app.',
          modelId: activeModelId || 'openrouter/free',
          timestamp: Date.now(),
        };
        updateConversation(targetConv.id, (c) => ({
          ...c,
          title: c.messages.length === 0 ? cleanPrompt.slice(0, 44) : c.title,
          messages: [...c.messages, userMsg, placeholderAssistant],
          updatedAt: Date.now(),
        }));
      }

      try {
        const res = await fetch('/api/chat/background', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientKey: composioUserId,
            composioUserId,
            convId: targetConv.id,
            assistantMsgId,
            prompt: cleanPrompt,
            model: activeModelId || 'openrouter/free',
            models: settings.autoFallback ? settings.fallbackModels : [],
            auto_fallback: settings.autoFallback,
            messages: wireMessages,
            temperature: activePersona.temperature,
            top_p: activePersona.topP,
            max_tokens: activePersona.maxTokens,
            frequency_penalty: activePersona.frequencyPenalty,
            presence_penalty: activePersona.presencePenalty,
            runAt,
            ...(opts.repeatEveryMinutes && opts.repeatEveryMinutes >= 1
              ? { repeatEveryMinutes: opts.repeatEveryMinutes }
              : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'Failed to schedule background message.' };
        }
        void syncBackgroundJobs();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
      }
    },
    [activeConvId, activeModelId, activePersona, composioUserId, settings, syncBackgroundJobs, updateConversation]
  );

  const handleCancelBackgroundJob = useCallback(
    async (jobId: string) => {
      setBackgroundJobs((prev) => prev.filter((j) => j.id !== jobId));
      try {
        await fetch(
          `/api/chat/background/${encodeURIComponent(jobId)}?clientKey=${encodeURIComponent(composioUserId)}`,
          { method: 'DELETE' }
        );
      } catch {
        // ignore delete errors
      }
      void syncBackgroundJobs();
    },
    [composioUserId, syncBackgroundJobs]
  );

  // Support launching OJ AI directly with a prompt (?prompt=... or ?send=...)
  useEffect(() => {
    if (urlPromptSentRef.current || typeof window === 'undefined' || !activeConversation) return;
    try {
      const url = new URL(window.location.href);
      const qPrompt = (url.searchParams.get('prompt') || url.searchParams.get('send') || '').trim();
      if (!qPrompt) return;
      urlPromptSentRef.current = true;
      url.searchParams.delete('prompt');
      url.searchParams.delete('send');
      window.history.replaceState(window.history.state, '', url.toString());
      setView('chat');
      window.setTimeout(() => {
        handleSend(qPrompt, []);
      }, 150);
    } catch {
      // ignore URL parsing errors
    }
  }, [activeConversation, handleSend]);

  const handleRegenerate = useCallback(() => {
    if (!activeConversation || isStreaming) return;
    const trimmed = [...activeConversation.messages];
    if (trimmed[trimmed.length - 1]?.role === 'assistant') {
      trimmed.pop();
    }
    if (!trimmed.length) return;
    void runAssistantTurn(activeConversation.id, trimmed);
  }, [activeConversation, isStreaming, runAssistantTurn]);

  const handleEditMessage = useCallback(
    (messageId: string, newText: string) => {
      if (!activeConversation || isStreaming) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;
      const updatedUser: ChatMessage = {
        ...activeConversation.messages[idx],
        content: newText,
        timestamp: Date.now(),
      };
      const truncated = [...activeConversation.messages.slice(0, idx), updatedUser];
      updateConversation(activeConversation.id, (c) => ({
        ...c,
        messages: truncated,
        updatedAt: Date.now(),
      }));
      void runAssistantTurn(activeConversation.id, truncated);
    },
    [activeConversation, isStreaming, runAssistantTurn, updateConversation]
  );

  const handleDeleteMessage = useCallback(
    (messageId: string) => {
      if (!activeConversation || isStreaming) return;
      updateConversation(activeConversation.id, (c) => ({
        ...c,
        messages: c.messages.filter((m) => m.id !== messageId),
        updatedAt: Date.now(),
      }));
    },
    [activeConversation, isStreaming, updateConversation]
  );

  const handleSetFeedback = useCallback(
    (messageId: string, feedback?: 'up' | 'down') => {
      if (!activeConversation) return;
      updateConversation(activeConversation.id, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === messageId ? { ...m, feedback } : m)),
      }));
    },
    [activeConversation, updateConversation]
  );

  const handleNewChat = () => {
    const fresh = createConversation(activePersona.id, activeModelId);
    setConversations((prev) => [fresh, ...prev]);
    setActiveConvId(fresh.id);
    setView('chat');
    setMobileMenuOpen(false);
  };

  const handleDeleteChat = (id: string) => {
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (!next.length) {
        const fresh = createConversation(activePersona.id, activeModelId);
        setActiveConvId(fresh.id);
        return [fresh];
      }
      if (id === activeConvId) setActiveConvId(next[0].id);
      return next;
    });
  };

  const handleTogglePinChat = (id: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c))
    );
  };

  const handleCommitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title: trimmed } : c))
      );
    }
    setRenamingConvId(null);
    setRenameDraft('');
  };

  const navItems: {
    id: ViewId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    desktopOnly?: boolean;
  }[] = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'models', label: 'Models', icon: Cpu },
    { id: 'browser', label: 'Browser', icon: Globe },
    { id: 'connections', label: 'Connections', icon: Plug },
    { id: 'files', label: 'Files', icon: FolderCode },
    ...(!isInstalled ? [{ id: 'desktop' as ViewId, label: 'Download', icon: Download }] : []),
    { id: 'customize', label: 'Customize', icon: Sliders },
  ];

  const visibleNavItems = navItems.filter((item) => !(item.desktopOnly && isPhoneViewport));

  const viewTitle = visibleNavItems.find((n) => n.id === view)?.label || 'OJ AI';

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(chatSearch.trim().toLowerCase())
  );
  const pinnedConvs = filteredConversations.filter((c) => c.pinned);
  const recentConvs = filteredConversations.filter((c) => !c.pinned);

  const renderConvRow = (conv: Conversation) => {
    const active = conv.id === activeConvId && view === 'chat';
    const isRenaming = renamingConvId === conv.id;
    return (
      <div
        key={conv.id}
        onClick={() => {
          if (isRenaming) return;
          setActiveConvId(conv.id);
          setView('chat');
          setMobileMenuOpen(false);
        }}
        className={`group flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl text-[13.5px] cursor-pointer transition-colors ${
          active
            ? 'bg-black/[0.06] dark:bg-white/[0.1] text-[#0D0D0D] dark:text-white font-medium'
            : 'text-neutral-700 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
        }`}
      >
        {isRenaming ? (
          <input
            type="text"
            value={renameDraft}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => handleCommitRename(conv.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCommitRename(conv.id);
              if (e.key === 'Escape') {
                setRenamingConvId(null);
                setRenameDraft('');
              }
            }}
            className="flex-1 min-w-0 bg-white dark:bg-[#242424] px-2 py-0.5 rounded-lg text-[13px] border border-black/15 dark:border-white/20 focus:outline-none"
          />
        ) : (
          <span className="truncate flex-1">{conv.title}</span>
        )}
        {!isRenaming && (
          <div className="flex items-center gap-0.5 opacity-80 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePinChat(conv.id);
              }}
              title={conv.pinned ? 'Unpin chat' : 'Pin chat'}
              className={`p-1 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.1] ${
                conv.pinned ? 'text-[#0D0D0D] dark:text-white' : 'text-neutral-400'
              }`}
            >
              <Pin className={`w-3 h-3 ${conv.pinned ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingConvId(conv.id);
                setRenameDraft(conv.title);
              }}
              title="Rename chat"
              className="p-1 rounded-md text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDeleteChat(conv.id);
              }}
              title="Delete chat"
              className="p-1 rounded-md text-neutral-400 hover:text-rose-500 hover:bg-rose-500/10"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full oj-glass border-0">
      <div className="px-3 pt-3 pb-2 space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search"
              aria-label="Search chats"
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-[14px] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-neutral-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleNewChat}
            title="New chat"
            aria-label="New chat"
            className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] shrink-0"
          >
            <SquarePen className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            className="hidden lg:inline-flex w-9 h-9 rounded-xl items-center justify-center text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] shrink-0"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close menu"
            className="lg:hidden w-9 h-9 rounded-xl inline-flex items-center justify-center text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <nav className="px-2 space-y-0.5 shrink-0" aria-label="Primary navigation">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active =
            item.id === 'browser'
              ? view === 'browser' || settings.browserSplitOpen
              : view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'browser') {
                  if (view === 'browser') {
                    setView('chat');
                    updateSettings({ browserSplitOpen: true });
                  } else {
                    updateSettings({ browserSplitOpen: !settings.browserSplitOpen });
                  }
                } else {
                  setView(item.id);
                }
                setMobileMenuOpen(false);
              }}
              className={`w-full items-center gap-3 px-3 py-2 rounded-xl text-[14px] transition-colors whitespace-nowrap ${
                item.desktopOnly ? 'hidden lg:flex' : 'flex'
              } ${
                active
                  ? 'bg-black/[0.06] dark:bg-white/[0.1] text-[#0D0D0D] dark:text-white font-medium'
                  : 'text-neutral-700 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-[17px] h-[17px] shrink-0 text-neutral-500 dark:text-neutral-400" />
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {pinnedConvs.length > 0 && (
          <div className="space-y-0.5">
            <div className="px-3 pb-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              Pinned
            </div>
            {pinnedConvs.map(renderConvRow)}
          </div>
        )}

        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Recent
          </div>
          {recentConvs.length > 0 ? (
            recentConvs.map(renderConvRow)
          ) : (
            <div className="px-3 py-2 text-xs text-neutral-400">No matching chats</div>
          )}
        </div>
      </div>

      <div className="p-2.5 border-t border-black/[0.06] dark:border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={() => {
            setView('customize');
            setMobileMenuOpen(false);
          }}
          className="w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold flex items-center justify-center shrink-0">
              OJ
            </div>
            <div className="min-w-0 text-left">
              <div className="text-[13px] font-medium text-[#0D0D0D] dark:text-white truncate">
                {userFork.enabled && userFork.appTitle.trim() ? userFork.appTitle.trim() : 'OJ AI'}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">
                {models.length} free models
              </div>
            </div>
          </div>
          <Settings className="w-4 h-4 text-neutral-400 shrink-0" />
        </button>
      </div>
    </div>
  );

  const cycleColorTheme = () => {
    const current = getColorTheme(settings.colorTheme, settings.theme);
    const idx = COLOR_THEMES.findIndex((t) => t.id === current.id);
    const next = COLOR_THEMES[(idx + 1) % COLOR_THEMES.length];
    updateSettings({ colorTheme: next.id, theme: next.mode });
    showToast(`Theme: ${next.name}`, 'info');
  };

  return (
    <div
      className={`fixed inset-0 w-full overflow-hidden flex oj-shell-surface ${
        settings.sidebarSide === 'right' ? 'flex-row-reverse' : 'flex-row'
      }`}
    >
      <div className="oj-ambient-bg" aria-hidden="true" />
      {/* Desktop collapsible sidebar */}
      <aside
        aria-hidden={sidebarCollapsed}
        className={`relative z-10 hidden lg:block shrink-0 overflow-hidden oj-sidebar-shell ${
          sidebarCollapsed
            ? 'w-0 opacity-0 border-0 pointer-events-none'
            : `w-64 opacity-100 ${settings.sidebarSide === 'right' ? 'border-l' : 'border-r'} border-black/[0.06] dark:border-white/[0.08]`
        }`}
      >
        <div className="w-64 h-full">
          {sidebarContent}
        </div>
      </aside>

      {/* Mobile sidebar drawer */}
      {mobileMenuOpen && (
        <div
          className={`fixed inset-0 z-50 lg:hidden flex ${
            settings.sidebarSide === 'right' ? 'justify-end' : 'justify-start'
          }`}
        >
          <div
            className="fixed inset-0 bg-black/50 oj-backdrop-enter"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside
            className={`relative z-10 w-64 max-w-[82vw] h-full shadow-xl bg-[#F9F9F9] dark:bg-[#171717] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] ${
              settings.sidebarSide === 'right'
                ? 'pr-[env(safe-area-inset-right)] oj-drawer-right'
                : 'pl-[env(safe-area-inset-left)] oj-drawer-left'
            }`}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 min-h-0">
        <header
          className={`pt-[env(safe-area-inset-top)] oj-glass-header shrink-0 ${
            view === 'chat'
              ? 'border-b border-transparent sm:border-black/[0.06] sm:dark:border-white/[0.08]'
              : 'border-b border-black/[0.06] dark:border-white/[0.08]'
          }`}
        >
          <div className="relative min-h-[52px] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
              aria-label="Open navigation menu"
            >
              <Menu className="w-[22px] h-[22px]" />
            </button>
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title="Expand sidebar"
                aria-label="Expand sidebar"
                className="hidden lg:inline-flex p-1.5 -ml-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <span className="hidden sm:inline text-sm font-semibold text-[#0D0D0D] dark:text-[#ECECEC] whitespace-nowrap shrink-0">
              {viewTitle}
            </span>
          </div>

          {/* Centered iOS title & interactive model selector on mobile */}
          <div className="sm:hidden absolute left-1/2 -translate-x-1/2 max-w-[60vw]" data-header-model="true">
            {view === 'chat' ? (
              <button
                type="button"
                onClick={() => setHeaderModelMenuOpen(true)}
                aria-expanded={headerModelMenuOpen}
                aria-haspopup="dialog"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[15px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] max-w-full transition-colors"
              >
                <ProviderLogo provider={resolveModelProviderKey(activeModel, activeModelId)} size="xs" />
                <span className="truncate">{getCleanModelName(activeModel, activeModelId)}</span>
                <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
              </button>
            ) : (
              <span className="text-[17px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                {viewTitle}
              </span>
            )}
          </div>

          {/* Desktop header actions */}
          <div className="hidden sm:flex items-center gap-2 min-w-0">
            {models.length > 0 && (
              <button
                type="button"
                onClick={() => setHeaderModelMenuOpen(true)}
                aria-expanded={headerModelMenuOpen}
                aria-haspopup="dialog"
                aria-label="Choose active model"
                className="inline-flex items-center gap-2 max-w-[260px] lg:max-w-[320px] pl-1.5 pr-3 py-1 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E] border border-black/[0.06] dark:border-white/[0.08] text-xs text-[#0D0D0D] dark:text-white transition-colors min-w-0"
              >
                <ProviderLogo provider={resolveModelProviderKey(activeModel, activeModelId)} size="sm" />
                <span className="font-semibold truncate">
                  {getCleanModelName(activeModel, activeModelId)}
                </span>
                <span className="hidden lg:inline text-neutral-500 dark:text-neutral-400 shrink-0">
                  {getProviderMeta(resolveModelProviderKey(activeModel, activeModelId)).shortName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
              </button>
            )}

            <PWAInstallButton compact onOpenDownload={() => setView('desktop')} />

            <button
              type="button"
              onClick={() => {
                if (view === 'browser') {
                  setView('chat');
                  updateSettings({ browserSplitOpen: true });
                } else {
                  updateSettings({ browserSplitOpen: !settings.browserSplitOpen });
                }
              }}
              title="Toggle split-screen Google Browser & App Tester"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                view === 'browser' || settings.browserSplitOpen
                  ? 'border-[#0D0D0D]/35 dark:border-white/35 bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white'
                  : 'border-black/10 dark:border-white/10 text-neutral-700 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Browser</span>
            </button>

            <button
              type="button"
              onClick={() => setTerminalOpen((v) => !v)}
              title="Toggle terminal (Ctrl+`)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                terminalOpen
                  ? 'border-[#0D0D0D]/35 dark:border-white/35 bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white'
                  : 'border-black/10 dark:border-white/10 text-neutral-700 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Terminal</span>
            </button>

            <button
              type="button"
              onClick={cycleColorTheme}
              title={`Cycle theme (${getColorTheme(settings.colorTheme, settings.theme).name})`}
              aria-label="Cycle color theme"
              className="p-1.5 rounded-full border border-black/10 dark:border-white/10 text-neutral-700 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors shrink-0"
            >
              <Palette className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                const nextMode = settings.theme === 'dark' ? 'light' : 'dark';
                const nextPreset = nextMode === 'dark' ? 'midnight-black' : 'apple-light';
                updateSettings({ theme: nextMode, colorTheme: nextPreset });
                showToast(nextMode === 'dark' ? 'Switched to Midnight Black' : 'Switched to Apple Light', 'info');
              }}
              title="Toggle light/dark mode"
              className="p-1.5 rounded-full border border-black/10 dark:border-white/10 text-neutral-700 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors shrink-0"
            >
              {settings.theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Mobile compact actions menu */}
          <div className="sm:hidden flex items-center gap-0.5 relative shrink-0" data-mobile-actions="true">
            {!isInstalled && view !== 'desktop' && (
              <button
                type="button"
                onClick={() => setView('desktop')}
                aria-label="Download OJ AI"
                title="Download OJ AI"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
              >
                <Download className="w-[19px] h-[19px]" />
              </button>
            )}
            {view === 'chat' && (
              <button
                type="button"
                onClick={handleNewChat}
                aria-label="New chat"
                title="New chat"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
              >
                <SquarePen className="w-[20px] h-[20px]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileActionsOpen((v) => !v)}
              aria-label="Open actions menu"
              aria-expanded={mobileActionsOpen}
              aria-haspopup="menu"
              data-mobile-actions="true"
              className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full transition-colors ${
                mobileActionsOpen || terminalOpen || settings.browserSplitOpen
                  ? 'bg-[#F4F4F4] dark:bg-[#2F2F2F] text-[#0D0D0D] dark:text-white'
                  : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]'
              }`}
            >
              <MoreHorizontal className="w-[22px] h-[22px]" />
            </button>

            {mobileActionsOpen && (
              <div
                role="menu"
                aria-label="Workspace actions"
                data-mobile-actions="true"
                className="oj-pop-enter origin-top-right absolute right-0 top-full mt-2 z-50 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl p-1.5 space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTerminalOpen((v) => !v);
                    setMobileActionsOpen(false);
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-sm transition-colors ${
                    terminalOpen
                      ? 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white font-medium'
                      : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Terminal className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
                    Terminal
                  </span>
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    {terminalOpen ? 'Open' : 'Closed'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (view === 'browser') {
                      setView('chat');
                      updateSettings({ browserSplitOpen: true });
                    } else {
                      updateSettings({ browserSplitOpen: !settings.browserSplitOpen });
                    }
                    setMobileActionsOpen(false);
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-sm transition-colors ${
                    view === 'browser' || settings.browserSplitOpen
                      ? 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white font-medium'
                      : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Globe className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
                    Browser
                  </span>
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    {view === 'browser' || settings.browserSplitOpen ? 'Open' : 'Closed'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    cycleColorTheme();
                    setMobileActionsOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <Palette className="w-4 h-4 text-neutral-500 dark:text-neutral-400 shrink-0" />
                    <span className="truncate">Next theme</span>
                  </span>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate max-w-[96px]">
                    {getColorTheme(settings.colorTheme, settings.theme).name}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const nextMode = settings.theme === 'dark' ? 'light' : 'dark';
                    updateSettings({
                      theme: nextMode,
                      colorTheme: nextMode === 'dark' ? 'midnight-black' : 'apple-light',
                    });
                    setMobileActionsOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5">
                    {settings.theme === 'dark' ? (
                      <Sun className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
                    ) : (
                      <Moon className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
                    )}
                    {settings.theme === 'dark' ? 'Light mode' : 'Dark mode'}
                  </span>
                </button>

                {models.length > 0 && (
                  <div className="pt-1 mt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileActionsOpen(false);
                        setHeaderModelMenuOpen(true);
                      }}
                      className="w-full min-h-[48px] px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ProviderLogo provider={resolveModelProviderKey(activeModel, activeModelId)} size="sm" />
                        <div className="min-w-0">
                          <div className="text-[11px] text-neutral-500 leading-tight">Active model</div>
                          <div className="text-sm font-medium text-[#0D0D0D] dark:text-white truncate">
                            {getCleanModelName(activeModel, activeModelId)}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                    </button>
                  </div>
                )}

                <div className="pt-1 border-t border-black/[0.06] dark:border-white/[0.08] empty:hidden">
                  <PWAInstallButton
                    menuItem
                    onOpenDownload={() => {
                      setMobileActionsOpen(false);
                      setView('desktop');
                    }}
                  />
                </div>
              </div>
            )}
          </div>
          </div>
        </header>

        <main
          ref={splitContainerRef}
          style={{ '--browser-split': `${clampedSplitPercent}%` } as React.CSSProperties}
          className={`flex-1 min-h-0 overflow-hidden flex ${
            view === 'browser' || !settings.browserSplitOpen
              ? 'flex-col'
              : settings.browserSplitSide === 'bottom'
              ? 'flex-col'
              : settings.browserSplitSide === 'left'
              ? 'flex-col-reverse md:flex-row-reverse'
              : 'flex-col md:flex-row'
          }`}
        >
          {/* AI Workspace Pane */}
          <div className={view === 'browser' ? 'hidden' : 'flex-1 min-w-0 min-h-0 overflow-hidden'}>
            <div key={view} className="h-full w-full min-w-0 min-h-0 oj-view-enter">
            {view === 'chat' && activeConversation && (
              <ChatView
                conversation={activeConversation}
                persona={activePersona}
                personas={personas}
                onSelectPersona={handleSelectPersona}
                onUpdatePersonaParams={(patch) =>
                  setPersonas((prev) =>
                    prev.map((p) => (p.id === activePersona.id ? { ...p, ...patch } : p))
                  )
                }
                activeModel={activeModel}
                activeModelId={activeModelId}
                models={models}
                modelsLoading={modelsLoading}
                onRefreshModels={() => void loadModels(true)}
                onSelectModel={handleSetActiveModel}
                openRouterConfigured={Boolean(
                  serverStatus.chatConfigured ??
                    (serverStatus.openRouterConfigured || serverStatus.customConfigured)
                )}
                enabledToolCount={toolBindings.length}
                settings={settings}
                slashCommands={slashCommands}
                skills={skills}
                vfs={vfs}
                isStreaming={isStreaming}
                onSend={handleSend}
                onEditMessage={handleEditMessage}
                onDeleteMessage={handleDeleteMessage}
                onSetFeedback={handleSetFeedback}
                onStop={() => {
                  abortRef.current?.abort();
                  abortRef.current = null;
                  activeTurnRef.current = null;
                  activeMediaCollectorRef.current = null;
                  setIsStreaming(false);
                }}
                onRegenerate={handleRegenerate}
                onRunTerminalCommand={(cmd) => void runTerminal(cmd, true)}
                onSaveSnippet={handleSaveSnippet}
                onOpenModels={() => setView('models')}
                onOpenConnections={() => setView('connections')}
                onOpenBrowser={() => handleOpenBrowser({ mode: 'google', query: '' })}
                onGeneratedMedia={handleGeneratedMedia}
                welcomeMessage={userFork.enabled ? userFork.welcomeMessage : ''}
                composioUserId={composioUserId}
                composioConnectedApps={composioConnectedApps}
                composioCatalogApps={composioCatalogApps}
                restConnectors={restConnectors}
                prefillComposerText={prefillComposerText}
                onClearPrefillComposer={() => setPrefillComposerText('')}
                backgroundJobs={backgroundJobs}
                onScheduleBackgroundMessage={handleScheduleBackgroundMessage}
                onCancelBackgroundJob={handleCancelBackgroundJob}
              />
            )}

            {view === 'models' && (
              <ModelsView
                models={models}
                loading={modelsLoading}
                error={modelsError}
                lastFetched={modelsFetchedAt}
                activeModelId={activeModelId}
                fallbackModels={settings.fallbackModels}
                onRefresh={() => void loadModels(true)}
                onSelectModel={(id) => {
                  handleSetActiveModel(id);
                  setView('chat');
                }}
                onKeyAdded={async (topModelId) => {
                  await loadModels(true);
                  if (topModelId) {
                    handleSetActiveModel(topModelId);
                  }
                }}
                onUpdateFallbacks={(next) => updateSettings({ fallbackModels: next })}
              />
            )}

            {view === 'connections' && (
              <ConnectionsView
                mcpServers={mcpServers}
                onChangeMcpServers={setMcpServers}
                localTools={localTools}
                onChangeLocalTools={setLocalTools}
                restConnectors={restConnectors}
                onChangeRestConnectors={setRestConnectors}
                composioUserId={composioUserId}
                composioConfigured={Boolean(composioConfigured || serverStatus.composioConfigured)}
                composioConnectedApps={composioConnectedApps}
                onRefreshComposioConnected={loadComposioApps}
                onUseAppInChat={(slug) => {
                  setPrefillComposerText(`@${slug} `);
                  setView('chat');
                }}
                onOpenWebsiteInBrowser={(url) => handleOpenBrowser({ mode: 'reader', url })}
              />
            )}

            {view === 'files' && (
              <FilesView
                vfs={vfs}
                onChangeVfs={setVfs}
                selectedPath={selectedFilePath}
                onSelectPath={setSelectedFilePath}
                onRunCommand={(cmd) => void runTerminal(cmd, true)}
                onTestInBrowser={(path) => handleOpenBrowser({ mode: 'app', path })}
              />
            )}

            {view === 'desktop' && <DesktopView />}

            {view === 'customize' && (
              <CustomizeView
                settings={settings}
                onUpdateSettings={updateSettings}
                personas={personas}
                onChangePersonas={setPersonas}
                activePersonaId={activePersona.id}
                onSelectPersona={handleSelectPersona}
                slashCommands={slashCommands}
                onChangeSlashCommands={setSlashCommands}
                skills={skills}
                onChangeSkills={setSkills}
                selfEdits={selfEdits}
                onClearSelfEdits={() => setSelfEdits([])}
                models={models}
                onExportWorkspace={handleExportWorkspace}
                onImportWorkspace={handleImportWorkspace}
                onResetAll={handleResetAll}
                resetPending={resetPending}
                userFork={userFork}
                onUpdateUserFork={(patch, summary) =>
                  setUserFork((prev) => applyForkUpdate(prev, patch, summary))
                }
                onRestoreForkSnapshot={(snapshot) =>
                  setUserFork((prev) => restoreForkFromSnapshot(prev, snapshot))
                }
                onResetUserFork={() => setUserFork(DEFAULT_USER_FORK)}
                onNotify={(msg) => showToast(msg, 'success')}
              />
            )}
            </div>
          </div>

          {/* Draggable Split Resize Divider */}
          {view !== 'browser' && settings.browserSplitOpen && (
            <div
              role="separator"
              aria-orientation={settings.browserSplitSide === 'bottom' ? 'horizontal' : 'vertical'}
              aria-label="Resize browser space"
              aria-valuenow={clampedSplitPercent}
              aria-valuemin={18}
              aria-valuemax={85}
              onPointerDown={(e) => {
                e.preventDefault();
                try {
                  (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                } catch {
                  // ignore if unsupported
                }
                setIsResizingSplit(true);
              }}
              onDoubleClick={() => updateSettings({ browserSplitPercent: 50 })}
              title="Drag to resize browser (double-click to reset to 50%)"
              className={`shrink-0 touch-none select-none flex items-center justify-center bg-[#F4F4F4] dark:bg-[#0E0E0E] border-black/[0.08] dark:border-white/[0.09] transition-colors ${
                settings.browserSplitSide === 'bottom'
                  ? 'h-4 w-full border-y cursor-row-resize'
                  : 'h-4 w-full border-y md:h-full md:w-3.5 md:border-y-0 md:border-x cursor-row-resize md:cursor-col-resize'
              } ${isResizingSplit ? '!bg-[#EAEAEA] dark:!bg-[#1E1E20]' : 'hover:bg-[#EAEAEA] dark:hover:bg-[#1A1A1C]'}`}
            >
              <span
                aria-hidden="true"
                className={`rounded-full transition-colors ${
                  settings.browserSplitSide === 'bottom'
                    ? 'w-11 h-1'
                    : 'w-11 h-1 md:w-1 md:h-11'
                } ${
                  isResizingSplit
                    ? 'bg-[#0D0D0D] dark:bg-white'
                    : 'bg-black/20 dark:bg-white/25'
                }`}
              />
            </div>
          )}

          {/* Built-in Google Browser & App Tester Pane */}
          <div
            className={`${
              view === 'browser'
                ? 'flex-1 h-full w-full min-w-0 min-h-0 oj-view-enter'
                : settings.browserSplitOpen
                ? settings.browserSplitSide === 'bottom'
                  ? `shrink-0 w-full h-[var(--browser-split)] ${isResizingSplit ? 'min-h-0' : 'min-h-[140px]'} overflow-hidden oj-split-enter`
                  : `shrink-0 w-full h-[var(--browser-split)] md:h-full md:w-[var(--browser-split)] ${isResizingSplit ? 'min-h-0 md:min-w-0' : 'min-h-[140px] md:min-w-[200px]'} overflow-hidden oj-split-enter`
                : 'hidden'
            } ${isResizingSplit ? 'pointer-events-none select-none' : ''}`}
          >
            <BrowserView
              vfs={vfs}
              state={browserState}
              onChangeState={setBrowserState}
              actionLog={browserLog}
              onClearLog={() => setBrowserLog([])}
              onLogAction={logBrowserAction}
              pendingCommand={pendingBridgeCmd}
              onCommandResult={handleBridgeResult}
              splitSide={settings.browserSplitSide}
              splitPercent={clampedSplitPercent}
              isFullView={view === 'browser'}
              onChangeSplit={(patch) => {
                updateSettings({
                  ...(patch.percent !== undefined ? { browserSplitPercent: patch.percent } : {}),
                  ...(patch.side !== undefined ? { browserSplitSide: patch.side } : {}),
                  browserSplitOpen: true,
                });
              }}
              onToggleFullView={() => {
                if (view === 'browser') {
                  setView('chat');
                  updateSettings({ browserSplitOpen: true });
                } else {
                  setView('browser');
                }
              }}
              onCloseSplit={() => updateSettings({ browserSplitOpen: false })}
            />
          </div>
        </main>

        <TerminalDrawer
          open={terminalOpen}
          onClose={() => setTerminalOpen(false)}
          height={settings.terminalHeight}
          onHeightChange={(h) => updateSettings({ terminalHeight: h })}
          cwd={cwd}
          vfs={vfs}
          entries={terminalEntries}
          history={terminalHistory}
          busy={terminalBusy}
          onExecute={(cmd) => void runTerminal(cmd, true)}
          onClear={() => setTerminalEntries([])}
        />

        {/* Compact Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden oj-glass-header border-t border-black/[0.08] dark:border-white/[0.1] px-1 pt-1 pb-safe shrink-0 z-20"
        >
          <div className="grid grid-cols-5 gap-0.5">
            {([
              { id: 'chat' as const, label: 'Chat', Icon: MessageSquare },
              { id: 'models' as const, label: 'Models', Icon: Cpu },
              { id: 'connections' as const, label: 'Apps', Icon: Plug },
              { id: 'files' as const, label: 'Files', Icon: FolderCode },
              { id: 'customize' as const, label: 'Themes', Icon: Palette },
            ]).map(({ id, label, Icon }) => {
              const active = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[var(--accent)] bg-black/[0.04] dark:bg-white/[0.08]'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white'
                  }`}
                >
                  <Icon className={`w-[18px] h-[18px] ${active ? 'scale-105' : ''}`} />
                  <span className="text-[10px] font-medium leading-none">{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
      <ModelPickerSheet
        open={headerModelMenuOpen}
        onClose={() => setHeaderModelMenuOpen(false)}
        models={models}
        activeModelId={activeModelId}
        onSelectModel={handleSetActiveModel}
        onOpenModels={() => setView('models')}
        onRefreshModels={() => void loadModels(true)}
        loading={modelsLoading}
      />
      <AppUpdateBanner />
      <OfflineIndicator />
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className="oj-toast-in oj-glass fixed top-[max(1rem,env(safe-area-inset-top))] left-1/2 z-[70] max-w-[90vw] px-4 py-2 rounded-full border border-black/10 dark:border-white/15 shadow-2xl flex items-center gap-2 text-xs font-medium text-[#0D0D0D] dark:text-white pointer-events-none"
        >
          {toast.tone === 'success' ? (
            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 accent-text shrink-0" />
          )}
          <span className="truncate">{toast.message}</span>
        </div>
      )}
      {activeDownloadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-white dark:bg-[#141416] rounded-2xl shadow-2xl border border-black/10 dark:border-white/10 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-[#0D0D0D] dark:text-white flex items-center justify-center shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#0D0D0D] dark:text-white">Download Ready</h3>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                    {activeDownloadModal.filename}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveDownloadModal(null)}
                aria-label="Close"
                className="text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              <a
                href={activeDownloadModal.url}
                download={activeDownloadModal.filename}
                onClick={() => setActiveDownloadModal(null)}
                className="flex-1 inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] font-medium text-xs hover:opacity-90 transition"
              >
                <Download className="w-3.5 h-3.5 mr-2" />
                Save File
              </a>
              <a
                href={activeDownloadModal.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-black/15 dark:border-white/15 text-[#0D0D0D] dark:text-white font-medium text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition"
              >
                Open in Tab
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
