import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bookmark,
  BookOpen,
  Clock,
  Code2,
  ExternalLink,
  Globe,
  Home,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  MoreHorizontal,
  MousePointerClick,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Smartphone,
  Star,
  Tablet,
  Trash2,
  X,
} from 'lucide-react';
import { VfsMap } from '../types';
import {
  BROWSER_KEYS,
  BrowserBookmark,
  BrowserHistoryEntry,
  BrowserState,
  BrowserTab,
  MAX_HISTORY_ENTRIES,
  ReaderFontSize,
  ReaderPrefs,
  createBrowserTab,
  deriveTabTitle,
  estimateReadingMinutes,
  formatRelativeTime,
  getCompactDisplayAddress,
  getHostname,
  loadBookmarks,
  loadHistory,
  loadInitialTabs,
  loadReaderPrefs,
  makeId,
  normalizeUrl,
  parseGoogleIntent,
  saveBrowserJson,
  statesEqual,
  tabToState,
} from '../lib/browserStore';
import { BrowserLibrarySheet, BrowserTabSwitcher, SiteFavicon } from './BrowserOverlays';

export type { BrowserState };

export interface BrowserActionLog {
  id: string;
  action: string;
  detail: string;
  status: 'ok' | 'error';
  timestamp: number;
}

export interface BrowserBridgeCommand {
  requestId: string;
  type: 'inspect' | 'click' | 'type' | 'scroll' | 'press_key' | 'assert';
  selector?: string;
  text?: string;
  value?: string;
  direction?: 'down' | 'up' | 'top' | 'bottom';
  amount?: number;
  key?: string;
  noErrors?: boolean;
}

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

interface BrowserViewProps {
  vfs: VfsMap;
  state: BrowserState;
  onChangeState: (next: BrowserState) => void;
  actionLog: BrowserActionLog[];
  onClearLog: () => void;
  onLogAction: (action: string, detail: string, status?: 'ok' | 'error') => void;
  pendingCommand: BrowserBridgeCommand | null;
  onCommandResult: (requestId: string, result: unknown) => void;
  splitSide?: 'right' | 'left' | 'bottom';
  splitPercent?: number;
  isFullView?: boolean;
  onChangeSplit?: (patch: { percent?: number; side?: 'right' | 'left' | 'bottom' }) => void;
  onToggleFullView?: () => void;
  onCloseSplit?: () => void;
}

// Safe instrumentation script injected ONLY into the sandboxed local app preview iframe
// (sandbox="allow-scripts" — opaque origin, zero access to parent cookies, DOM, or localStorage).
const TEST_BRIDGE_SCRIPT = `
<script>
(function(){
  const logs = [];
  const errors = [];
  const push = (arr, val) => {
    try { arr.push(String(val)); if (arr.length > 40) arr.shift(); } catch {}
  };
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = (...xs) => { push(logs, xs.map(String).join(' ')); origLog.apply(console, xs); };
  console.warn = (...xs) => { push(logs, '[warn] ' + xs.map(String).join(' ')); origWarn.apply(console, xs); };
  console.error = (...xs) => { push(errors, xs.map(String).join(' ')); origErr.apply(console, xs); };
  window.addEventListener('error', (e) => push(errors, e.message || 'Runtime error'));
  window.addEventListener('unhandledrejection', (e) => push(errors, String(e.reason || 'Unhandled rejection')));

  let cursorEl = null;
  let cursorLabel = null;
  let cursorHideTimer = null;

  function ensureCursor() {
    if (cursorEl && cursorEl.isConnected) return;
    cursorEl = document.createElement('div');
    cursorEl.id = 'oj-ai-cursor';
    cursorEl.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;left:24px;top:24px;transition:left 0.34s cubic-bezier(0.22,1,0.36,1),top 0.34s cubic-bezier(0.22,1,0.36,1),opacity 0.25s ease;opacity:0;';
    cursorEl.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0d0d0d" stroke="#ffffff" stroke-width="1.8" style="display:block;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.3));"><path d="M4 3l7.5 17 2.8-6.4L21 11z"/></svg>';
    cursorLabel = document.createElement('div');
    cursorLabel.style.cssText = 'margin-left:14px;margin-top:-2px;padding:2px 7px;border-radius:9999px;background:#0d0d0d;color:#ffffff;font:500 10px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;white-space:nowrap;border:1px solid rgba(255,255,255,0.2);box-shadow:0 2px 8px rgba(0,0,0,0.25);';
    cursorEl.appendChild(cursorLabel);
    document.body && document.body.appendChild(cursorEl);
  }

  function moveCursorTo(x, y, label) {
    try {
      ensureCursor();
      if (!cursorEl) return;
      cursorEl.style.opacity = '1';
      cursorEl.style.left = Math.max(4, Math.min(window.innerWidth - 28, x)) + 'px';
      cursorEl.style.top = Math.max(4, Math.min(window.innerHeight - 28, y)) + 'px';
      if (cursorLabel) cursorLabel.textContent = label || 'AI';
      if (cursorHideTimer) clearTimeout(cursorHideTimer);
      cursorHideTimer = setTimeout(() => { if (cursorEl) cursorEl.style.opacity = '0'; }, 2400);
    } catch {}
  }

  function showPulse(el, label) {
    try {
      el.scrollIntoView && el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      moveCursorTo(cx, cy, label || 'Click');
      const dot = document.createElement('div');
      dot.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;width:20px;height:20px;border-radius:9999px;border:2px solid #0d0d0d;background:rgba(13,13,13,0.18);transform:translate(-50%,-50%);transition:opacity 0.55s ease,transform 0.55s ease;';
      dot.style.left = cx + 'px';
      dot.style.top = cy + 'px';
      document.body.appendChild(dot);
      requestAnimationFrame(() => { dot.style.opacity = '0'; dot.style.transform = 'translate(-50%,-50%) scale(2.2)'; });
      setTimeout(() => dot.remove(), 620);
    } catch {}
  }

  function findEl(selector, text) {
    if (selector) {
      try { const el = document.querySelector(selector); if (el) return el; } catch {}
    }
    if (text) {
      const q = String(text).trim().toLowerCase();
      const candidates = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"], label'));
      return candidates.find((el) => (el.textContent || el.value || '').trim().toLowerCase().includes(q)) || null;
    }
    return null;
  }

  function snapshot() {
    const headings = Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 12).map((h) => h.textContent.trim()).filter(Boolean);
    const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).slice(0, 20).map((b) => ({
      text: (b.textContent || b.value || '').trim().slice(0, 60),
      id: b.id || undefined,
    }));
    const inputs = Array.from(document.querySelectorAll('input, textarea, select')).slice(0, 20).map((i) => ({
      tag: i.tagName.toLowerCase(),
      type: i.type || undefined,
      id: i.id || undefined,
      name: i.name || undefined,
      placeholder: i.placeholder || undefined,
      value: String(i.value || '').slice(0, 80),
    }));
    const bodyText = (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 2000);
    return {
      title: document.title || '',
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: Math.round(window.scrollY),
      headings,
      buttons,
      inputs,
      textPreview: bodyText,
      consoleLogs: logs.slice(-20),
      errors: errors.slice(-20),
    };
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.__ojBridge !== true) return;
    const { requestId, type, selector, text, value, direction, amount, key, noErrors } = msg;
    const reply = (ok, payload) => {
      event.source.postMessage(ok ? { __ojBridgeResult: true, requestId, ok: true, data: payload } : { __ojBridgeResult: true, requestId, ok: false, error: payload }, '*');
    };
    try {
      if (type === 'inspect') {
        moveCursorTo(window.innerWidth - 70, 24, 'Inspecting');
        reply(true, snapshot());
      } else if (type === 'click') {
        const el = findEl(selector, text);
        if (!el) return reply(false, 'Element not found');
        showPulse(el, 'Click: ' + (el.textContent || el.id || el.tagName).trim().slice(0, 24));
        setTimeout(() => {
          el.focus && el.focus();
          el.click();
          setTimeout(() => {
            reply(true, { clicked: (el.textContent || el.tagName).trim().slice(0, 80), after: snapshot() });
          }, 140);
        }, 220);
      } else if (type === 'type') {
        const el = findEl(selector, '');
        if (!el) return reply(false, 'Input not found for selector: ' + selector);
        showPulse(el, 'Type: ' + String(value ?? '').slice(0, 18));
        setTimeout(() => {
          el.focus && el.focus();
          el.value = String(value ?? '');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          reply(true, { typed: el.value, after: snapshot() });
        }, 220);
      } else if (type === 'scroll') {
        const amt = Number(amount) || 320;
        if (selector) {
          const el = findEl(selector, '');
          if (!el) return reply(false, 'Element not found for scroll: ' + selector);
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          showPulse(el, 'Scroll');
        } else if (direction === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          moveCursorTo(window.innerWidth / 2, 48, 'Scroll top');
        } else if (direction === 'bottom') {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
          moveCursorTo(window.innerWidth / 2, window.innerHeight - 54, 'Scroll bottom');
        } else if (direction === 'up') {
          window.scrollBy({ top: -amt, behavior: 'smooth' });
          moveCursorTo(window.innerWidth / 2, 80, 'Scroll up');
        } else {
          window.scrollBy({ top: amt, behavior: 'smooth' });
          moveCursorTo(window.innerWidth / 2, window.innerHeight - 80, 'Scroll down');
        }
        setTimeout(() => reply(true, { scrolled: direction || selector || 'down', after: snapshot() }), 240);
      } else if (type === 'press_key') {
        const k = String(key || 'Enter');
        const target = selector ? findEl(selector, '') : (document.activeElement || document.body);
        if (selector && !target) return reply(false, 'Element not found for press_key: ' + selector);
        if (target && target.focus) target.focus();
        moveCursorTo(window.innerWidth / 2, 24, 'Key: ' + k);
        const init = { key: k, code: k, bubbles: true, cancelable: true };
        target.dispatchEvent(new KeyboardEvent('keydown', init));
        target.dispatchEvent(new KeyboardEvent('keypress', init));
        target.dispatchEvent(new KeyboardEvent('keyup', init));
        setTimeout(() => reply(true, { pressed: k, after: snapshot() }), 140);
      } else if (type === 'assert') {
        const snap = snapshot();
        const checks = [];
        let passed = true;
        if (typeof text === 'string' && text.trim()) {
          const ok = snap.textPreview.toLowerCase().includes(text.trim().toLowerCase());
          checks.push({ check: 'text_contains', expected: text, passed: ok });
          if (!ok) passed = false;
        }
        if (typeof selector === 'string' && selector.trim()) {
          let ok = false;
          try { ok = Boolean(document.querySelector(selector)); } catch {}
          checks.push({ check: 'selector_exists', expected: selector, passed: ok });
          if (!ok) passed = false;
        }
        if (noErrors !== false) {
          const ok = snap.errors.length === 0;
          checks.push({ check: 'no_errors', expected: '0 errors', actual: snap.errors.length, passed: ok });
          if (!ok) passed = false;
        }
        reply(true, { passed, checks, errors: snap.errors, title: snap.title });
      }
    } catch (err) {
      reply(false, String(err && err.message ? err.message : err));
    }
  });
})();
</script>
`;

const READER_FONT_SIZES: Record<ReaderFontSize, { label: string; className: string }> = {
  sm: { label: 'Small', className: 'text-[14.5px] leading-[1.7]' },
  md: { label: 'Default', className: 'text-[16px] leading-[1.75]' },
  lg: { label: 'Large', className: 'text-[18px] leading-[1.75]' },
  xl: { label: 'XL', className: 'text-[20.5px] leading-[1.72]' },
};
const READER_SIZE_ORDER: ReaderFontSize[] = ['sm', 'md', 'lg', 'xl'];
const RESIZE_PRESETS = [30, 50, 70] as const;

export const BrowserView: React.FC<BrowserViewProps> = ({
  vfs,
  state,
  onChangeState,
  actionLog,
  onClearLog,
  onLogAction,
  pendingCommand,
  onCommandResult,
  splitSide = 'right',
  splitPercent = 50,
  isFullView = false,
  onChangeSplit,
  onToggleFullView,
  onCloseSplit,
}) => {
  // Multi-tab, bookmarks, history & Reader typography state
  const [tabStore, setTabStore] = useState<{ tabs: BrowserTab[]; activeTabId: string }>(() =>
    loadInitialTabs(state)
  );
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>(loadBookmarks);
  const [historyEntries, setHistoryEntries] = useState<BrowserHistoryEntry[]>(loadHistory);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPrefs>(loadReaderPrefs);

  const tabs = tabStore.tabs;
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === tabStore.activeTabId) || tabs[0],
    [tabs, tabStore.activeTabId]
  );

  // Inputs & view state
  const [addressInput, setAddressInput] = useState(state.address);
  const [searchInput, setSearchInput] = useState(state.searchQuery);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [readerData, setReaderData] = useState<{
    title: string;
    url: string;
    text: string;
    html: string;
    isHtml: boolean;
  } | null>(null);
  const [pageViewMode, setPageViewMode] = useState<'page' | 'reader'>('page');
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [reloadNonce, setReloadNonce] = useState(0);

  // Sheets & popovers
  const [tabSwitcherOpen, setTabSwitcherOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState<'bookmarks' | 'history' | null>(null);
  const [mobileAddressOpen, setMobileAddressOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [showResizeMenu, setShowResizeMenu] = useState(false);
  const [showActionLog, setShowActionLog] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : false
  );

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pageIframeRef = useRef<HTMLIFrameElement>(null);
  const mobileAddressInputRef = useRef<HTMLInputElement>(null);
  const lastEmittedRef = useRef<BrowserState>(state);
  const lastLoadedKeyRef = useRef<string>('');

  const htmlFiles = useMemo(
    () =>
      Object.entries(vfs)
        .filter(([k, n]) => n.type === 'file' && (k.endsWith('.html') || k.endsWith('.htm')))
        .map(([k]) => k)
        .sort(),
    [vfs]
  );

  // Persist tabs, bookmarks, history, and reader prefs
  useEffect(() => {
    saveBrowserJson(BROWSER_KEYS.tabs, tabs);
    try {
      localStorage.setItem(BROWSER_KEYS.activeTab, tabStore.activeTabId);
    } catch {
      // ignore
    }
  }, [tabs, tabStore.activeTabId]);

  useEffect(() => {
    saveBrowserJson(BROWSER_KEYS.bookmarks, bookmarks);
  }, [bookmarks]);

  useEffect(() => {
    saveBrowserJson(BROWSER_KEYS.history, historyEntries);
  }, [historyEntries]);

  useEffect(() => {
    saveBrowserJson(BROWSER_KEYS.readerPrefs, readerPrefs);
  }, [readerPrefs]);

  // Dismiss popovers on outside click / Escape
  useEffect(() => {
    if (!mobileMoreOpen && !showResizeMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest('[data-browser-popover="true"]')) {
        setMobileMoreOpen(false);
        setShowResizeMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMoreOpen(false);
        setShowResizeMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileMoreOpen, showResizeMenu]);

  // Helper: record history entry cleanly
  const recordHistory = (entry: Omit<BrowserHistoryEntry, 'id' | 'visitedAt'>) => {
    const norm = normalizeUrl(entry.url);
    if (!norm || norm === 'https://www.google.com' || norm === 'https://www.google.com/') return;
    setHistoryEntries((prev) => {
      const deduped = prev.filter((item) => normalizeUrl(item.url) !== norm);
      return [
        {
          id: makeId('hist'),
          visitedAt: Date.now(),
          ...entry,
        },
        ...deduped,
      ].slice(0, MAX_HISTORY_ENTRIES);
    });
  };

  // Update active tab + sync parent state cleanly
  const commitTabState = (next: BrowserState, opts?: { replace?: boolean; title?: string }) => {
    lastEmittedRef.current = next;
    setTabStore((prev) => {
      const nextTabs = prev.tabs.map((t) => {
        if (t.id !== prev.activeTabId) return t;
        const baseHist = opts?.replace ? t.history.slice(0, t.histIdx) : t.history.slice(0, t.histIdx + 1);
        const nextHistory = [...baseHist, next];
        return {
          ...t,
          mode: next.mode,
          address: next.address,
          searchQuery: next.searchQuery,
          localPath: next.localPath,
          title: opts?.title || deriveTabTitle(next),
          history: nextHistory,
          histIdx: nextHistory.length - 1,
          updatedAt: Date.now(),
        };
      });
      return { ...prev, tabs: nextTabs };
    });
    onChangeState(next);
  };

  const navigate = (next: BrowserState, title?: string) => {
    setMobileAddressOpen(false);
    setMobileMoreOpen(false);
    commitTabState(next, { title });
    if (next.mode === 'google' && next.searchQuery.trim()) {
      recordHistory({
        title: next.searchQuery.trim(),
        url: next.address,
        hostname: 'Search',
        mode: 'google',
        query: next.searchQuery.trim(),
      });
    } else if (next.mode === 'reader' && /^https?:\/\//i.test(next.address)) {
      recordHistory({
        title: title || getHostname(next.address),
        url: next.address,
        hostname: getHostname(next.address),
        mode: 'reader',
      });
    }
  };

  const openInNewTab = (next: BrowserState, title?: string) => {
    const newTab = createBrowserTab(next, title);
    lastEmittedRef.current = next;
    setTabStore((prev) => ({
      tabs: [...prev.tabs, newTab],
      activeTabId: newTab.id,
    }));
    setMobileAddressOpen(false);
    setMobileMoreOpen(false);
    onChangeState(next);
    if (next.mode === 'google' && next.searchQuery.trim()) {
      recordHistory({
        title: next.searchQuery.trim(),
        url: next.address,
        hostname: 'Search',
        mode: 'google',
        query: next.searchQuery.trim(),
      });
    } else if (next.mode === 'reader' && /^https?:\/\//i.test(next.address)) {
      recordHistory({
        title: title || getHostname(next.address),
        url: next.address,
        hostname: getHostname(next.address),
        mode: 'reader',
      });
    }
  };

  const handleSelectTab = (id: string) => {
    const target = tabs.find((t) => t.id === id);
    if (!target) return;
    const nextState = tabToState(target);
    lastEmittedRef.current = nextState;
    setTabStore((prev) => ({ ...prev, activeTabId: id }));
    setResults([]);
    setSearchError(null);
    setReaderError(null);
    lastLoadedKeyRef.current = '';
    onChangeState(nextState);
  };

  const handleNewTab = () => {
    openInNewTab(
      {
        mode: 'google',
        address: 'https://www.google.com',
        searchQuery: '',
        localPath: state.localPath,
      },
      'New Tab'
    );
    setResults([]);
    setSearchInput('');
    setReaderData(null);
    lastLoadedKeyRef.current = '';
  };

  const handleCloseTab = (id: string) => {
    setTabStore((prev) => {
      const remaining = prev.tabs.filter((t) => t.id !== id);
      if (remaining.length === 0) {
        const fresh = createBrowserTab({
          mode: 'google',
          address: 'https://www.google.com',
          searchQuery: '',
          localPath: state.localPath,
        });
        lastEmittedRef.current = tabToState(fresh);
        onChangeState(tabToState(fresh));
        setResults([]);
        setSearchInput('');
        setReaderData(null);
        return { tabs: [fresh], activeTabId: fresh.id };
      }
      if (prev.activeTabId === id) {
        const idx = prev.tabs.findIndex((t) => t.id === id);
        const nextActive = remaining[Math.max(0, idx - 1)];
        const ns = tabToState(nextActive);
        lastEmittedRef.current = ns;
        onChangeState(ns);
        lastLoadedKeyRef.current = '';
        return { tabs: remaining, activeTabId: nextActive.id };
      }
      return { ...prev, tabs: remaining };
    });
  };

  const handleCloseAllTabs = () => {
    const fresh = createBrowserTab({
      mode: 'google',
      address: 'https://www.google.com',
      searchQuery: '',
      localPath: state.localPath,
    });
    const ns = tabToState(fresh);
    lastEmittedRef.current = ns;
    setTabStore({ tabs: [fresh], activeTabId: fresh.id });
    setResults([]);
    setSearchInput('');
    setReaderData(null);
    onChangeState(ns);
  };

  // Sync external programmatic AI navigation into active tab
  useEffect(() => {
    if (!statesEqual(state, lastEmittedRef.current)) {
      lastEmittedRef.current = state;
      commitTabState(state);
    }
    setAddressInput(state.mode === 'google' && !state.searchQuery ? '' : state.address);
    const loadKey = `${state.mode}|${state.address}|${state.searchQuery}`;
    if (loadKey === lastLoadedKeyRef.current) return;
    lastLoadedKeyRef.current = loadKey;

    if (state.mode === 'google') {
      setSearchInput(state.searchQuery);
      if (state.searchQuery.trim()) {
        void runGoogleSearch(state.searchQuery);
      } else {
        setResults([]);
        setSearchError(null);
      }
    } else if (state.mode === 'reader' && /^https?:\/\//i.test(state.address)) {
      void loadReaderUrl(state.address);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.mode, state.address, state.searchQuery, state.localPath]);

  // Listen for bridge results from local app iframe & link clicks from browsed pages
  useEffect(() => {
    const onMsg = (event: MessageEvent) => {
      const data = event.data as {
        __ojBridgeResult?: boolean;
        __ojBrowserNav?: boolean;
        url?: string;
        requestId?: string;
        ok?: boolean;
        data?: unknown;
        error?: string;
      };
      if (!data || typeof data !== 'object') return;

      if (data.__ojBrowserNav === true && typeof data.url === 'string') {
        if (event.source !== pageIframeRef.current?.contentWindow) return;
        const targetUrl = data.url.trim();
        if (!/^https?:\/\//i.test(targetUrl)) return;
        const gIntent = parseGoogleIntent(targetUrl);
        if (gIntent?.type === 'home') {
          navigate({
            mode: 'google',
            address: 'https://www.google.com',
            searchQuery: '',
            localPath: state.localPath,
          });
          onLogAction('google_home', 'https://www.google.com');
        } else if (gIntent?.type === 'search') {
          navigate({
            mode: 'google',
            address: `https://www.google.com/search?q=${encodeURIComponent(gIntent.query)}`,
            searchQuery: gIntent.query,
            localPath: state.localPath,
          });
          onLogAction('google_search', gIntent.query);
        } else {
          navigate({
            mode: 'reader',
            address: targetUrl,
            searchQuery: '',
            localPath: state.localPath,
          });
          onLogAction('open_link', targetUrl);
        }
        return;
      }

      if (data.__ojBridgeResult !== true || !data.requestId) return;
      onCommandResult(
        data.requestId,
        data.ok ? data.data : { error: data.error || 'Action failed' }
      );
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onCommandResult, state.localPath, tabStore.activeTabId]);

  // Dispatch incoming AI computer-test commands into sandboxed app iframe
  useEffect(() => {
    if (!pendingCommand) return;
    if (state.mode !== 'app') {
      onCommandResult(pendingCommand.requestId, {
        error:
          'No local app is open. Call app_open first with an HTML file path like /workspace/preview.html.',
      });
      return;
    }
    let cancelled = false;
    let attempts = 0;
    let timer: number | undefined;
    const trySend = () => {
      if (cancelled) return;
      const win = iframeRef.current?.contentWindow;
      if (!win) {
        if (attempts < 8) {
          attempts += 1;
          timer = window.setTimeout(trySend, 150);
          return;
        }
        onCommandResult(pendingCommand.requestId, { error: 'App viewport is not ready yet.' });
        return;
      }
      win.postMessage(
        {
          __ojBridge: true,
          requestId: pendingCommand.requestId,
          type: pendingCommand.type,
          selector: pendingCommand.selector,
          text: pendingCommand.text,
          value: pendingCommand.value,
          direction: pendingCommand.direction,
          amount: pendingCommand.amount,
          key: pendingCommand.key,
          noErrors: pendingCommand.noErrors,
        },
        '*'
      );
    };
    timer = window.setTimeout(trySend, 180);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [pendingCommand, state.mode, onCommandResult]);

  const runGoogleSearch = async (query: string) => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 8 }),
      });
      const data = (await res.json()) as { results?: SearchResult[]; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setResults(data.results || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const loadReaderUrl = async (url: string) => {
    setReaderLoading(true);
    setReaderError(null);
    setPageViewMode('page');
    try {
      const res = await fetch('/api/browse-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json()) as {
        title?: string;
        url?: string;
        text?: string;
        html?: string;
        isHtml?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const resolvedUrl = data.url || url;
      const resolvedTitle = data.title || getHostname(resolvedUrl);
      setReaderData({
        title: resolvedTitle,
        url: resolvedUrl,
        text: data.text || '(No readable text extracted.)',
        html: data.html || '',
        isHtml: Boolean(data.isHtml),
      });
      setAddressInput(resolvedUrl);
      setTabStore((prev) => ({
        ...prev,
        tabs: prev.tabs.map((t) =>
          t.id === prev.activeTabId ? { ...t, title: resolvedTitle } : t
        ),
      }));
      setHistoryEntries((prev) =>
        prev.map((h) =>
          normalizeUrl(h.url) === normalizeUrl(url) ? { ...h, title: resolvedTitle } : h
        )
      );
    } catch (err) {
      setReaderError(err instanceof Error ? err.message : 'Unable to open page.');
    } finally {
      setReaderLoading(false);
    }
  };

  const submitAddressOrQuery = (rawInput: string) => {
    const raw = rawInput.trim();
    if (!raw) return;

    if (raw.startsWith('local://') || raw.startsWith('/workspace/')) {
      const path = raw.replace(/^local:\/\//, '');
      navigate({ mode: 'app', address: `local://${path}`, searchQuery: '', localPath: path });
      onLogAction('open_app', path);
      return;
    }

    const candidateUrl = /^https?:\/\//i.test(raw)
      ? raw
      : /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(raw) && !raw.includes(' ')
      ? `https://${raw}`
      : '';

    if (candidateUrl) {
      const gIntent = parseGoogleIntent(candidateUrl);
      if (gIntent?.type === 'home') {
        navigate({
          mode: 'google',
          address: 'https://www.google.com',
          searchQuery: '',
          localPath: state.localPath,
        });
        onLogAction('google_home', 'https://www.google.com');
        return;
      }
      if (gIntent?.type === 'search') {
        navigate({
          mode: 'google',
          address: `https://www.google.com/search?q=${encodeURIComponent(gIntent.query)}`,
          searchQuery: gIntent.query,
          localPath: state.localPath,
        });
        onLogAction('google_search', gIntent.query);
        return;
      }
      navigate({
        mode: 'reader',
        address: candidateUrl,
        searchQuery: '',
        localPath: state.localPath,
      });
      onLogAction('navigate', candidateUrl);
      return;
    }

    navigate({
      mode: 'google',
      address: `https://www.google.com/search?q=${encodeURIComponent(raw)}`,
      searchQuery: raw,
      localPath: state.localPath,
    });
    onLogAction('google_search', raw);
  };

  const handleBack = () => {
    if (!activeTab || activeTab.histIdx <= 0) return;
    const nextIdx = activeTab.histIdx - 1;
    const nextState = activeTab.history[nextIdx];
    lastEmittedRef.current = nextState;
    setTabStore((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) =>
        t.id === prev.activeTabId
          ? { ...t, ...nextState, title: deriveTabTitle(nextState), histIdx: nextIdx }
          : t
      ),
    }));
    onChangeState(nextState);
  };

  const handleForward = () => {
    if (!activeTab || activeTab.histIdx >= activeTab.history.length - 1) return;
    const nextIdx = activeTab.histIdx + 1;
    const nextState = activeTab.history[nextIdx];
    lastEmittedRef.current = nextState;
    setTabStore((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) =>
        t.id === prev.activeTabId
          ? { ...t, ...nextState, title: deriveTabTitle(nextState), histIdx: nextIdx }
          : t
      ),
    }));
    onChangeState(nextState);
  };

  const handleReload = () => {
    if (state.mode === 'google' && state.searchQuery) void runGoogleSearch(state.searchQuery);
    else if (state.mode === 'reader' && /^https?:\/\//i.test(state.address))
      void loadReaderUrl(state.address);
    else setReloadNonce((n) => n + 1);
  };

  const handleGoHome = () => {
    navigate({
      mode: 'google',
      address: 'https://www.google.com',
      searchQuery: '',
      localPath: state.localPath,
    });
    setResults([]);
    setSearchInput('');
  };

  const openLibraryUrl = (
    url: string,
    opts?: { newTab?: boolean; isSearch?: boolean; query?: string }
  ) => {
    const next: BrowserState = opts?.isSearch
      ? {
          mode: 'google',
          address: url,
          searchQuery: opts.query || '',
          localPath: state.localPath,
        }
      : {
          mode: 'reader',
          address: url,
          searchQuery: '',
          localPath: state.localPath,
        };
    if (opts?.newTab) {
      openInNewTab(next, opts?.query || getHostname(url));
    } else {
      navigate(next, opts?.query || getHostname(url));
    }
    onLogAction(opts?.isSearch ? 'google_search' : 'open_url', opts?.query || url);
  };

  // Bookmarks helpers
  const canBookmark =
    (state.mode === 'reader' && /^https?:\/\//i.test(state.address)) ||
    (state.mode === 'google' && Boolean(state.searchQuery.trim()));
  const activeBookmarkUrl = readerData?.url && state.mode === 'reader' ? readerData.url : state.address;
  const activeBookmark = useMemo(
    () => bookmarks.find((b) => normalizeUrl(b.url) === normalizeUrl(activeBookmarkUrl)),
    [bookmarks, activeBookmarkUrl]
  );

  const toggleActiveBookmark = () => {
    if (!canBookmark) return;
    if (activeBookmark) {
      setBookmarks((prev) => prev.filter((b) => b.id !== activeBookmark.id));
      return;
    }
    const title =
      state.mode === 'reader'
        ? readerData?.title || getHostname(activeBookmarkUrl)
        : state.searchQuery.trim();
    const bm: BrowserBookmark = {
      id: makeId('bm'),
      title,
      url: activeBookmarkUrl,
      hostname: state.mode === 'google' ? 'Search' : getHostname(activeBookmarkUrl),
      createdAt: Date.now(),
    };
    setBookmarks((prev) => [bm, ...prev]);
  };

  const adjustReaderSize = (delta: -1 | 1) => {
    setReaderPrefs((prev) => {
      const idx = READER_SIZE_ORDER.indexOf(prev.fontSize);
      const nextIdx = Math.min(READER_SIZE_ORDER.length - 1, Math.max(0, idx + delta));
      return { ...prev, fontSize: READER_SIZE_ORDER[nextIdx] };
    });
  };

  const isLoading = searching || readerLoading;
  const canGoBack = Boolean(activeTab && activeTab.histIdx > 0);
  const canGoForward = Boolean(activeTab && activeTab.histIdx < activeTab.history.length - 1);

  const activeHtmlRaw = vfs[state.localPath]?.content ?? '';
  const instrumentedHtml = useMemo(() => {
    if (!activeHtmlRaw) return '';
    if (activeHtmlRaw.includes('</body>')) {
      return activeHtmlRaw.replace('</body>', `${TEST_BRIDGE_SCRIPT}</body>`);
    }
    return activeHtmlRaw + TEST_BRIDGE_SCRIPT;
  }, [activeHtmlRaw]);

  const viewportWidth =
    viewport === 'mobile' ? '390px' : viewport === 'tablet' ? '768px' : '100%';
  const googleExternalUrl = state.searchQuery
    ? `https://www.google.com/search?q=${encodeURIComponent(state.searchQuery)}`
    : 'https://www.google.com';

  const isStartPage = state.mode === 'google' && !state.searchQuery.trim() && results.length === 0 && !searching;
  const compactLabel = getCompactDisplayAddress(state);

  const readerFontSizeMeta = READER_FONT_SIZES[readerPrefs.fontSize];

  return (
    <div className="relative h-full flex flex-col min-h-0 bg-white dark:bg-black text-[#0D0D0D] dark:text-[#ECECEC]">
      {/* ================= DESKTOP TOP PILL CHROME ================= */}
      <div className="hidden sm:flex px-3 lg:px-4 py-2.5 border-b border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-black items-center gap-2 shrink-0">
        {/* Back / Forward / Reload / Home */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleBack}
            disabled={!canGoBack}
            title="Back"
            aria-label="Back"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] disabled:opacity-25"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={!canGoForward}
            title="Forward"
            aria-label="Forward"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] disabled:opacity-25"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleReload}
            title="Reload"
            aria-label="Reload"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleGoHome}
            title="Start page"
            aria-label="Start page"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white"
          >
            <Home className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Centered Rounded Address Pill */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitAddressOrQuery(addressInput);
          }}
          className="relative flex-1 min-w-[160px] max-w-2xl mx-auto"
        >
          <div className="relative h-9 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] flex items-center pl-3.5 pr-1.5 gap-2 overflow-hidden focus-within:ring-1 focus-within:ring-black/25 dark:focus-within:ring-white/25 transition-shadow">
            {isLoading && (
              <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden">
                <div className="w-full h-full bg-[#0D0D0D] dark:bg-white oj-browser-progress" />
              </div>
            )}
            {state.mode === 'reader' && /^https:/i.test(state.address) ? (
              <Lock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            ) : state.mode === 'app' ? (
              <Code2 className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            ) : (
              <Search className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            )}
            <input
              type="text"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder="Search or enter website…"
              className="flex-1 min-w-0 bg-transparent text-[13px] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-neutral-500 focus:outline-none"
            />
            {state.mode === 'reader' && (
              <button
                type="button"
                onClick={() => setPageViewMode((m) => (m === 'page' ? 'reader' : 'page'))}
                title={pageViewMode === 'reader' ? 'Switch to live page' : 'Switch to Reader view'}
                aria-label={pageViewMode === 'reader' ? 'Live page' : 'Reader view'}
                className={`h-6 px-2 rounded-full text-[11px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
                  pageViewMode === 'reader'
                    ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                    : 'text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <BookOpen className="w-3 h-3" />
                <span className="hidden md:inline">Reader</span>
              </button>
            )}
            {canBookmark && (
              <button
                type="button"
                onClick={toggleActiveBookmark}
                title={activeBookmark ? 'Remove bookmark' : 'Save bookmark'}
                aria-label={activeBookmark ? 'Remove bookmark' : 'Save bookmark'}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
              >
                <Star
                  className={`w-3.5 h-3.5 ${activeBookmark ? 'fill-current text-[#0D0D0D] dark:text-white' : ''}`}
                />
              </button>
            )}
          </div>
        </form>

        {/* Right Controls: Mode, Tabs, Library, Resize/Split */}
        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden xl:inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E]">
            <button
              type="button"
              onClick={handleGoHome}
              className={`px-2.5 py-1 text-[11.5px] rounded-full transition-colors whitespace-nowrap ${
                state.mode !== 'app'
                  ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white font-medium shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Web
            </button>
            <button
              type="button"
              onClick={() => {
                const target = state.localPath || htmlFiles[0] || '/workspace/preview.html';
                navigate({
                  mode: 'app',
                  address: `local://${target}`,
                  searchQuery: '',
                  localPath: target,
                });
              }}
              className={`px-2.5 py-1 text-[11.5px] rounded-full transition-colors whitespace-nowrap ${
                state.mode === 'app'
                  ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white font-medium shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              App
            </button>
          </div>

          <button
            type="button"
            onClick={() => setLibraryOpen('bookmarks')}
            title="Bookmarks & History"
            aria-label="Bookmarks and History"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white"
          >
            <Bookmark className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setTabSwitcherOpen(true)}
            title="Tabs"
            aria-label={`Open tabs switcher (${tabs.length} open)`}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
          >
            <span className="w-[18px] h-[18px] rounded-[5px] border-[1.5px] border-current text-[10px] font-semibold tabular-nums inline-flex items-center justify-center leading-none">
              {tabs.length}
            </span>
          </button>

          {/* Split pane size/dock popover */}
          {!isFullView && onChangeSplit && (
            <div className="relative" data-browser-popover="true">
              <button
                type="button"
                onClick={() => setShowResizeMenu((v) => !v)}
                title="Resize & dock"
                aria-label="Resize and dock browser"
                className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors ${
                  showResizeMenu
                    ? 'bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              {showResizeMenu && (
                <div className="oj-pop-enter origin-top-right absolute right-0 top-full mt-2 z-40 w-64 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-xl p-3.5 space-y-3.5">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#0D0D0D] dark:text-white">Browser size</span>
                      <span className="font-mono tabular-nums text-neutral-500">{splitPercent}%</span>
                    </div>
                    <input
                      type="range"
                      min={18}
                      max={85}
                      step={1}
                      value={splitPercent}
                      onChange={(e) => onChangeSplit({ percent: Number(e.target.value) })}
                      className="w-full accent-[#0D0D0D] dark:accent-white"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      {RESIZE_PRESETS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => onChangeSplit({ percent: pct })}
                          className={`py-1.5 rounded-full text-xs font-medium tabular-nums transition-colors ${
                            Math.abs(splitPercent - pct) <= 2
                              ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                              : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#EAEAEA] dark:hover:bg-[#3A3A3C]'
                          }`}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-black/[0.08] dark:border-white/[0.09] space-y-2">
                    <div className="text-xs font-medium text-[#0D0D0D] dark:text-white">Position</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        ['left', PanelLeft, 'Left'],
                        ['right', PanelRight, 'Right'],
                        ['bottom', PanelBottom, 'Bottom'],
                      ] as const).map(([side, Icon, label]) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() => onChangeSplit({ side })}
                          className={`py-1.5 px-2 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                            splitSide === side
                              ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                              : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-[#ECECEC]'
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {!showActionLog && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowActionLog(true);
                        setShowResizeMenu(false);
                      }}
                      className="w-full py-2 rounded-full bg-[#F4F4F4] dark:bg-[#2C2C2E] text-xs font-medium text-[#0D0D0D] dark:text-white inline-flex items-center justify-center gap-1.5"
                    >
                      <MousePointerClick className="w-3.5 h-3.5" />
                      Show test actions
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {onToggleFullView && (
            <button
              type="button"
              onClick={onToggleFullView}
              title={isFullView ? 'Return to split screen' : 'Expand full width'}
              aria-label={isFullView ? 'Exit full width' : 'Expand full width'}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white"
            >
              {isFullView ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}
          {!isFullView && onCloseSplit && (
            <button
              type="button"
              onClick={onCloseSplit}
              title="Close browser pane"
              aria-label="Close browser pane"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* ================= MAIN VIEWPORT CANVAS ================= */}
      <div
        className={`flex-1 flex flex-col min-h-0 overflow-hidden ${
          isFullView ? 'lg:flex-row' : ''
        }`}
      >
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-white dark:bg-black">
          {/* ---------- Start Page & Live Search Results ---------- */}
          {state.mode === 'google' && (
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-24 sm:pb-10">
              <div className="max-w-2xl mx-auto">
                {isStartPage ? (
                  <div className="pt-8 sm:pt-14 pb-6 space-y-8 oj-view-enter">
                    <div className="text-center space-y-2">
                      <h1 className="text-[28px] sm:text-[36px] font-semibold tracking-tight text-[#0D0D0D] dark:text-white">
                        Search the web
                      </h1>
                      <p className="text-[13.5px] text-neutral-500 dark:text-neutral-400">
                        Open live pages, read cleanly, or switch between tabs.
                      </p>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        submitAddressOrQuery(searchInput);
                      }}
                      className="max-w-xl mx-auto"
                    >
                      <div className="h-12 sm:h-[52px] rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] flex items-center pl-4 pr-1.5 gap-2.5 focus-within:ring-1 focus-within:ring-black/25 dark:focus-within:ring-white/25 transition-shadow">
                        <Search className="w-4 h-4 text-neutral-500 shrink-0" />
                        <input
                          type="text"
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          placeholder="Search or enter website…"
                          className="flex-1 min-w-0 bg-transparent text-[15px] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-neutral-500 focus:outline-none"
                        />
                        {searchInput && (
                          <button
                            type="button"
                            onClick={() => setSearchInput('')}
                            aria-label="Clear search"
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="submit"
                          aria-label="Search"
                          className="w-9 h-9 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center shrink-0 hover:opacity-90"
                        >
                          <ArrowUp className="w-4 h-4 stroke-[2.2]" />
                        </button>
                      </div>
                    </form>

                    {/* Favorites / Bookmarks Grid */}
                    <section className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                          Favorites
                        </h2>
                        <button
                          type="button"
                          onClick={() => setLibraryOpen('bookmarks')}
                          className="text-xs text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                        >
                          Manage
                        </button>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {bookmarks.slice(0, 5).map((bm) => (
                          <button
                            key={bm.id}
                            type="button"
                            onClick={() => {
                              navigate({
                                mode: 'reader',
                                address: bm.url,
                                searchQuery: '',
                                localPath: state.localPath,
                              });
                              onLogAction('open_url', bm.url);
                            }}
                            className="group flex flex-col items-center gap-2 p-2.5 rounded-2xl hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors min-h-[82px]"
                          >
                            <div className="w-11 h-11 rounded-2xl bg-[#F4F4F4] dark:bg-[#1C1C1E] group-hover:bg-[#EAEAEA] dark:group-hover:bg-[#2C2C2E] inline-flex items-center justify-center transition-colors">
                              <SiteFavicon hostname={bm.hostname} size="md" />
                            </div>
                            <span className="text-[12px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate w-full text-center">
                              {bm.title}
                            </span>
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            const target =
                              state.localPath || htmlFiles[0] || '/workspace/preview.html';
                            navigate({
                              mode: 'app',
                              address: `local://${target}`,
                              searchQuery: '',
                              localPath: target,
                            });
                            onLogAction('open_app', target);
                          }}
                          className="group flex flex-col items-center gap-2 p-2.5 rounded-2xl hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] transition-colors min-h-[82px]"
                        >
                          <div className="w-11 h-11 rounded-2xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center">
                            <Code2 className="w-5 h-5" />
                          </div>
                          <span className="text-[12px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate w-full text-center">
                            App Tester
                          </span>
                        </button>
                      </div>
                    </section>

                    {/* Recent History Strip */}
                    {historyEntries.length > 0 && (
                      <section className="space-y-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                        <div className="flex items-center justify-between pt-1">
                          <h2 className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                            Recent
                          </h2>
                          <button
                            type="button"
                            onClick={() => setLibraryOpen('history')}
                            className="text-xs text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                          >
                            All history
                          </button>
                        </div>
                        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                          {historyEntries.slice(0, 5).map((entry) => (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() =>
                                openLibraryUrl(entry.url, {
                                  isSearch: entry.mode === 'google',
                                  query: entry.query,
                                })
                              }
                              className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:opacity-75 transition-opacity min-h-[44px]"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {entry.mode === 'google' ? (
                                  <Search className="w-4 h-4 text-neutral-400 shrink-0" />
                                ) : (
                                  <SiteFavicon hostname={entry.hostname} size="sm" />
                                )}
                                <span className="text-[13.5px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate">
                                  {entry.title}
                                </span>
                              </div>
                              <span className="text-[11.5px] text-neutral-400 tabular-nums shrink-0">
                                {formatRelativeTime(entry.visitedAt)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                ) : (
                  /* Search Results View */
                  <div className="pt-5 sm:pt-7 space-y-5">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        submitAddressOrQuery(searchInput);
                      }}
                    >
                      <div className="h-11 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] flex items-center pl-4 pr-1.5 gap-2 focus-within:ring-1 focus-within:ring-black/25 dark:focus-within:ring-white/25">
                        <Search className="w-4 h-4 text-neutral-500 shrink-0" />
                        <input
                          type="text"
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          placeholder="Search the web…"
                          className="flex-1 min-w-0 bg-transparent text-[14.5px] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-neutral-500 focus:outline-none"
                        />
                        {searchInput && (
                          <button
                            type="button"
                            onClick={() => setSearchInput('')}
                            aria-label="Clear search"
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={searching}
                          aria-label="Search"
                          className="h-8 px-3.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium shrink-0 disabled:opacity-60"
                        >
                          {searching ? '…' : 'Search'}
                        </button>
                      </div>
                    </form>

                    {searchError && (
                      <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 bg-[#F9F9F9] dark:bg-[#141414] flex flex-wrap items-center justify-between gap-3 text-xs">
                        <span className="text-rose-700 dark:text-rose-300">{searchError}</span>
                        <button
                          type="button"
                          onClick={() => void runGoogleSearch(state.searchQuery)}
                          className="px-3 py-1.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] font-medium"
                        >
                          Retry
                        </button>
                      </div>
                    )}

                    {searching ? (
                      <div className="space-y-6 py-2" aria-label="Loading search results">
                        {[0, 1, 2, 3].map((idx) => (
                          <div key={idx} className="space-y-2 animate-pulse">
                            <div className="h-3 w-32 rounded-full bg-[#EFEFEF] dark:bg-[#1F1F22]" />
                            <div className="h-4 w-3/4 rounded-full bg-[#E5E5E5] dark:bg-[#262629]" />
                            <div className="h-3 w-full rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E]" />
                          </div>
                        ))}
                      </div>
                    ) : results.length > 0 ? (
                      <div className="divide-y divide-black/[0.07] dark:divide-white/[0.08]">
                        {results.map((r) => {
                          const host = getHostname(r.url);
                          const saved = bookmarks.some(
                            (b) => normalizeUrl(b.url) === normalizeUrl(r.url)
                          );
                          return (
                            <article key={r.url} className="py-4 first:pt-1 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0 text-[12px] text-neutral-500 dark:text-neutral-400">
                                  <SiteFavicon hostname={host} size="sm" />
                                  <span className="font-medium text-[#0D0D0D] dark:text-[#CCCCCC] truncate">
                                    {host}
                                  </span>
                                </div>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (saved) {
                                        setBookmarks((prev) =>
                                          prev.filter(
                                            (b) => normalizeUrl(b.url) !== normalizeUrl(r.url)
                                          )
                                        );
                                      } else {
                                        setBookmarks((prev) => [
                                          {
                                            id: makeId('bm'),
                                            title: r.title,
                                            url: r.url,
                                            hostname: host,
                                            createdAt: Date.now(),
                                          },
                                          ...prev,
                                        ]);
                                      }
                                    }}
                                    title={saved ? 'Remove bookmark' : 'Bookmark result'}
                                    aria-label={saved ? 'Remove bookmark' : 'Bookmark result'}
                                    className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
                                  >
                                    <Star className={`w-3.5 h-3.5 ${saved ? 'fill-current text-[#0D0D0D] dark:text-white' : ''}`} />
                                  </button>
                                  <a
                                    href={r.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Open externally"
                                    aria-label="Open externally"
                                    className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  navigate(
                                    {
                                      mode: 'reader',
                                      address: r.url,
                                      searchQuery: state.searchQuery,
                                      localPath: state.localPath,
                                    },
                                    r.title
                                  );
                                  onLogAction('open_url', r.url);
                                }}
                                className="block text-left text-[15.5px] font-semibold leading-snug text-[#0D0D0D] dark:text-white hover:underline underline-offset-2"
                              >
                                {r.title}
                              </button>

                              {r.snippet && (
                                <p className="text-[13.5px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                                  {r.snippet}
                                </p>
                              )}
                            </article>
                          );
                        })}

                        <div className="pt-5 flex justify-center">
                          <a
                            href={googleExternalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[40px] px-4 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E] text-xs font-medium text-[#0D0D0D] dark:text-[#ECECEC] inline-flex items-center gap-1.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            View on Google.com
                          </a>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ---------- Live Web Page & Enhanced Reader Mode ---------- */}
          {state.mode === 'reader' && (
            <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-black">
              {/* Compact Reader / Page sub-bar */}
              <div className="px-3 sm:px-4 py-1.5 border-b border-black/[0.07] dark:border-white/[0.08] bg-[#FAFAFA] dark:bg-[#0D0D0D] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0 flex items-center gap-2">
                  <SiteFavicon hostname={getHostname(readerData?.url || state.address)} size="sm" />
                  <span className="text-xs font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate">
                    {readerLoading
                      ? `Opening ${getHostname(state.address)}…`
                      : readerData?.title || getHostname(state.address)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {pageViewMode === 'reader' && readerData && (
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[#EFEFEF] dark:bg-[#1C1C1E]">
                      <button
                        type="button"
                        onClick={() => adjustReaderSize(-1)}
                        disabled={readerPrefs.fontSize === 'sm'}
                        title="Smaller text"
                        aria-label="Smaller text"
                        className="px-2 py-1 text-[11px] font-medium rounded-full text-[#0D0D0D] dark:text-white hover:bg-white dark:hover:bg-[#2C2C2E] disabled:opacity-30"
                      >
                        A-
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustReaderSize(1)}
                        disabled={readerPrefs.fontSize === 'xl'}
                        title="Larger text"
                        aria-label="Larger text"
                        className="px-2 py-1 text-[11px] font-medium rounded-full text-[#0D0D0D] dark:text-white hover:bg-white dark:hover:bg-[#2C2C2E] disabled:opacity-30"
                      >
                        A+
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setReaderPrefs((p) => ({
                            ...p,
                            fontFamily: p.fontFamily === 'serif' ? 'sans' : 'serif',
                          }))
                        }
                        title="Toggle serif or sans font"
                        aria-label="Toggle Reader font family"
                        className="px-2 py-1 text-[11px] font-medium rounded-full bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm"
                      >
                        {readerPrefs.fontFamily === 'serif' ? 'Serif' : 'Sans'}
                      </button>
                    </div>
                  )}

                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[#EFEFEF] dark:bg-[#1C1C1E]">
                    <button
                      type="button"
                      onClick={() => setPageViewMode('page')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors ${
                        pageViewMode === 'page'
                          ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <Globe className="w-3 h-3" />
                      <span className="hidden xs:inline sm:inline">Page</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPageViewMode('reader')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors ${
                        pageViewMode === 'reader'
                          ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <BookOpen className="w-3 h-3" />
                      <span className="hidden xs:inline sm:inline">Reader</span>
                    </button>
                  </div>

                  <a
                    href={readerData?.url || state.address}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open externally"
                    aria-label="Open in external tab"
                    className="w-7 h-7 rounded-full inline-flex items-center justify-center text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF] dark:hover:bg-[#1C1C1E]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              {readerLoading ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6">
                  <div className="w-32 h-1 rounded-full bg-[#EFEFEF] dark:bg-[#1C1C1E] overflow-hidden">
                    <div className="w-full h-full bg-[#0D0D0D] dark:bg-white oj-browser-progress" />
                  </div>
                  <p className="text-xs text-neutral-500">Loading {getHostname(state.address)}…</p>
                </div>
              ) : readerError ? (
                <div className="flex-1 p-6 flex items-center justify-center">
                  <div className="max-w-md w-full p-5 rounded-3xl border border-black/10 dark:border-white/10 bg-[#FAFAFA] dark:bg-[#121212] space-y-4">
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                        Couldn&apos;t open this page
                      </h2>
                      <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                        {readerError}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void loadReaderUrl(state.address)}
                        className="min-h-[38px] px-4 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium"
                      >
                        Try again
                      </button>
                      <a
                        href={state.address}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-4 rounded-full bg-[#EFEFEF] dark:bg-[#242426] text-[#0D0D0D] dark:text-white text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open externally
                      </a>
                    </div>
                  </div>
                </div>
              ) : readerData ? (
                pageViewMode === 'page' && readerData.html ? (
                  <iframe
                    key={`${readerData.url}_${reloadNonce}`}
                    ref={pageIframeRef}
                    title={readerData.title || readerData.url}
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                    srcDoc={readerData.html}
                    className="flex-1 w-full h-full border-0 bg-white pb-16 sm:pb-0"
                  />
                ) : (
                  <div className="flex-1 overflow-y-auto px-5 sm:px-10 py-8 pb-28 sm:pb-12 bg-white dark:bg-black">
                    <article
                      className={`max-w-[660px] mx-auto space-y-6 ${
                        readerPrefs.fontFamily === 'serif' ? 'font-serif' : 'font-sans'
                      }`}
                    >
                      <header className="pb-5 border-b border-black/[0.08] dark:border-white/[0.1] space-y-2">
                        <div className="text-xs font-sans text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5 flex-wrap">
                          <span>{getHostname(readerData.url)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {estimateReadingMinutes(readerData.text)} min read
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{readerFontSizeMeta.label} text</span>
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight leading-tight text-[#0D0D0D] dark:text-white">
                          {readerData.title}
                        </h1>
                      </header>
                      <div
                        className={`whitespace-pre-wrap text-[#1A1A1A] dark:text-[#E8E8E8] ${readerFontSizeMeta.className}`}
                      >
                        {readerData.text}
                      </div>
                    </article>
                  </div>
                )
              ) : null}
            </div>
          )}

          {/* ---------- Local App Tester Viewport ---------- */}
          {state.mode === 'app' && (
            <div className="flex-1 flex flex-col min-h-0 bg-[#F4F4F4] dark:bg-[#0B0B0B]">
              <div className="px-3 sm:px-4 py-2 border-b border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-black flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Code2 className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  <select
                    value={state.localPath}
                    onChange={(e) =>
                      navigate({
                        mode: 'app',
                        address: `local://${e.target.value}`,
                        searchQuery: '',
                        localPath: e.target.value,
                      })
                    }
                    className="px-3 py-1.5 rounded-full border border-black/10 dark:border-white/10 bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs font-mono text-[#0D0D0D] dark:text-[#ECECEC] max-w-[200px]"
                  >
                    {htmlFiles.length ? (
                      htmlFiles.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))
                    ) : (
                      <option value="/workspace/preview.html">/workspace/preview.html</option>
                    )}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const win = iframeRef.current?.contentWindow;
                      if (!win) return;
                      win.postMessage(
                        { __ojBridge: true, requestId: `manual_${Date.now()}`, type: 'inspect' },
                        '*'
                      );
                      onLogAction('manual_inspect', state.localPath);
                    }}
                    className="px-3 py-1.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium whitespace-nowrap hover:opacity-90"
                  >
                    Inspect app
                  </button>
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E]">
                    {([
                      ['desktop', Monitor, 'Desktop'],
                      ['tablet', Tablet, 'Tablet'],
                      ['mobile', Smartphone, 'Mobile'],
                    ] as const).map(([key, Icon, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setViewport(key)}
                        title={label}
                        aria-label={label}
                        className={`p-1.5 rounded-full transition-colors ${
                          viewport === key
                            ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                            : 'text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-auto flex justify-center p-3 pb-24 sm:pb-3">
                {activeHtmlRaw ? (
                  <iframe
                    key={`${state.localPath}_${reloadNonce}`}
                    ref={iframeRef}
                    title={`Test stage ${state.localPath}`}
                    sandbox="allow-scripts"
                    srcDoc={instrumentedHtml}
                    style={{ width: viewportWidth, maxWidth: '100%' }}
                    className="h-full min-h-[380px] bg-white rounded-2xl border border-black/10 dark:border-white/10 shadow-sm"
                  />
                ) : (
                  <div className="flex items-center justify-center text-sm text-neutral-500">
                    File not found: {state.localPath}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ---------- Collapsible Monochrome Test Actions Log ---------- */}
        {showActionLog && (
          <aside
            className={`bg-white dark:bg-[#0A0A0A] flex flex-col shrink-0 border-t border-black/[0.08] dark:border-white/[0.09] ${
              isFullView
                ? 'w-full lg:w-72 lg:border-t-0 lg:border-l max-h-48 lg:max-h-none'
                : 'w-full max-h-36'
            }`}
          >
            <div className="px-4 py-2.5 border-b border-black/[0.07] dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0D0D0D] dark:text-white">
                <MousePointerClick className="w-3.5 h-3.5 text-neutral-500" />
                Test actions
              </div>
              <div className="flex items-center gap-1">
                {actionLog.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearLog}
                    className="p-1 rounded-full text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
                    title="Clear action log"
                    aria-label="Clear action log"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowActionLog(false)}
                  className="p-1 rounded-full text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
                  title="Hide test actions"
                  aria-label="Hide test actions"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2 text-xs">
              {actionLog.length === 0 ? (
                <p className="text-neutral-500 leading-relaxed">
                  Open a site or test an app in <code className="font-mono">/workspace</code>. Live
                  browser actions appear here.
                </p>
              ) : (
                actionLog.map((entry) => (
                  <div
                    key={entry.id}
                    className="pb-2 border-b border-black/[0.06] dark:border-white/[0.07] last:border-b-0 space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-mono font-medium ${
                          entry.status === 'error'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-[#0D0D0D] dark:text-white'
                        }`}
                      >
                        {entry.action}
                      </span>
                      <span className="text-[10.5px] text-neutral-400 tabular-nums">
                        {new Date(entry.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500 break-words">
                      {entry.detail}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ================= MOBILE FLOATING BOTTOM PILL CHROME (iOS Safari vibe) ================= */}
      <div className="sm:hidden pointer-events-none absolute inset-x-0 bottom-0 z-30 px-3 pt-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-white/95 via-white/75 to-transparent dark:from-black/95 dark:via-black/75">
        {/* Popover menu above bottom pill */}
        {mobileMoreOpen && (
          <div
            data-browser-popover="true"
            className="pointer-events-auto oj-pop-enter origin-bottom-right ml-auto mb-2.5 w-64 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-2xl p-1.5 space-y-0.5 text-sm"
          >
            {canBookmark && (
              <button
                type="button"
                onClick={() => {
                  toggleActiveBookmark();
                  setMobileMoreOpen(false);
                }}
                className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
              >
                <Star className={`w-4 h-4 ${activeBookmark ? 'fill-current' : 'text-neutral-500'}`} />
                {activeBookmark ? 'Remove bookmark' : 'Add bookmark'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                setLibraryOpen('bookmarks');
              }}
              className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
            >
              <Bookmark className="w-4 h-4 text-neutral-500" />
              Bookmarks
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                setLibraryOpen('history');
              }}
              className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
            >
              <Clock className="w-4 h-4 text-neutral-500" />
              History
            </button>
            <button
              type="button"
              onClick={() => {
                handleNewTab();
                setMobileMoreOpen(false);
              }}
              className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
            >
              <Plus className="w-4 h-4 text-neutral-500" />
              New tab
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                const target = state.localPath || htmlFiles[0] || '/workspace/preview.html';
                navigate(
                  state.mode === 'app'
                    ? {
                        mode: 'google',
                        address: 'https://www.google.com',
                        searchQuery: '',
                        localPath: state.localPath,
                      }
                    : {
                        mode: 'app',
                        address: `local://${target}`,
                        searchQuery: '',
                        localPath: target,
                      }
                );
              }}
              className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
            >
              <Code2 className="w-4 h-4 text-neutral-500" />
              {state.mode === 'app' ? 'Back to Web' : 'App Tester'}
            </button>

            {!isFullView && onChangeSplit && (
              <div className="px-3 py-2.5 border-t border-black/[0.08] dark:border-white/[0.09] space-y-2">
                <div className="flex items-center justify-between text-xs text-neutral-500">
                  <span>Browser height</span>
                  <span className="font-mono tabular-nums text-[#0D0D0D] dark:text-white">
                    {splitPercent}%
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {RESIZE_PRESETS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => onChangeSplit({ percent: pct })}
                      className={`py-1.5 rounded-full text-xs font-medium tabular-nums ${
                        Math.abs(splitPercent - pct) <= 2
                          ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                          : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(onToggleFullView || (!isFullView && onCloseSplit)) && (
              <div className="pt-1 border-t border-black/[0.08] dark:border-white/[0.09] flex items-center gap-1">
                {onToggleFullView && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      onToggleFullView();
                    }}
                    className="flex-1 min-h-[42px] px-3 rounded-xl flex items-center justify-center gap-2 text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
                  >
                    {isFullView ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    {isFullView ? 'Split' : 'Expand'}
                  </button>
                )}
                {!isFullView && onCloseSplit && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      onCloseSplit();
                    }}
                    className="flex-1 min-h-[42px] px-3 rounded-xl flex items-center justify-center gap-2 text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]"
                  >
                    <X className="w-3.5 h-3.5" />
                    Close
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Bottom Safari-style Pill Bar */}
        <div className="pointer-events-auto h-[52px] rounded-full bg-[#F4F4F4]/95 dark:bg-[#1C1C1E]/95 backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] shadow-lg flex items-center px-1 gap-0.5 overflow-hidden relative">
          {isLoading && (
            <div className="absolute inset-x-4 top-0 h-[2px] overflow-hidden rounded-full">
              <div className="w-full h-full bg-[#0D0D0D] dark:bg-white oj-browser-progress" />
            </div>
          )}

          <button
            type="button"
            onClick={handleBack}
            disabled={!canGoBack}
            aria-label="Back"
            className="w-11 h-11 rounded-full inline-flex items-center justify-center text-[#0D0D0D] dark:text-white disabled:opacity-25 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setAddressInput(state.mode === 'google' && !state.searchQuery ? '' : state.address);
              setMobileAddressOpen(true);
              window.requestAnimationFrame(() => mobileAddressInputRef.current?.focus());
            }}
            className="flex-1 min-w-0 h-10 px-2 rounded-full flex items-center justify-center gap-1.5 text-[14px] font-medium text-[#0D0D0D] dark:text-white hover:bg-black/5 dark:hover:bg-white/10"
          >
            {state.mode === 'reader' && /^https:/i.test(state.address) ? (
              <Lock className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
            ) : state.mode === 'app' ? (
              <Code2 className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
            ) : (
              <Search className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
            )}
            <span className="truncate">{compactLabel}</span>
          </button>

          <button
            type="button"
            onClick={handleReload}
            aria-label="Reload"
            className="w-10 h-11 rounded-full inline-flex items-center justify-center text-neutral-600 dark:text-neutral-300 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setTabSwitcherOpen(true)}
            aria-label={`Tabs (${tabs.length})`}
            className="w-10 h-11 rounded-full inline-flex items-center justify-center text-[#0D0D0D] dark:text-white shrink-0"
          >
            <span className="w-[20px] h-[20px] rounded-[6px] border-[1.75px] border-current text-[11px] font-semibold tabular-nums inline-flex items-center justify-center leading-none">
              {tabs.length}
            </span>
          </button>

          <button
            type="button"
            data-browser-popover="true"
            onClick={() => setMobileMoreOpen((v) => !v)}
            aria-label="More browser options"
            className="w-11 h-11 rounded-full inline-flex items-center justify-center text-[#0D0D0D] dark:text-white shrink-0"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* ================= MOBILE EXPANDED ADDRESS INPUT OVERLAY ================= */}
      {mobileAddressOpen && (
        <div
          className="sm:hidden fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex flex-col justify-start pt-[max(0.75rem,env(safe-area-inset-top))] px-3 oj-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileAddressOpen(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitAddressOrQuery(addressInput);
            }}
            className="oj-pop-enter rounded-3xl bg-white dark:bg-[#141414] border border-black/10 dark:border-white/10 shadow-2xl p-2 flex items-center gap-2"
          >
            <Search className="w-4 h-4 text-neutral-500 ml-2.5 shrink-0" />
            <input
              ref={mobileAddressInputRef}
              type="text"
              autoFocus
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder="Search or enter website…"
              className="flex-1 min-w-0 py-2.5 bg-transparent text-[16px] text-[#0D0D0D] dark:text-white placeholder:text-neutral-500 focus:outline-none"
            />
            {addressInput && (
              <button
                type="button"
                onClick={() => setAddressInput('')}
                aria-label="Clear"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-neutral-400"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="submit"
              className="h-10 px-4 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-sm font-medium shrink-0"
            >
              Go
            </button>
          </form>
        </div>
      )}

      {/* ================= TAB SWITCHER SHEET ================= */}
      {tabSwitcherOpen && (
        <BrowserTabSwitcher
          tabs={tabs}
          activeTabId={tabStore.activeTabId}
          onSelectTab={handleSelectTab}
          onNewTab={handleNewTab}
          onCloseTab={handleCloseTab}
          onCloseAllTabs={handleCloseAllTabs}
          onClose={() => setTabSwitcherOpen(false)}
        />
      )}

      {/* ================= BOOKMARKS & HISTORY SHEET ================= */}
      {libraryOpen && (
        <BrowserLibrarySheet
          initialTab={libraryOpen}
          bookmarks={bookmarks}
          history={historyEntries}
          onOpenUrl={openLibraryUrl}
          onRemoveBookmark={(id) => setBookmarks((prev) => prev.filter((b) => b.id !== id))}
          onRemoveHistory={(id) => setHistoryEntries((prev) => prev.filter((h) => h.id !== id))}
          onClearHistory={() => setHistoryEntries([])}
          onClose={() => setLibraryOpen(null)}
        />
      )}
    </div>
  );
};
