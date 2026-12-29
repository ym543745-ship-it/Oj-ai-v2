import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  AudioLines,
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Download,
  FilePlus,
  Film,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Link2,
  Mic,
  MicOff,
  MoreHorizontal,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { appendDownloadQueryParam, downloadFileSafely } from '../lib/download';
import {
  AppSettings,
  BackgroundChatJob,
  ChatMessage,
  ComposioToolkit,
  Conversation,
  GeneratedMediaItem,
  OpenRouterModel,
  Persona,
  RestConnector,
  Skill,
  SlashCommand,
  VfsMap,
} from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { MediaStudioModal, MediaStudioMode } from './MediaStudioModal';
import { ModelPickerSheet } from './ModelPickerSheet';
import { getCleanModelName, ProviderLogo, resolveModelProviderKey } from './ProviderLogo';
import { downloadFromUrl } from '../lib/download';

interface ChatViewProps {
  conversation: Conversation;
  persona: Persona;
  personas: Persona[];
  onSelectPersona: (id: string) => void;
  onUpdatePersonaParams: (patch: Partial<Persona>) => void;
  activeModel?: OpenRouterModel;
  activeModelId: string;
  models: OpenRouterModel[];
  modelsLoading?: boolean;
  onRefreshModels?: () => void;
  onSelectModel: (id: string) => void;
  openRouterConfigured: boolean;
  enabledToolCount: number;
  settings: AppSettings;
  slashCommands: SlashCommand[];
  skills: Skill[];
  vfs: VfsMap;
  isStreaming: boolean;
  onSend: (text: string, attachments: { path: string; name: string; content: string }[]) => void;
  onEditMessage?: (messageId: string, newText: string) => void;
  onDeleteMessage?: (messageId: string) => void;
  onSetFeedback?: (messageId: string, feedback?: 'up' | 'down') => void;
  onStop: () => void;
  onRegenerate: () => void;
  onRunTerminalCommand: (cmd: string) => void;
  onSaveSnippet: (code: string, lang: string) => void;
  onOpenModels: () => void;
  onOpenConnections: () => void;
  onOpenBrowser?: () => void;
  onGeneratedMedia?: (media: GeneratedMediaItem) => void;
  keyboardOpen?: boolean;
  welcomeMessage?: string;
  composioUserId?: string;
  composioConnectedApps?: ComposioToolkit[];
  composioCatalogApps?: ComposioToolkit[];
  restConnectors?: RestConnector[];
  prefillComposerText?: string;
  onClearPrefillComposer?: () => void;
  backgroundJobs?: BackgroundChatJob[];
  onScheduleBackgroundMessage?: (opts: {
    prompt: string;
    delayMinutes?: number;
    runAt?: number;
    repeatEveryMinutes?: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCancelBackgroundJob?: (id: string) => void;
}

interface SpeechRecognitionResultLike {
  transcript: string;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<SpeechRecognitionResultLike>>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getDraftKey(convId: string): string {
  return `oj_draft_${convId}`;
}

const STARTERS = [
  { title: 'Plan my day', prompt: 'Help me plan a focused, realistic schedule for today.' },
  { title: 'Explain simply', prompt: 'Break down quantum computing in plain language with bullet points.' },
  { title: 'Write code', prompt: 'Write a clean TypeScript debounce helper with an example.' },
  { title: 'Search the web', prompt: 'Open Google in the built-in browser and search for the best free OpenRouter models right now.' },
];

export const ChatView: React.FC<ChatViewProps> = ({
  conversation,
  persona,
  personas,
  onSelectPersona,
  onUpdatePersonaParams,
  activeModel,
  activeModelId,
  models,
  modelsLoading = false,
  onRefreshModels,
  onSelectModel,
  openRouterConfigured,
  settings,
  slashCommands,
  skills,
  vfs,
  isStreaming,
  onSend,
  onEditMessage,
  onDeleteMessage,
  onSetFeedback,
  onStop,
  onRegenerate,
  onRunTerminalCommand,
  onSaveSnippet,
  onOpenModels,
  onOpenConnections,
  onOpenBrowser,
  onGeneratedMedia,
  keyboardOpen = false,
  welcomeMessage,
  composioUserId = '',
  composioConnectedApps = [],
  composioCatalogApps = [],
  restConnectors = [],
  prefillComposerText = '',
  onClearPrefillComposer,
  backgroundJobs = [],
  onScheduleBackgroundMessage,
  onCancelBackgroundJob,
}) => {
  const [input, setInput] = useState<string>(() => {
    try {
      return sessionStorage.getItem(getDraftKey(conversation.id)) || '';
    } catch {
      return '';
    }
  });
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [activeUserMenuId, setActiveUserMenuId] = useState<string | null>(null);
  const [activeAssistantMenuId, setActiveAssistantMenuId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<{ path: string; name: string; content: string }[]>([]);
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [showFilePicker, setShowFilePicker] = useState(false);
  const [showParams, setShowParams] = useState(false);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [showBgModal, setShowBgModal] = useState(false);
  const [bgPrompt, setBgPrompt] = useState('');
  const [bgTiming, setBgTiming] = useState<'now' | '1m' | '5m' | '15m' | '1h' | 'custom'>('now');
  const [bgCustomAt, setBgCustomAt] = useState('');
  const [bgRepeatMins, setBgRepeatMins] = useState('');
  const [bgSubmitting, setBgSubmitting] = useState(false);
  const [bgFeedback, setBgFeedback] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });
  const [mediaModalMode, setMediaModalMode] = useState<MediaStudioMode | null>(null);
  const [previewImage, setPreviewImage] = useState<GeneratedMediaItem | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [speakingPaused, setSpeakingPaused] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const submitLockRef = useRef<{ ts: number; sig: string }>({ ts: 0, sig: '' });

  // Voice dictation & voice mode state
  const [isDictating, setIsDictating] = useState(false);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceSpeakReply, setVoiceSpeakReply] = useState(true);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);
  const wasVoiceTurnRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const userTouchingRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const prevConvIdRef = useRef(conversation.id);

  const visibleMessages = useMemo(
    () => conversation.messages.filter((m) => m.role !== 'tool' && m.role !== 'system'),
    [conversation.messages]
  );

  const jumpToBottomImmediate = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  };

  // Save draft per conversation and restore when switching chats
  useEffect(() => {
    if (prevConvIdRef.current !== conversation.id) {
      prevConvIdRef.current = conversation.id;
      setEditingMessageId(null);
      setActiveUserMenuId(null);
      setActiveAssistantMenuId(null);
      try {
        const saved = sessionStorage.getItem(getDraftKey(conversation.id)) || '';
        setInput(saved);
        window.requestAnimationFrame(() => resizeTextarea(textareaRef.current));
      } catch {
        setInput('');
      }
      isNearBottomRef.current = true;
      setShowScrollDown(false);
      window.requestAnimationFrame(jumpToBottomImmediate);
    }
  }, [conversation.id]);

  useEffect(() => {
    if (editingMessageId) return;
    try {
      if (input) sessionStorage.setItem(getDraftKey(conversation.id), input);
      else sessionStorage.removeItem(getDraftKey(conversation.id));
    } catch {
      // ignore storage errors
    }
  }, [conversation.id, input, editingMessageId]);

  useEffect(() => {
    if (!prefillComposerText) return;
    setInput((prev) => {
      if (!prev.trim()) return prefillComposerText;
      if (prev.toLowerCase().includes(prefillComposerText.trim().toLowerCase())) return prev;
      return `${prev.trimEnd()} ${prefillComposerText}`;
    });
    onClearPrefillComposer?.();
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        resizeTextarea(textareaRef.current);
      }
    });
  }, [prefillComposerText, onClearPrefillComposer]);

  // Live @app mention autocomplete (Composio connected + catalog + custom REST buttons)
  const [mentionIndex, setMentionIndex] = useState(0);
  const [remoteMentionApps, setRemoteMentionApps] = useState<ComposioToolkit[]>([]);
  const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);

  const mentionMatch = useMemo(() => {
    const m = input.match(/(^|\s)@([a-zA-Z0-9_-]{0,40})$/);
    if (!m) return null;
    return { query: m[2], prefixStart: input.length - m[2].length - 1 };
  }, [input]);

  const mentionQuery =
    mentionMatch && dismissedMentionKey !== `${mentionMatch.prefixStart}:${mentionMatch.query}`
      ? mentionMatch.query
      : null;

  useEffect(() => {
    if (mentionQuery !== null) setMentionIndex(0);
  }, [mentionQuery]);

  useEffect(() => {
    if (mentionQuery === null || !composioUserId) {
      setRemoteMentionApps([]);
      return;
    }
    const q = mentionQuery.trim();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        params.set('userId', composioUserId);
        params.set('limit', '10');
        if (q) params.set('search', q);
        const r = await fetch(`/api/composio/toolkits?${params.toString()}`, { cache: 'no-store' });
        if (!r.ok) return;
        const d = (await r.json()) as { items?: ComposioToolkit[] };
        setRemoteMentionApps(Array.isArray(d.items) ? d.items : []);
      } catch {
        // ignore transient search errors
      }
    }, q ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [mentionQuery, composioUserId]);

  const mentionOptions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const seen = new Set<string>();
    const combined: ComposioToolkit[] = [];
    const restAsApps: ComposioToolkit[] = restConnectors
      .filter((c) => c.enabled && c.exposeAsTool)
      .map((c) => ({
        slug: c.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
        name: c.name,
        description: c.description || 'Custom REST button',
        connected: true,
      }));
    const pool = [
      ...composioConnectedApps,
      ...restAsApps,
      ...remoteMentionApps,
      ...composioCatalogApps,
    ];
    for (const app of pool) {
      const slug = app.slug.toLowerCase();
      if (!slug || seen.has(slug)) continue;
      if (
        q &&
        !slug.includes(q) &&
        !app.name.toLowerCase().includes(q)
      ) {
        continue;
      }
      seen.add(slug);
      combined.push(app);
      if (combined.length >= 10) break;
    }
    return combined;
  }, [mentionQuery, composioConnectedApps, composioCatalogApps, remoteMentionApps, restConnectors]);

  const insertMention = (slug: string) => {
    if (!mentionMatch) return;
    const before = input.slice(0, mentionMatch.prefixStart);
    const next = `${before}@${slug} `;
    setInput(next);
    setDismissedMentionKey(null);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        resizeTextarea(textareaRef.current);
      }
    });
  };

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  // Smart scroll: stay pinned only when user is near the bottom and not dragging
  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 80;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(!nearBottom && visibleMessages.length > 0);
  };

  useEffect(() => {
    if (!isNearBottomRef.current || userTouchingRef.current) return;
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollContainerRef.current;
      if (!el || !isNearBottomRef.current || userTouchingRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
  }, [visibleMessages.length, visibleMessages[visibleMessages.length - 1]?.content, isStreaming]);

  const scrollToBottom = () => {
    const el = scrollContainerRef.current;
    isNearBottomRef.current = true;
    userTouchingRef.current = false;
    setShowScrollDown(false);
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  // Dismiss popovers & contextual menus on outside click / Escape
  useEffect(() => {
    if (
      !showPlusMenu &&
      !showFilePicker &&
      !showParams &&
      !activeUserMenuId &&
      !activeAssistantMenuId
    ) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest('[data-composer-popover="true"]') && !target?.closest('[data-model-picker="true"]')) {
        setShowPlusMenu(false);
        setShowFilePicker(false);
        setShowParams(false);
      }
      if (!target?.closest('[data-msg-menu="true"]')) {
        setActiveUserMenuId(null);
        setActiveAssistantMenuId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPlusMenu(false);
        setShowFilePicker(false);
        setShowParams(false);
        setActiveUserMenuId(null);
        setActiveAssistantMenuId(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [
    showPlusMenu,
    showFilePicker,
    showParams,
    activeUserMenuId,
    activeAssistantMenuId,
  ]);

  // Cleanup speech recognition & synthesis on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Optional spoken readout when a voice-mode reply finishes
  useEffect(() => {
    if (!voiceModeOpen || !voiceSpeakReply || isStreaming || !wasVoiceTurnRef.current) return;
    const last = visibleMessages[visibleMessages.length - 1];
    if (!last || last.role !== 'assistant' || !last.content || last.id === lastSpokenIdRef.current) return;
    lastSpokenIdRef.current = last.id;
    wasVoiceTurnRef.current = false;
    speakText(last.id, last.content);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceModeOpen, voiceSpeakReply, isStreaming, visibleMessages]);

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
    setSpeakingPaused(false);
  };

  const togglePauseSpeech = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (window.speechSynthesis.paused || speakingPaused) {
      window.speechSynthesis.resume();
      setSpeakingPaused(false);
    } else {
      window.speechSynthesis.pause();
      setSpeakingPaused(true);
    }
  };

  const speakText = (msgId: string, rawContent: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoiceHint('Read aloud is not supported in this browser.');
      globalThis.setTimeout(() => setVoiceHint(null), 2600);
      return;
    }
    if (speakingMsgId === msgId) {
      stopSpeech();
      return;
    }
    const clean = rawContent
      .replace(/```[\s\S]*?```/g, 'Code snippet omitted.')
      .replace(/[#*`_>]/g, '')
      .trim();
    const utt = new SpeechSynthesisUtterance(clean.slice(0, 1800));
    utt.onend = () => {
      setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
      setSpeakingPaused(false);
    };
    utt.onerror = () => {
      setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
      setSpeakingPaused(false);
    };
    window.speechSynthesis.cancel();
    setSpeakingPaused(false);
    setSpeakingMsgId(msgId);
    window.speechSynthesis.speak(utt);
  };

  const fileList = useMemo(
    () =>
      Object.entries(vfs)
        .filter(([, node]) => node.type === 'file')
        .map(([path, node]) => ({
          path,
          name: path.split('/').pop() || path,
          content: node.content ?? '',
        }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [vfs]
  );

  const folderList = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [p, node] of Object.entries(vfs)) {
      if (node.type === 'dir' && p !== '/') {
        if (!counts.has(p)) counts.set(p, 0);
      }
      if (node.type === 'file') {
        const parts = p.split('/').filter(Boolean);
        let cur = '';
        for (let i = 0; i < parts.length - 1; i++) {
          cur += '/' + parts[i];
          counts.set(cur, (counts.get(cur) || 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .map(([path, fileCount]) => ({ path, fileCount }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [vfs]);

  const combinedTriggers = useMemo(() => {
    const skillCmds: SlashCommand[] = skills
      .filter((s) => s.enabled && s.trigger)
      .map((s) => ({
        id: s.id,
        trigger: s.trigger,
        label: s.name,
        template: `Follow the "${s.name}" skill instructions:\n${s.instructions}\n\nUser request:\n{{input}}`,
      }));
    return [...slashCommands, ...skillCmds];
  }, [slashCommands, skills]);

  const slashMatches = useMemo(() => {
    if (!input.startsWith('/')) return [];
    const token = input.split(/\s+/)[0].toLowerCase();
    if (input.includes(' ')) return [];
    return combinedTriggers.filter((c) => c.trigger.toLowerCase().startsWith(token));
  }, [input, combinedTriggers]);

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, el.scrollHeight)}px`;
  };

  const handleApplySlash = (cmd: SlashCommand) => {
    setInput(cmd.trigger + ' ');
    textareaRef.current?.focus();
  };

  const isCodeOrTextFile = (file: File) => {
    if (file.type.startsWith('text/')) return true;
    const name = file.name.toLowerCase();
    if (['makefile', 'dockerfile', 'license', 'readme', '.gitignore', '.env.example'].includes(name)) {
      return true;
    }
    return /\.(md|txt|json|csv|js|ts|tsx|jsx|mjs|cjs|css|scss|html|htm|svg|xml|py|cpp|cc|cxx|c|h|hpp|rs|go|java|kt|swift|rb|php|pl|sh|bash|zsh|sql|toml|yml|yaml|cmake|ini|cfg|conf)$/i.test(
      name
    );
  };

  const handleDeviceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const loaded: { path: string; name: string; content: string }[] = [];
    for (const file of files.slice(0, 8)) {
      if (file.size > 512 * 1024) {
        setVoiceHint(`"${file.name}" is larger than 512 KB.`);
        globalThis.setTimeout(() => setVoiceHint(null), 2600);
        continue;
      }
      if (isCodeOrTextFile(file)) {
        const text = await file.text();
        loaded.push({ path: `upload://${file.name}`, name: file.name, content: text });
      } else {
        setVoiceHint('Use "Add photo" for images, or choose a text/code file.');
        globalThis.setTimeout(() => setVoiceHint(null), 3000);
      }
    }
    if (loaded.length) {
      setAttachments((prev) => [...prev, ...loaded]);
      textareaRef.current?.focus();
    }
  };

  const handleFolderUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const SKIP_DIR_RE = /(^|\/)(node_modules|\.git|dist|build|\.next|__pycache__|\.venv|venv|\.cache|target)(\/|$)/i;
    const MAX_FILES = 40;
    const MAX_FILE_BYTES = 150 * 1024;
    const loaded: { path: string; name: string; content: string }[] = [];
    let skipped = 0;
    let folderName = '';

    for (const file of files) {
      const rel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, '/');
      if (!folderName && rel.includes('/')) {
        folderName = rel.split('/')[0];
      }
      if (SKIP_DIR_RE.test(rel) || file.name === '.DS_Store') {
        skipped += 1;
        continue;
      }
      if (loaded.length >= MAX_FILES) {
        skipped += 1;
        continue;
      }
      if (file.size > MAX_FILE_BYTES || !isCodeOrTextFile(file)) {
        skipped += 1;
        continue;
      }
      try {
        const text = await file.text();
        loaded.push({
          path: `upload://${rel}`,
          name: rel,
          content: text,
        });
      } catch {
        skipped += 1;
      }
    }

    if (loaded.length) {
      setAttachments((prev) => {
        const existingPaths = new Set(prev.map((a) => a.path));
        return [...prev, ...loaded.filter((item) => !existingPaths.has(item.path))];
      });
      const label = folderName ? `folder "${folderName}"` : 'folder';
      setVoiceHint(
        `Attached ${loaded.length} file${loaded.length === 1 ? '' : 's'} from ${label}${
          skipped ? ` (${skipped} skipped)` : ''
        }.`
      );
      globalThis.setTimeout(() => setVoiceHint(null), 3200);
      textareaRef.current?.focus();
    } else {
      setVoiceHint('No supported text or code files found in that folder.');
      globalThis.setTimeout(() => setVoiceHint(null), 3000);
    }
  };

  const toggleWorkspaceFolder = (folderPath: string) => {
    const prefix = folderPath === '/' ? '/' : `${folderPath}/`;
    const folderFiles = fileList.filter((f) => f.path.startsWith(prefix));
    if (!folderFiles.length) return;
    const allSelected = folderFiles.every((f) => attachments.some((a) => a.path === f.path));
    if (allSelected) {
      const removeSet = new Set(folderFiles.map((f) => f.path));
      setAttachments((prev) => prev.filter((a) => !removeSet.has(a.path)));
    } else {
      setAttachments((prev) => {
        const existing = new Set(prev.map((a) => a.path));
        return [...prev, ...folderFiles.filter((f) => !existing.has(f.path))];
      });
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const loaded: { path: string; name: string; content: string }[] = [];

    for (const file of files.slice(0, 3)) {
      if (!file.type.startsWith('image/')) continue;
      if (file.size > 10 * 1024 * 1024) {
        setVoiceHint(`"${file.name}" is larger than 10 MB.`);
        globalThis.setTimeout(() => setVoiceHint(null), 2800);
        continue;
      }
      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onerror = () => resolve(null);
        reader.onload = () => {
          const src = String(reader.result || '');
          const img = new Image();
          img.onerror = () => resolve(src || null);
          img.onload = () => {
            const maxDim = 1280;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(src);
              return;
            }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          };
          img.src = src;
        };
        reader.readAsDataURL(file);
      });
      if (dataUrl) {
        loaded.push({
          path: `photo://${Date.now()}-${file.name}`,
          name: file.name || 'photo.jpg',
          content: dataUrl,
        });
      }
    }

    if (loaded.length) {
      setAttachments((prev) => [...prev, ...loaded]);
      if (!activeModel?.supportsVision) {
        setVoiceHint('Current model is text-only. Switch to a vision free model to analyze photos.');
        globalThis.setTimeout(() => setVoiceHint(null), 4000);
      }
      textareaRef.current?.focus();
    }
  };

  const dismissKeyboard = () => {
    textareaRef.current?.blur();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  const handleSubmit = (e?: React.FormEvent, overrideText?: string) => {
    e?.preventDefault();
    if (isStreaming) return;
    let finalPrompt = (overrideText !== undefined ? overrideText : input).trim();
    if (!finalPrompt && !attachments.length) return;

    // Synchronous duplicate-submit guard (prevents double-tap / IME / form double dispatch)
    const now = Date.now();
    const sig = `${conversation.id}::${finalPrompt}::${attachments.map((a) => a.path).join(',')}`;
    if (now - submitLockRef.current.ts < 800 && submitLockRef.current.sig === sig) {
      return;
    }
    submitLockRef.current = { ts: now, sig };

    dismissKeyboard();

    if (editingMessageId && onEditMessage) {
      onEditMessage(editingMessageId, finalPrompt);
      setEditingMessageId(null);
      setInput('');
      setAttachments([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      isNearBottomRef.current = true;
      return;
    }

    if (finalPrompt.startsWith('/')) {
      const firstSpace = finalPrompt.indexOf(' ');
      const trigger = firstSpace === -1 ? finalPrompt : finalPrompt.slice(0, firstSpace);
      const rest = firstSpace === -1 ? '' : finalPrompt.slice(firstSpace + 1);
      const matched = combinedTriggers.find((c) => c.trigger.toLowerCase() === trigger.toLowerCase());
      if (matched) {
        finalPrompt = matched.template
          .replace(/\{\{input\}\}/g, rest)
          .replace(/\{\{date\}\}/g, new Date().toISOString().slice(0, 10))
          .replace(/\{\{file\}\}/g, attachments.map((a) => a.path).join(', ') || '(none)');
      }
    }

    const attachmentsSnapshot = attachments;
    isNearBottomRef.current = true;
    setShowScrollDown(false);
    setInput('');
    setAttachments([]);
    try {
      sessionStorage.removeItem(getDraftKey(conversation.id));
    } catch {
      // ignore
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    onSend(finalPrompt, attachmentsSnapshot);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (mentionOptions.length > 0 && mentionMatch) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionOptions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + mentionOptions.length) % mentionOptions.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        if (e.repeat) return;
        const picked = mentionOptions[mentionIndex] || mentionOptions[0];
        if (picked) insertMention(picked.slug);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedMentionKey(`${mentionMatch.prefixStart}:${mentionMatch.query}`);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.repeat) return;
      handleSubmit();
    }
  };

  const toggleAttachment = (file: { path: string; name: string; content: string }) => {
    setAttachments((prev) =>
      prev.some((a) => a.path === file.path)
        ? prev.filter((a) => a.path !== file.path)
        : [...prev, file]
    );
  };

  const handleCopyMessage = (msg: ChatMessage, stripMarkdown = false) => {
    const payload = stripMarkdown
      ? msg.content.replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*\n?/g, '')).replace(/[#*`_>]/g, '').trim()
      : msg.content;
    navigator.clipboard?.writeText(payload).catch(() => {});
    setCopiedId(msg.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1500);
  };

  const startEditingMessage = (msg: ChatMessage) => {
    setEditingMessageId(msg.id);
    setActiveUserMenuId(null);
    setInput(msg.content);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        resizeTextarea(textareaRef.current);
      }
    });
  };

  const startDictation = (mode: 'input' | 'voice') => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceHint('Voice input is not supported in this browser.');
      window.setTimeout(() => setVoiceHint(null), 2600);
      return;
    }

    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }

    const rec = new Ctor();
    rec.lang = 'en-US';
    rec.continuous = mode === 'voice';
    rec.interimResults = true;
    recognitionRef.current = rec;

    if (mode === 'input') {
      setIsDictating(true);
    } else {
      setVoiceListening(true);
      setVoiceTranscript('');
      setVoiceHint(null);
    }

    rec.onresult = (event) => {
      const parts: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const segment = (event.results[i][0]?.transcript || '').trim();
        if (!segment) continue;
        const prev = parts[parts.length - 1] || '';
        if (prev && segment.toLowerCase() === prev.toLowerCase()) continue;
        if (prev && segment.toLowerCase().startsWith(prev.toLowerCase())) {
          parts[parts.length - 1] = segment;
        } else {
          parts.push(segment);
        }
      }
      const trimmed = parts.join(' ').trim();
      if (mode === 'input') {
        setInput(trimmed);
        window.requestAnimationFrame(() => resizeTextarea(textareaRef.current));
      } else {
        setVoiceTranscript(trimmed);
      }
    };

    rec.onerror = () => {
      setIsDictating(false);
      setVoiceListening(false);
      if (mode === 'voice') setVoiceHint('Microphone permission denied or unavailable.');
    };

    rec.onend = () => {
      setIsDictating(false);
      setVoiceListening(false);
    };

    try {
      rec.start();
    } catch {
      setIsDictating(false);
      setVoiceListening(false);
    }
  };

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setIsDictating(false);
    setVoiceListening(false);
  };

  const closeVoiceMode = () => {
    stopDictation();
    stopSpeech();
    setVoiceModeOpen(false);
    setVoiceTranscript('');
    setVoiceHint(null);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const selection = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
    if (selection) return;
    const target = e.target as Element | null;
    if (target?.closest('button, a, input, textarea, select, pre, code, [data-msg-menu="true"]')) {
      return;
    }
    textareaRef.current?.blur();
  };

  const hasContent = Boolean(input.trim() || attachments.length > 0);
  const lastAssistant = [...visibleMessages].reverse().find((m) => m.role === 'assistant');

  return (
    <div className="relative flex flex-col h-full min-h-0 bg-transparent text-[#0D0D0D] dark:text-[#ECECEC]">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept=".txt,.md,.json,.csv,.js,.ts,.tsx,.jsx,.mjs,.cjs,.css,.scss,.html,.htm,.svg,.xml,.py,.cpp,.cc,.cxx,.c,.h,.hpp,.rs,.go,.java,.kt,.swift,.rb,.php,.pl,.sh,.bash,.zsh,.sql,.toml,.yml,.yaml,text/*"
        className="hidden"
        onChange={(e) => void handleDeviceUpload(e)}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={(e) => void handleFolderUpload(e)}
      />
      <input
        ref={photoInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleImageUpload(e)}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleImageUpload(e)}
      />

      {/* Unconfigured server key notice */}
      {!openRouterConfigured && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 text-center shrink-0">
          Add <code className="font-mono font-medium">OPENROUTER_API_KEY</code> (or{' '}
          <code className="font-mono font-medium">CUSTOM_LLM_BASE_URL</code> +{' '}
          <code className="font-mono font-medium">CUSTOM_LLM_API_KEY</code>) in Secrets to enable live replies.
        </div>
      )}

      {/* Subtle transient notice */}
      {voiceHint && !voiceModeOpen && (
        <div className="px-4 py-1.5 text-center text-xs text-neutral-600 dark:text-neutral-300 bg-[#F4F4F4] dark:bg-[#1C1C1E] shrink-0 oj-pop-enter">
          {voiceHint}
        </div>
      )}

      {/* Messages canvas */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        onTouchStart={() => {
          userTouchingRef.current = true;
        }}
        onTouchEnd={() => {
          userTouchingRef.current = false;
          handleScroll();
        }}
        onTouchCancel={() => {
          userTouchingRef.current = false;
        }}
        onClick={handleCanvasClick}
        className="flex-1 min-h-0 oj-chat-scroll px-4 sm:px-6"
      >
        <div className="max-w-[740px] mx-auto w-full min-w-0 min-h-full flex flex-col">
          {visibleMessages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-8 oj-view-enter">
              <h1 className="text-[26px] sm:text-[30px] font-semibold tracking-tight text-[#0D0D0D] dark:text-white text-center px-2">
                {welcomeMessage?.trim() || 'What can I help with?'}
              </h1>

              <div className="mt-7 w-full max-w-md grid grid-cols-2 gap-2.5">
                {STARTERS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => {
                      setInput(item.prompt);
                      window.requestAnimationFrame(() => {
                        textareaRef.current?.focus();
                        resizeTextarea(textareaRef.current);
                      });
                    }}
                    className="text-left px-3.5 py-3 rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#141414] hover:bg-[#F7F7F8] dark:hover:bg-[#1C1C1E] transition-colors"
                  >
                    <div className="text-[13.5px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] leading-snug">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-[12px] text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-snug">
                      {item.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-4 sm:py-6 space-y-5">
              {visibleMessages.map((msg: ChatMessage, idx: number) => {
                const isUser = msg.role === 'user';
                const isLastAssistant = !isUser && idx === visibleMessages.length - 1;

                if (isUser) {
                  const menuOpen = activeUserMenuId === msg.id;
                  return (
                    <article
                      key={msg.id}
                      data-msg-menu="true"
                      className="oj-msg-enter group flex flex-col items-end w-full relative"
                    >
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 max-w-[82%]">
                          {msg.attachments.map((att) =>
                            att.content.startsWith('data:image/') ? (
                              <img
                                key={att.path}
                                src={att.content}
                                alt={att.name}
                                className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl object-cover border border-black/10 dark:border-white/10"
                              />
                            ) : (
                              <span
                                key={att.path}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#F4F4F4] dark:bg-[#242424] text-[11px] font-mono text-neutral-600 dark:text-neutral-300"
                              >
                                <Paperclip className="w-3 h-3" />
                                {att.name}
                              </span>
                            )
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        data-no-press="true"
                        onClick={() => setActiveUserMenuId((prev) => (prev === msg.id ? null : msg.id))}
                        className="text-left max-w-[82%] sm:max-w-[72%] rounded-[22px] bg-[#F4F4F4] dark:bg-[#2F2F2F] px-4 py-2.5 text-[15.5px] leading-[1.48] text-[#0D0D0D] dark:text-[#ECECEC] whitespace-pre-wrap break-words [overflow-wrap:anywhere] select-text"
                      >
                        {msg.content}
                      </button>

                      {/* User message contextual actions */}
                      {menuOpen && (
                        <div className="oj-pop-enter origin-top-right mt-1.5 inline-flex items-center gap-0.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-lg p-1 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              handleCopyMessage(msg);
                              setActiveUserMenuId(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] text-[#0D0D0D] dark:text-[#ECECEC]"
                          >
                            {copiedId === msg.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            Copy
                          </button>
                          {onEditMessage && !isStreaming && (
                            <button
                              type="button"
                              onClick={() => startEditingMessage(msg)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] text-[#0D0D0D] dark:text-[#ECECEC]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                          )}
                          {onDeleteMessage && !isStreaming && (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteMessage(msg.id);
                                setActiveUserMenuId(null);
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                }

                const moreOpen = activeAssistantMenuId === msg.id;
                const isSpeaking = speakingMsgId === msg.id;

                return (
                  <article
                    key={msg.id}
                    className="oj-msg-enter flex flex-col items-start w-full min-w-0"
                  >
                    {/* Automatic model failover notice */}
                    {msg.switchedFrom && (
                      <div className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
                        Switched from <span className="font-mono">{msg.switchedFrom}</span> to{' '}
                        <span className="font-mono">{msg.modelId}</span>
                      </div>
                    )}

                    {/* Reasoning trace */}
                    {settings.showReasoning && msg.reasoning && (
                      <div className="mb-2 w-full">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedReasoning((p) => ({ ...p, [msg.id]: !p[msg.id] }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                        >
                          {expandedReasoning[msg.id] ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          Thought process
                        </button>
                        {expandedReasoning[msg.id] && (
                          <pre className="mt-1.5 p-3 rounded-xl bg-[#F4F4F4] dark:bg-[#171717] text-xs font-mono text-neutral-600 dark:text-neutral-400 whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                            {msg.reasoning}
                          </pre>
                        )}
                      </div>
                    )}

                    {/* Tool traces */}
                    {settings.showToolTraces && msg.toolCalls && msg.toolCalls.length > 0 && (
                      <div className="mb-2.5 w-full space-y-1.5">
                        {msg.toolCalls.map((tc) => {
                          const open = Boolean(expandedTools[tc.id]);
                          return (
                            <div
                              key={tc.id}
                              className="rounded-xl bg-[#F4F4F4] dark:bg-[#171717] text-xs overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTools((p) => ({ ...p, [tc.id]: !p[tc.id] }))
                                }
                                className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <Wrench className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                                  <span className="font-mono font-medium truncate">{tc.name}</span>
                                </div>
                                <div className="flex items-center gap-1.5 text-neutral-500 shrink-0 tabular-nums">
                                  <span>
                                    {tc.status === 'running'
                                      ? 'Running'
                                      : tc.status === 'error'
                                      ? 'Error'
                                      : tc.durationMs !== undefined
                                      ? `${tc.durationMs}ms`
                                      : 'Done'}
                                  </span>
                                  {open ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </div>
                              </button>
                              {open && (
                                <div className="px-3 pb-2.5 pt-1 border-t border-black/[0.06] dark:border-white/[0.08] space-y-1.5">
                                  <pre className="font-mono text-[11px] whitespace-pre-wrap break-all text-neutral-600 dark:text-neutral-300">
                                    {tc.arguments}
                                  </pre>
                                  {tc.result !== undefined && (
                                    <pre className="font-mono text-[11px] whitespace-pre-wrap break-words max-h-40 overflow-y-auto text-neutral-600 dark:text-neutral-400">
                                      {tc.result}
                                    </pre>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Assistant response directly on canvas (no bubble) */}
                    <div className="w-full min-w-0">
                      {msg.error ? (
                        <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-sm text-rose-800 dark:text-rose-200 whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      ) : !msg.content && isStreaming ? (
                        <div className="flex items-center gap-1.5 py-2" aria-label="Generating response">
                          <span className="w-2 h-2 rounded-full bg-[#0D0D0D] dark:bg-white oj-thinking-dot" />
                          <span
                            className="w-2 h-2 rounded-full bg-[#0D0D0D] dark:bg-white oj-thinking-dot"
                            style={{ animationDelay: '160ms' }}
                          />
                          <span
                            className="w-2 h-2 rounded-full bg-[#0D0D0D] dark:bg-white oj-thinking-dot"
                            style={{ animationDelay: '320ms' }}
                          />
                        </div>
                      ) : (
                        <MarkdownRenderer
                          content={msg.content}
                          onRunCommand={onRunTerminalCommand}
                          onSaveSnippet={onSaveSnippet}
                        />
                      )}

                      {msg.generatedMedia && msg.generatedMedia.length > 0 && (
                        <div className="mt-3 space-y-3">
                          {msg.generatedMedia.map((media) => (
                            <figure
                              key={media.id}
                              className="max-w-lg rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 bg-[#F7F7F8] dark:bg-[#141414]"
                            >
                              {media.kind === 'video' ? (
                                <video
                                  src={media.url}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  className="w-full max-h-[420px] bg-black block"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setPreviewImage(media)}
                                  aria-label="Open photo preview"
                                  className="block w-full text-left"
                                >
                                  <img
                                    src={media.url}
                                    alt={media.prompt}
                                    className="w-full max-h-[460px] object-cover block"
                                  />
                                </button>
                              )}
                              <figcaption className="px-3 py-2 flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-300 border-t border-black/[0.06] dark:border-white/[0.08]">
                                <span className="truncate">{media.prompt}</span>
                                {(() => {
                                  const ext =
                                    media.kind === 'video'
                                      ? 'mp4'
                                      : media.mimeType.includes('jpeg')
                                        ? 'jpg'
                                        : 'png';
                                  const filename = `oj-ai-${media.kind}-${media.id.slice(0, 8)}.${ext}`;
                                  const dlHref = appendDownloadQueryParam(media.url, filename);
                                  return (
                                    <a
                                      href={dlHref}
                                      download={filename}
                                      onClick={(e) => {
                                        e.preventDefault();
                                        void downloadFileSafely({ url: dlHref, filename });
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-[#0D0D0D] dark:text-white font-medium shrink-0 hover:opacity-80 transition-opacity"
                                    >
                                      <Download className="w-3 h-3" />
                                      Save
                                    </a>
                                  );
                                })()}
                              </figcaption>
                            </figure>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Full ChatGPT iOS assistant action row */}
                    {msg.content && !msg.error && !(isLastAssistant && isStreaming) && (
                      <div
                        data-msg-menu="true"
                        className="relative mt-1.5 flex items-center gap-0.5 text-neutral-400 dark:text-neutral-500"
                      >
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg)}
                          title="Copy"
                          aria-label="Copy response"
                          className="p-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => speakText(msg.id, msg.content)}
                          title={isSpeaking ? 'Stop reading' : 'Read aloud'}
                          aria-label={isSpeaking ? 'Stop reading aloud' : 'Read aloud'}
                          className={`p-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors ${
                            isSpeaking
                              ? 'text-[#0D0D0D] dark:text-white bg-[#F4F4F4] dark:bg-[#1C1C1E]'
                              : 'hover:text-[#0D0D0D] dark:hover:text-white'
                          }`}
                        >
                          {isSpeaking ? (
                            <Square className="w-3.5 h-3.5 fill-current" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>

                        {onSetFeedback && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onSetFeedback(msg.id, msg.feedback === 'up' ? undefined : 'up')
                              }
                              title="Good response"
                              aria-label="Thumbs up"
                              className={`p-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors ${
                                msg.feedback === 'up'
                                  ? 'text-[#0D0D0D] dark:text-white'
                                  : 'hover:text-[#0D0D0D] dark:hover:text-white'
                              }`}
                            >
                              <ThumbsUp className={`w-4 h-4 ${msg.feedback === 'up' ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onSetFeedback(msg.id, msg.feedback === 'down' ? undefined : 'down')
                              }
                              title="Needs improvement"
                              aria-label="Thumbs down"
                              className={`p-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors ${
                                msg.feedback === 'down'
                                  ? 'text-[#0D0D0D] dark:text-white'
                                  : 'hover:text-[#0D0D0D] dark:hover:text-white'
                              }`}
                            >
                              <ThumbsDown className={`w-4 h-4 ${msg.feedback === 'down' ? 'fill-current' : ''}`} />
                            </button>
                          </>
                        )}

                        {isLastAssistant && (
                          <button
                            type="button"
                            onClick={onRegenerate}
                            title="Regenerate"
                            aria-label="Regenerate response"
                            className="p-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setActiveAssistantMenuId((prev) => (prev === msg.id ? null : msg.id))
                          }
                          title="More actions"
                          aria-label="More actions"
                          className="p-1.5 rounded-lg hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>

                        {moreOpen && (
                          <div className="oj-pop-enter origin-top-left absolute left-0 top-full mt-1 z-30 w-48 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl p-1 text-xs text-[#0D0D0D] dark:text-[#ECECEC] space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                handleCopyMessage(msg, true);
                                setActiveAssistantMenuId(null);
                              }}
                              className="w-full px-3 py-2 rounded-xl flex items-center gap-2 hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
                            >
                              <Copy className="w-3.5 h-3.5 text-neutral-500" />
                              Copy plain text
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSaveSnippet(msg.content, 'md');
                                setActiveAssistantMenuId(null);
                              }}
                              className="w-full px-3 py-2 rounded-xl flex items-center gap-2 hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
                            >
                              <FilePlus className="w-3.5 h-3.5 text-neutral-500" />
                              Save as note
                            </button>
                            {msg.modelId && (
                              <div className="px-3 py-1.5 border-t border-black/[0.06] dark:border-white/[0.08] text-[10px] font-mono text-neutral-500 truncate">
                                {msg.modelId}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Mini Read-Aloud playback bar */}
                    {isSpeaking && (
                      <div className="oj-pop-enter mt-2 inline-flex items-center gap-2.5 rounded-full border border-black/10 dark:border-white/10 bg-[#F4F4F4] dark:bg-[#1C1C1E] pl-3 pr-1.5 py-1 text-xs text-[#0D0D0D] dark:text-[#ECECEC]">
                        <span className="inline-flex items-end gap-[2px] h-3.5" aria-hidden="true">
                          {[0.5, 1, 0.7].map((h, i) => (
                            <span
                              key={i}
                              className={`w-[2.5px] h-3 rounded-full bg-[#0D0D0D] dark:bg-white ${
                                speakingPaused ? 'opacity-40' : 'oj-voice-bar'
                              }`}
                              style={{
                                transform: speakingPaused ? `scaleY(${h * 0.5})` : undefined,
                                animationDelay: `${i * 110}ms`,
                              }}
                            />
                          ))}
                        </span>
                        <span className="font-medium pr-1">
                          {speakingPaused ? 'Paused' : 'Reading aloud…'}
                        </span>
                        <button
                          type="button"
                          onClick={togglePauseSpeech}
                          aria-label={speakingPaused ? 'Resume reading' : 'Pause reading'}
                          className="w-7 h-7 rounded-full bg-white dark:bg-[#2C2C2E] inline-flex items-center justify-center hover:opacity-80 transition-opacity"
                        >
                          {speakingPaused ? (
                            <Play className="w-3 h-3 fill-current ml-[1px]" />
                          ) : (
                            <Pause className="w-3 h-3 fill-current" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={stopSpeech}
                          aria-label="Stop reading"
                          className="w-7 h-7 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center hover:opacity-80 transition-opacity"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
              <div ref={scrollEndRef} className="h-2" />
            </div>
          )}
        </div>
      </div>

      {/* Authentic iOS ChatGPT Bottom Input Bar */}
      <div
        className={`relative bg-transparent px-3 sm:px-6 pt-2 shrink-0 ${
          keyboardOpen ? 'pb-2' : 'pb-2 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]'
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-6 h-6"
          style={{ background: 'linear-gradient(to top, var(--oj-bg), transparent)' }}
        />
        <div className="max-w-[740px] mx-auto relative">
          {/* Centered floating scroll-to-bottom arrow (never overlaps user bubbles) */}
          {showScrollDown && !showPlusMenu && !showFilePicker && !showParams && slashMatches.length === 0 && (
            <button
              type="button"
              onClick={scrollToBottom}
              aria-label="Scroll to bottom"
              className="oj-pop-enter absolute left-1/2 -translate-x-1/2 bottom-full mb-3 z-20 w-9 h-9 rounded-full border border-black/10 dark:border-white/15 bg-white dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white shadow-md inline-flex items-center justify-center"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
          )}
          {/* Slash autocomplete popover */}
          {slashMatches.length > 0 && (
            <div className="oj-pop-enter origin-bottom-left absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl overflow-hidden z-30">
              {slashMatches.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleApplySlash(sc)}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] flex items-center justify-between gap-3 text-xs transition-colors"
                >
                  <span className="font-mono font-medium text-[#0D0D0D] dark:text-white">{sc.trigger}</span>
                  <span className="text-neutral-500 truncate">{sc.label}</span>
                </button>
              ))}
            </div>
          )}

          {/* + Action menu sheet */}
          {showPlusMenu && (
            <div
              data-composer-popover="true"
              className="oj-pop-enter origin-bottom-left absolute bottom-full left-0 mb-2.5 w-64 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl p-1.5 z-30 space-y-0.5"
            >
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  cameraInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <Camera className="w-4 h-4 text-neutral-500" />
                Take a photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  photoInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <ImageIcon className="w-4 h-4 text-neutral-500" />
                Add photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  uploadInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <Upload className="w-4 h-4 text-neutral-500" />
                Upload file
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  folderInputRef.current?.click();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <FolderOpen className="w-4 h-4 text-neutral-500" />
                Select folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  setShowFilePicker(true);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <Paperclip className="w-4 h-4 text-neutral-500" />
                Workspace files
              </button>
              <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  setMediaModalMode('image');
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <Sparkles className="w-4 h-4 text-neutral-500" />
                Create photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  setMediaModalMode('video');
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <Film className="w-4 h-4 text-neutral-500" />
                Create video
              </button>
              <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
              {onOpenBrowser && (
                <button
                  type="button"
                  onClick={() => {
                    setShowPlusMenu(false);
                    onOpenBrowser();
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
                >
                  <Globe className="w-4 h-4 text-neutral-500" />
                  Search the web
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  onOpenConnections();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  <Link2 className="w-4 h-4 text-neutral-500 shrink-0" />
                  <span className="truncate">Connected apps (@)</span>
                </span>
                {composioConnectedApps.length > 0 && (
                  <span className="text-[11px] font-medium text-neutral-500 tabular-nums">
                    {composioConnectedApps.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  setShowModelPicker(true);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  <Cpu className="w-4 h-4 text-neutral-500 shrink-0" />
                  <span className="truncate">Model</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500 min-w-0 max-w-[128px]">
                  <ProviderLogo provider={resolveModelProviderKey(activeModel, activeModelId)} size="xs" />
                  <span className="truncate">{getCleanModelName(activeModel, activeModelId)}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  setShowParams(true);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <SlidersHorizontal className="w-4 h-4 text-neutral-500" />
                Run parameters
              </button>
              {onScheduleBackgroundMessage && (
                <button
                  type="button"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setBgPrompt((prev) => prev || input.trim());
                    setBgFeedback(null);
                    setShowBgModal(true);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
                >
                  <span className="inline-flex items-center gap-3 min-w-0">
                    <Clock className="w-4 h-4 text-neutral-500 shrink-0" />
                    <span className="truncate">Send when away / Schedule</span>
                  </span>
                  {backgroundJobs.length > 0 && (
                    <span className="text-[11px] font-medium text-neutral-500 tabular-nums">
                      {backgroundJobs.length}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowPlusMenu(false);
                  onRunTerminalCommand('help');
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] transition-colors"
              >
                <Terminal className="w-4 h-4 text-neutral-500" />
                Terminal
              </button>
            </div>
          )}

          {/* File picker popover */}
          {showFilePicker && (
            <div
              data-composer-popover="true"
              className="oj-pop-enter origin-bottom-left absolute bottom-full left-0 mb-2.5 w-72 max-w-[calc(100vw-2rem)] max-h-64 overflow-y-auto rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl z-30"
            >
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] text-xs font-semibold">
                <span>Workspace files & folders</span>
                <button type="button" onClick={() => setShowFilePicker(false)} aria-label="Close">
                  <X className="w-4 h-4 text-neutral-400" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowFilePicker(false);
                  folderInputRef.current?.click();
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs flex items-center gap-2 border-b border-black/[0.06] dark:border-white/[0.08] text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E] font-medium transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                <span>Select folder from device…</span>
              </button>
              {folderList.length > 0 && (
                <div className="border-b border-black/[0.06] dark:border-white/[0.08]">
                  <div className="px-3.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                    Folders
                  </div>
                  {folderList.map((folder) => {
                    const prefix = folder.path === '/' ? '/' : `${folder.path}/`;
                    const folderFiles = fileList.filter((f) => f.path.startsWith(prefix));
                    const allSelected =
                      folderFiles.length > 0 &&
                      folderFiles.every((f) => attachments.some((a) => a.path === f.path));
                    return (
                      <button
                        key={folder.path}
                        type="button"
                        onClick={() => toggleWorkspaceFolder(folder.path)}
                        className={`w-full px-3.5 py-2 text-left text-xs font-mono flex items-center justify-between gap-2 transition-colors ${
                          allSelected
                            ? 'bg-[#F4F4F4] dark:bg-[#2C2C2E] font-medium'
                            : 'hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <Folder className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                          <span className="truncate">{folder.path}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400 shrink-0 tabular-nums">
                          <span>{folder.fileCount}</span>
                          {allSelected && <Check className="w-3.5 h-3.5 text-[#0D0D0D] dark:text-white" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="px-3.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                Files
              </div>
              {fileList.map((f) => {
                const selected = attachments.some((a) => a.path === f.path);
                return (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => toggleAttachment(f)}
                    className={`w-full px-3.5 py-2.5 text-left text-xs font-mono flex items-center justify-between gap-2 transition-colors ${
                      selected
                        ? 'bg-[#F4F4F4] dark:bg-[#2C2C2E] font-medium'
                        : 'hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                    }`}
                  >
                    <span className="truncate">{f.path}</span>
                    {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {/* Run parameters popover */}
          {showParams && (
            <div
              data-composer-popover="true"
              className="oj-pop-enter origin-bottom-left absolute bottom-full left-0 mb-2.5 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl p-4 space-y-3 z-30"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Run parameters</span>
                <button type="button" onClick={() => setShowParams(false)} aria-label="Close">
                  <X className="w-4 h-4 text-neutral-400" />
                </button>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-neutral-500">Persona</span>
                <select
                  value={persona.id}
                  onChange={(e) => onSelectPersona(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-black/10 dark:border-white/10 bg-[#F4F4F4] dark:bg-[#2C2C2E] text-xs"
                >
                  {personas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-neutral-500">
                  <span>Temperature</span>
                  <span className="font-mono tabular-nums">{persona.temperature.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={persona.temperature}
                  onChange={(e) => onUpdatePersonaParams({ temperature: Number(e.target.value) })}
                  className="w-full accent-[#0D0D0D] dark:accent-white"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-neutral-500">
                  <span>Max tokens</span>
                  <span className="font-mono tabular-nums">{persona.maxTokens}</span>
                </div>
                <input
                  type="range"
                  min={256}
                  max={16384}
                  step={256}
                  value={persona.maxTokens}
                  onChange={(e) => onUpdatePersonaParams({ maxTokens: Number(e.target.value) })}
                  className="w-full accent-[#0D0D0D] dark:accent-white"
                />
              </label>

              <label className="flex items-center justify-between text-xs pt-1">
                <span>Enable tool calling</span>
                <input
                  type="checkbox"
                  checked={persona.enableTools}
                  onChange={(e) => onUpdatePersonaParams({ enableTools: e.target.checked })}
                />
              </label>
            </div>
          )}

          {/* In-chat model picker sheet with company logos */}
          <ModelPickerSheet
            open={showModelPicker}
            onClose={() => setShowModelPicker(false)}
            models={models}
            activeModelId={activeModelId}
            onSelectModel={onSelectModel}
            onOpenModels={onOpenModels}
            onRefreshModels={onRefreshModels}
            loading={modelsLoading}
          />

          {/* Editing message banner */}
          {editingMessageId && (
            <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs text-neutral-600 dark:text-neutral-300 oj-pop-enter">
              <span className="inline-flex items-center gap-1.5">
                <Pencil className="w-3 h-3" />
                Editing message
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditingMessageId(null);
                  setInput('');
                  if (textareaRef.current) textareaRef.current.style.height = 'auto';
                }}
                className="p-0.5 hover:text-[#0D0D0D] dark:hover:text-white"
                aria-label="Cancel edit"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Selected attachments strip */}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2 px-1 max-h-24 overflow-y-auto">
              {attachments.map((att) =>
                att.content.startsWith('data:image/') ? (
                  <div key={att.path} className="relative group shrink-0">
                    <img
                      src={att.content}
                      alt={att.name}
                      className="w-14 h-14 rounded-2xl object-cover border border-black/10 dark:border-white/10"
                    />
                    <button
                      type="button"
                      onClick={() => toggleAttachment(att)}
                      aria-label={`Remove ${att.name}`}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center shadow"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    key={att.path}
                    type="button"
                    onClick={() => toggleAttachment(att)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#F4F4F4] dark:bg-[#242424] text-xs font-mono text-neutral-700 dark:text-neutral-200 hover:text-rose-500 transition-colors max-w-[220px]"
                  >
                    <Paperclip className="w-3 h-3 shrink-0" />
                    <span className="truncate">{att.name}</span>
                    <X className="w-3 h-3 shrink-0" />
                  </button>
                )
              )}
              {attachments.length > 2 && (
                <button
                  type="button"
                  onClick={() => setAttachments([])}
                  className="px-2.5 py-1 rounded-xl text-xs font-medium text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#242424] transition-colors"
                >
                  Clear all ({attachments.length})
                </button>
              )}
            </div>
          )}

          {/* Floating @app mention autocomplete */}
          {mentionOptions.length > 0 && mentionMatch && (
            <div
              data-composer-popover="true"
              className="oj-pop-enter origin-bottom-left absolute bottom-full left-0 right-0 mb-2 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl overflow-hidden z-40 max-h-72 overflow-y-auto"
            >
              <div className="px-3.5 py-2 text-[11px] font-medium text-neutral-500 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
                <span>Apps & custom buttons (@mention)</span>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onOpenConnections();
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Manage apps
                </button>
              </div>
              {mentionOptions.map((app, idx) => (
                <button
                  key={app.slug}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(app.slug);
                  }}
                  className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                    idx === mentionIndex
                      ? 'bg-[#F4F4F4] dark:bg-[#2C2C2E]'
                      : 'hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {app.logo ? (
                      <img src={app.logo} alt="" className="w-5 h-5 rounded object-contain bg-white shrink-0" />
                    ) : (
                      <AtSign className="w-4 h-4 text-neutral-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#0D0D0D] dark:text-white truncate">
                        {app.name}{' '}
                        <span className="font-mono text-neutral-500">@{app.slug}</span>
                      </div>
                      {app.description && (
                        <div className="text-[11px] text-neutral-500 truncate">{app.description}</div>
                      )}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                      app.connected
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-neutral-200/70 dark:bg-white/10 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    {app.connected ? 'Connected' : 'Tap to use'}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Pill composer bar */}
          <form onSubmit={handleSubmit} className="flex items-end gap-2">
            <button
              type="button"
              data-composer-popover="true"
              onClick={() => {
                setShowPlusMenu((v) => !v);
                setShowFilePicker(false);
                setShowParams(false);
                setShowModelPicker(false);
              }}
              aria-label="More options"
              title="Attach or tools"
              className={`w-[42px] h-[42px] rounded-full inline-flex items-center justify-center shrink-0 transition-colors ${
                showPlusMenu
                  ? 'bg-[#E5E5E5] dark:bg-[#3A3A3C] text-[#0D0D0D] dark:text-white'
                  : 'bg-[#F4F4F4] dark:bg-[#2F2F2F] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#EAEAEA] dark:hover:bg-[#3A3A3C]'
              }`}
            >
              <Plus className="w-5 h-5" />
            </button>

            <div className="flex-1 min-w-0 min-h-[42px] rounded-[24px] bg-[#F4F4F4] dark:bg-[#2F2F2F] pl-4 pr-1.5 py-1 flex items-end gap-1">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setDismissedMentionKey(null);
                  resizeTextarea(e.target);
                }}
                onKeyDown={handleKeyDown}
                enterKeyHint="send"
                placeholder="Ask anything or type @app"
                className="flex-1 min-w-0 resize-none bg-transparent py-[7px] text-[16px] leading-[1.35] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-neutral-500 dark:placeholder:text-neutral-400 focus:outline-none max-h-[160px]"
              />

              <button
                type="button"
                onClick={() => (isDictating ? stopDictation() : startDictation('input'))}
                aria-label={isDictating ? 'Stop dictation' : 'Dictate message'}
                title={isDictating ? 'Stop dictation' : 'Microphone'}
                className={`w-[34px] h-[34px] rounded-full inline-flex items-center justify-center shrink-0 transition-colors ${
                  isDictating
                    ? 'bg-rose-500 text-white'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                {isDictating ? <MicOff className="w-[18px] h-[18px]" /> : <Mic className="w-[18px] h-[18px]" />}
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generating"
                  title="Stop"
                  className="w-[34px] h-[34px] rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                </button>
              ) : hasContent ? (
                <button
                  type="submit"
                  aria-label="Send message"
                  title="Send"
                  className="w-[34px] h-[34px] rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center shrink-0"
                >
                  <ArrowUp className="w-[18px] h-[18px] stroke-[2.4]" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setVoiceModeOpen(true);
                    startDictation('voice');
                  }}
                  aria-label="Open voice mode"
                  title="Voice mode"
                  className="w-[34px] h-[34px] rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center shrink-0"
                >
                  <AudioLines className="w-[18px] h-[18px]" />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>

      {/* Minimalist Voice Mode Overlay */}
      {voiceModeOpen && (
        <div className="fixed inset-0 z-[70] bg-white dark:bg-black flex flex-col justify-between px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.75rem,env(safe-area-inset-bottom))] oj-backdrop-enter">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-neutral-500 dark:text-neutral-400">
              Voice mode
            </span>
            <button
              type="button"
              onClick={() => setVoiceSpeakReply((v) => !v)}
              aria-label={voiceSpeakReply ? 'Mute spoken replies' : 'Unmute spoken replies'}
              className="w-10 h-10 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white"
            >
              {voiceSpeakReply ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
            </button>
          </div>

          <div className="flex flex-col items-center justify-center gap-8 text-center">
            <div className="flex items-center justify-center gap-2 h-24" aria-hidden="true">
              {[0.55, 0.9, 1, 0.75, 0.45].map((scale, i) => (
                <span
                  key={i}
                  className={`w-3.5 h-20 rounded-full bg-[#0D0D0D] dark:bg-white ${
                    voiceListening || isStreaming ? 'oj-voice-bar' : 'opacity-30'
                  }`}
                  style={{
                    transform: voiceListening || isStreaming ? undefined : `scaleY(${scale * 0.45})`,
                    animationDelay: `${i * 120}ms`,
                  }}
                />
              ))}
            </div>

            <div className="max-w-sm space-y-2 min-h-[68px]">
              <p className="text-base font-medium text-[#0D0D0D] dark:text-white">
                {isStreaming
                  ? 'Thinking…'
                  : voiceListening
                  ? 'Listening…'
                  : voiceHint || 'Tap the mic to speak'}
              </p>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 line-clamp-3">
                {voiceTranscript || (isStreaming ? lastAssistant?.content : '')}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-center gap-5">
            <button
              type="button"
              onClick={() => (voiceListening ? stopDictation() : startDictation('voice'))}
              aria-label={voiceListening ? 'Pause microphone' : 'Start microphone'}
              className={`w-14 h-14 rounded-full inline-flex items-center justify-center transition-colors ${
                voiceListening
                  ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                  : 'bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white'
              }`}
            >
              {voiceListening ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
            </button>

            {voiceTranscript.trim() && !isStreaming && (
              <button
                type="button"
                onClick={() => {
                  const text = voiceTranscript.trim();
                  stopDictation();
                  wasVoiceTurnRef.current = true;
                  handleSubmit(undefined, text);
                  setVoiceTranscript('');
                }}
                aria-label="Send spoken message"
                className="w-14 h-14 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center"
              >
                <ArrowUp className="w-6 h-6 stroke-[2.2]" />
              </button>
            )}

            <button
              type="button"
              onClick={closeVoiceMode}
              aria-label="Close voice mode"
              className="w-14 h-14 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white inline-flex items-center justify-center"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>
      )}
      <MediaStudioModal
        open={mediaModalMode !== null}
        initialMode={mediaModalMode || 'image'}
        onClose={() => setMediaModalMode(null)}
        onGenerated={(media) => {
          onGeneratedMedia?.(media);
        }}
      />

      {previewImage && typeof document !== 'undefined' && createPortal(
        <div
          data-model-picker="true"
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/90 p-4"
        >
          <button
            type="button"
            aria-label="Close preview"
            onClick={() => setPreviewImage(null)}
            className="absolute inset-0 cursor-zoom-out"
          />
          <div className="relative z-10 max-w-4xl max-h-[90vh] flex flex-col items-center gap-3">
            <img
              src={previewImage.url}
              alt={previewImage.prompt}
              className="max-w-full max-h-[78vh] rounded-2xl object-contain shadow-2xl"
            />
            <div className="flex items-center gap-3 text-xs text-neutral-200 max-w-full">
              <span className="truncate">{previewImage.prompt}</span>
              {(() => {
                const filename = `oj-ai-photo-${previewImage.id.slice(0, 8)}.${
                  previewImage.mimeType.includes('jpeg') ? 'jpg' : 'png'
                }`;
                const dlHref = appendDownloadQueryParam(previewImage.url, filename);
                return (
                  <a
                    href={dlHref}
                    download={filename}
                    onClick={(e) => {
                      e.preventDefault();
                      void downloadFileSafely({ url: dlHref, filename });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-[#0D0D0D] font-medium shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save
                  </a>
                );
              })()}
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-white/15 text-white inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {showBgModal && onScheduleBackgroundMessage && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-2xl overflow-hidden text-[#0D0D0D] dark:text-[#ECECEC]">
            <div className="px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Clock className="w-4 h-4 text-neutral-500" />
                <span>Send when away & Schedule</span>
              </div>
              <button
                type="button"
                onClick={() => setShowBgModal(false)}
                aria-label="Close"
                className="p-1 rounded-lg text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 max-h-[80vh] overflow-y-auto">
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Run messages on the server even if you close OJ AI, lock your screen, or switch apps. Active replies automatically continue in the background if you leave mid-turn.
              </p>

              {notifPerm !== 'unsupported' && notifPerm !== 'granted' && (
                <button
                  type="button"
                  onClick={() => {
                    Notification.requestPermission()
                      .then((perm) => setNotifPerm(perm))
                      .catch(() => {});
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-black/10 dark:border-white/15 bg-[#F4F4F4] dark:bg-[#2C2C2E] text-xs font-medium flex items-center justify-center gap-2 hover:opacity-90"
                >
                  <Bell className="w-3.5 h-3.5" />
                  Enable alerts when OJ AI finishes while you are away
                </button>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  Message or task
                </label>
                <textarea
                  rows={3}
                  value={bgPrompt}
                  onChange={(e) => setBgPrompt(e.target.value)}
                  placeholder="Ask anything or use @appname (runs on server while away)"
                  className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-[#F9F9FA] dark:bg-[#141414] px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-black/20 dark:focus:ring-white/25"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  When to run
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    ['now', 'Right now'],
                    ['1m', 'In 1 min'],
                    ['5m', 'In 5 min'],
                    ['15m', 'In 15 min'],
                    ['1h', 'In 1 hour'],
                    ['custom', 'Custom time'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setBgTiming(key)}
                      className={`px-2.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
                        bgTiming === key
                          ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] border-transparent'
                          : 'border-black/10 dark:border-white/10 hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {bgTiming === 'custom' && (
                  <input
                    type="datetime-local"
                    value={bgCustomAt}
                    onChange={(e) => setBgCustomAt(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-black/10 dark:border-white/10 bg-[#F9F9FA] dark:bg-[#141414] px-3 py-2 text-xs"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  Repeat every (minutes, optional)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={bgRepeatMins}
                  onChange={(e) => setBgRepeatMins(e.target.value)}
                  placeholder="Leave blank for one-time"
                  className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-[#F9F9FA] dark:bg-[#141414] px-3 py-2 text-xs"
                />
              </div>

              {bgFeedback && (
                <div className="text-xs px-3 py-2 rounded-xl bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-700 dark:text-neutral-200">
                  {bgFeedback}
                </div>
              )}

              <button
                type="button"
                disabled={bgSubmitting || !bgPrompt.trim()}
                onClick={async () => {
                  setBgSubmitting(true);
                  setBgFeedback(null);
                  let delayMinutes = 0;
                  let runAt: number | undefined;
                  if (bgTiming === '1m') delayMinutes = 1;
                  else if (bgTiming === '5m') delayMinutes = 5;
                  else if (bgTiming === '15m') delayMinutes = 15;
                  else if (bgTiming === '1h') delayMinutes = 60;
                  else if (bgTiming === 'custom' && bgCustomAt) {
                    const parsed = new Date(bgCustomAt).getTime();
                    if (Number.isFinite(parsed) && parsed > Date.now()) runAt = parsed;
                  }
                  const rep = Number(bgRepeatMins);
                  const res = await onScheduleBackgroundMessage({
                    prompt: bgPrompt.trim(),
                    delayMinutes,
                    runAt,
                    ...(Number.isFinite(rep) && rep >= 1 ? { repeatEveryMinutes: rep } : {}),
                  });
                  setBgSubmitting(false);
                  if (res.ok) {
                    setBgPrompt('');
                    setBgRepeatMins('');
                    setBgFeedback('Queued on server — you can switch apps or close this tab.');
                  } else {
                    setBgFeedback(res.error || 'Could not queue message.');
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold disabled:opacity-40"
              >
                {bgSubmitting ? 'Queueing…' : bgTiming === 'now' ? 'Send in background' : 'Schedule send'}
              </button>

              {backgroundJobs.length > 0 && (
                <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                    Queued / Running ({backgroundJobs.length})
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {backgroundJobs.map((job) => (
                      <div
                        key={job.id}
                        className="px-3 py-2 rounded-xl bg-[#F4F4F4] dark:bg-[#2C2C2E] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{job.prompt || 'Continued chat turn'}</div>
                          <div className="text-[11px] text-neutral-500">
                            {job.status === 'running'
                              ? 'Running now'
                              : `Runs ${new Date(job.runAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                            {job.repeatEveryMinutes ? ` · Every ${job.repeatEveryMinutes}m` : ''}
                          </div>
                        </div>
                        {onCancelBackgroundJob && (
                          <button
                            type="button"
                            onClick={() => onCancelBackgroundJob(job.id)}
                            aria-label="Cancel scheduled message"
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-500 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
