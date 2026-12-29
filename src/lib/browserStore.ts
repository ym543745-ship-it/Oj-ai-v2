export interface BrowserState {
  mode: 'google' | 'reader' | 'app';
  address: string;
  searchQuery: string;
  localPath: string;
}

export interface BrowserTab {
  id: string;
  title: string;
  mode: BrowserState['mode'];
  address: string;
  searchQuery: string;
  localPath: string;
  history: BrowserState[];
  histIdx: number;
  updatedAt: number;
}

export interface BrowserBookmark {
  id: string;
  title: string;
  url: string;
  hostname: string;
  createdAt: number;
}

export interface BrowserHistoryEntry {
  id: string;
  title: string;
  url: string;
  hostname: string;
  mode: 'google' | 'reader';
  query?: string;
  visitedAt: number;
}

export type ReaderFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type ReaderFontFamily = 'sans' | 'serif';

export interface ReaderPrefs {
  fontSize: ReaderFontSize;
  fontFamily: ReaderFontFamily;
}

export const BROWSER_KEYS = {
  tabs: 'oj_browser_tabs_v1',
  activeTab: 'oj_browser_active_tab_v1',
  bookmarks: 'oj_browser_bookmarks_v1',
  history: 'oj_browser_history_v1',
  readerPrefs: 'oj_browser_reader_prefs_v1',
} as const;

export const MAX_HISTORY_ENTRIES = 100;

export const DEFAULT_BOOKMARKS: BrowserBookmark[] = [
  {
    id: 'bm_wikipedia',
    title: 'Wikipedia',
    url: 'https://en.wikipedia.org',
    hostname: 'en.wikipedia.org',
    createdAt: 1,
  },
  {
    id: 'bm_hn',
    title: 'Hacker News',
    url: 'https://news.ycombinator.com',
    hostname: 'news.ycombinator.com',
    createdAt: 2,
  },
  {
    id: 'bm_github',
    title: 'GitHub',
    url: 'https://github.com',
    hostname: 'github.com',
    createdAt: 3,
  },
  {
    id: 'bm_mdn',
    title: 'MDN Docs',
    url: 'https://developer.mozilla.org',
    hostname: 'developer.mozilla.org',
    createdAt: 4,
  },
  {
    id: 'bm_openrouter',
    title: 'OpenRouter Free',
    url: 'https://openrouter.ai/models?q=free',
    hostname: 'openrouter.ai',
    createdAt: 5,
  },
];

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  fontSize: 'md',
  fontFamily: 'sans',
};

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || url;
  }
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return url.trim();
  }
}

export function parseGoogleIntent(
  rawUrl: string
): { type: 'home' } | { type: 'search'; query: string } | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const isGoogle = host === 'google.com' || /^google\.[a-z.]{2,6}$/.test(host);
    if (!isGoogle) return null;
    const q = (u.searchParams.get('q') || '').trim();
    if (u.pathname.startsWith('/search') && q) {
      return { type: 'search', query: q };
    }
    if ((u.pathname === '/' || u.pathname === '/webhp') && !q) {
      return { type: 'home' };
    }
    if (q) return { type: 'search', query: q };
    return null;
  } catch {
    return null;
  }
}

export function deriveTabTitle(state: BrowserState): string {
  if (state.mode === 'app') {
    const name = state.localPath.split('/').pop() || 'App Tester';
    return name;
  }
  if (state.mode === 'google') {
    return state.searchQuery.trim() ? state.searchQuery.trim() : 'New Tab';
  }
  return getHostname(state.address) || 'Web Page';
}

export function getCompactDisplayAddress(state: BrowserState): string {
  if (state.mode === 'app') {
    return state.localPath.split('/').pop() || 'App Tester';
  }
  if (state.mode === 'google') {
    return state.searchQuery.trim() ? state.searchQuery.trim() : 'Search or enter website';
  }
  return getHostname(state.address) || state.address;
}

export function createBrowserTab(initial?: Partial<BrowserState>, title?: string): BrowserTab {
  const base: BrowserState = {
    mode: initial?.mode ?? 'google',
    address: initial?.address ?? 'https://www.google.com',
    searchQuery: initial?.searchQuery ?? '',
    localPath: initial?.localPath ?? '/workspace/preview.html',
  };
  return {
    id: makeId('tab'),
    title: title || deriveTabTitle(base),
    mode: base.mode,
    address: base.address,
    searchQuery: base.searchQuery,
    localPath: base.localPath,
    history: [base],
    histIdx: 0,
    updatedAt: Date.now(),
  };
}

export function tabToState(tab: BrowserTab): BrowserState {
  return {
    mode: tab.mode,
    address: tab.address,
    searchQuery: tab.searchQuery,
    localPath: tab.localPath,
  };
}

export function statesEqual(a: BrowserState, b: BrowserState): boolean {
  return (
    a.mode === b.mode &&
    a.address === b.address &&
    a.searchQuery === b.searchQuery &&
    a.localPath === b.localPath
  );
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function isToday(timestamp: number): boolean {
  const now = new Date();
  const d = new Date(timestamp);
  return (
    now.getFullYear() === d.getFullYear() &&
    now.getMonth() === d.getMonth() &&
    now.getDate() === d.getDate()
  );
}

export function estimateReadingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveBrowserJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function loadInitialTabs(fallbackState: BrowserState): {
  tabs: BrowserTab[];
  activeTabId: string;
} {
  const saved = safeReadJson<BrowserTab[]>(BROWSER_KEYS.tabs, []);
  const savedActiveId =
    typeof window !== 'undefined' ? localStorage.getItem(BROWSER_KEYS.activeTab) || '' : '';

  if (Array.isArray(saved) && saved.length > 0) {
    const sanitized = saved
      .filter((t) => t && typeof t.id === 'string' && typeof t.address === 'string')
      .map((t) => ({
        ...t,
        history: Array.isArray(t.history) && t.history.length ? t.history : [tabToState(t)],
        histIdx:
          typeof t.histIdx === 'number' && t.histIdx >= 0 && t.histIdx < (t.history?.length || 1)
            ? t.histIdx
            : 0,
      }));
    if (sanitized.length > 0) {
      const hasActive = sanitized.some((t) => t.id === savedActiveId);
      return { tabs: sanitized, activeTabId: hasActive ? savedActiveId : sanitized[0].id };
    }
  }

  const first = createBrowserTab(fallbackState);
  return { tabs: [first], activeTabId: first.id };
}

export function loadBookmarks(): BrowserBookmark[] {
  const saved = safeReadJson<BrowserBookmark[] | null>(BROWSER_KEYS.bookmarks, null);
  if (Array.isArray(saved)) return saved;
  return DEFAULT_BOOKMARKS;
}

export function loadHistory(): BrowserHistoryEntry[] {
  const saved = safeReadJson<BrowserHistoryEntry[]>(BROWSER_KEYS.history, []);
  return Array.isArray(saved) ? saved.slice(0, MAX_HISTORY_ENTRIES) : [];
}

export function loadReaderPrefs(): ReaderPrefs {
  const saved = safeReadJson<Partial<ReaderPrefs>>(BROWSER_KEYS.readerPrefs, {});
  const validSizes: ReaderFontSize[] = ['sm', 'md', 'lg', 'xl'];
  const fontSize = validSizes.includes(saved.fontSize as ReaderFontSize)
    ? (saved.fontSize as ReaderFontSize)
    : DEFAULT_READER_PREFS.fontSize;
  const fontFamily: ReaderFontFamily = saved.fontFamily === 'serif' ? 'serif' : 'sans';
  return { fontSize, fontFamily };
}
