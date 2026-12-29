import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Clock,
  Code2,
  ExternalLink,
  Globe,
  Plus,
  PlusSquare,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BrowserBookmark,
  BrowserHistoryEntry,
  BrowserTab,
  formatRelativeTime,
  getHostname,
  isToday,
} from '../lib/browserStore';

interface SiteFaviconProps {
  hostname: string;
  size?: 'sm' | 'md';
  className?: string;
}

export const SiteFavicon: React.FC<SiteFaviconProps> = ({
  hostname,
  size = 'sm',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const cleanHost = hostname.trim().toLowerCase();
  const dim = size === 'md' ? 'w-5 h-5' : 'w-4 h-4';

  if (!cleanHost || !cleanHost.includes('.') || failed) {
    return (
      <Globe
        className={`${dim} text-neutral-400 dark:text-neutral-500 shrink-0 ${className}`}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanHost)}&sz=64`}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${dim} rounded-sm object-contain shrink-0 grayscale opacity-90 ${className}`}
    />
  );
};

interface BrowserTabSwitcherProps {
  tabs: BrowserTab[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onNewTab: () => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onClose: () => void;
}

export const BrowserTabSwitcher: React.FC<BrowserTabSwitcherProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onCloseAllTabs,
  onClose,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6 oj-backdrop-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="oj-pop-enter w-full sm:max-w-2xl max-h-[86dvh] bg-white dark:bg-[#0A0A0A] border-t sm:border border-black/10 dark:border-white/10 rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-black/15 dark:bg-white/20" />
        </div>

        {/* Header */}
        <div className="px-5 py-4 border-b border-black/[0.08] dark:border-white/[0.09] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[16px] font-semibold tracking-tight text-[#0D0D0D] dark:text-white">
              Tabs
            </h2>
            <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
              {tabs.length}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {tabs.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  if (!confirmClear) {
                    setConfirmClear(true);
                    return;
                  }
                  setConfirmClear(false);
                  onCloseAllTabs();
                }}
                className="min-h-[36px] px-3 rounded-full text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E] hover:text-[#0D0D0D] dark:hover:text-white whitespace-nowrap"
              >
                {confirmClear ? 'Confirm close all' : 'Close all'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tab switcher"
              className="w-9 h-9 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tab grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const isStart = tab.mode === 'google' && !tab.searchQuery;
              const sub =
                tab.mode === 'app'
                  ? tab.localPath
                  : isStart
                  ? 'Start page'
                  : tab.mode === 'google'
                  ? 'Web search'
                  : getHostname(tab.address);

              return (
                <div
                  key={tab.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onSelectTab(tab.id);
                    onClose();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTab(tab.id);
                      onClose();
                    }
                  }}
                  className={`group relative rounded-2xl p-3.5 text-left flex flex-col justify-between min-h-[126px] cursor-pointer transition-colors border ${
                    isActive
                      ? 'bg-[#F4F4F4] dark:bg-[#1C1C1E] border-[#0D0D0D] dark:border-white'
                      : 'bg-white dark:bg-[#121212] border-black/[0.08] dark:border-white/[0.1] hover:bg-[#F7F7F8] dark:hover:bg-[#1A1A1A]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="w-8 h-8 rounded-xl bg-[#EFEFEF] dark:bg-[#262629] inline-flex items-center justify-center shrink-0">
                      {tab.mode === 'app' ? (
                        <Code2 className="w-4 h-4 text-[#0D0D0D] dark:text-white" />
                      ) : tab.mode === 'google' ? (
                        <Search className="w-4 h-4 text-[#0D0D0D] dark:text-white" />
                      ) : (
                        <SiteFavicon hostname={getHostname(tab.address)} size="sm" />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.id);
                      }}
                      aria-label={`Close ${tab.title}`}
                      className="w-7 h-7 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="mt-4 min-w-0 space-y-0.5">
                    <div className="text-[13.5px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                      {tab.title || 'New Tab'}
                    </div>
                    <div className="text-[11.5px] text-neutral-500 dark:text-neutral-400 truncate">
                      {sub}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-black/[0.08] dark:border-white/[0.09] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewTab();
              onClose();
            }}
            className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-sm font-medium inline-flex items-center justify-center gap-2 hover:opacity-90"
          >
            <Plus className="w-4 h-4" />
            New tab
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white text-sm font-medium hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

interface BrowserLibrarySheetProps {
  initialTab: 'bookmarks' | 'history';
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryEntry[];
  onOpenUrl: (url: string, opts?: { newTab?: boolean; isSearch?: boolean; query?: string }) => void;
  onRemoveBookmark: (id: string) => void;
  onRemoveHistory: (id: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

export const BrowserLibrarySheet: React.FC<BrowserLibrarySheetProps> = ({
  initialTab,
  bookmarks,
  history,
  onOpenUrl,
  onRemoveBookmark,
  onRemoveHistory,
  onClearHistory,
  onClose,
}) => {
  const [tab, setTab] = useState<'bookmarks' | 'history'>(initialTab);
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const q = query.trim().toLowerCase();

  const filteredBookmarks = useMemo(() => {
    if (!q) return bookmarks;
    return bookmarks.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.url.toLowerCase().includes(q) ||
        b.hostname.toLowerCase().includes(q)
    );
  }, [bookmarks, q]);

  const filteredHistory = useMemo(() => {
    if (!q) return history;
    return history.filter(
      (h) =>
        h.title.toLowerCase().includes(q) ||
        h.url.toLowerCase().includes(q) ||
        h.hostname.toLowerCase().includes(q) ||
        (h.query || '').toLowerCase().includes(q)
    );
  }, [history, q]);

  const todayHistory = useMemo(
    () => filteredHistory.filter((h) => isToday(h.visitedAt)),
    [filteredHistory]
  );
  const earlierHistory = useMemo(
    () => filteredHistory.filter((h) => !isToday(h.visitedAt)),
    [filteredHistory]
  );

  const renderHistoryRow = (entry: BrowserHistoryEntry) => (
    <div
      key={entry.id}
      className="group py-2.5 flex items-center justify-between gap-3 border-b border-black/[0.06] dark:border-white/[0.07] last:border-b-0"
    >
      <button
        type="button"
        onClick={() => {
          onOpenUrl(entry.url, {
            isSearch: entry.mode === 'google',
            query: entry.query,
          });
          onClose();
        }}
        className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-[44px]"
      >
        <div className="w-9 h-9 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] inline-flex items-center justify-center shrink-0">
          {entry.mode === 'google' ? (
            <Search className="w-4 h-4 text-[#0D0D0D] dark:text-white" />
          ) : (
            <SiteFavicon hostname={entry.hostname} size="sm" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate">
            {entry.title}
          </div>
          <div className="text-[12px] text-neutral-500 dark:text-neutral-400 truncate flex items-center gap-1.5">
            <span className="truncate">{entry.mode === 'google' ? 'Search' : entry.hostname}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums shrink-0">{formatRelativeTime(entry.visitedAt)}</span>
          </div>
        </div>
      </button>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onOpenUrl(entry.url, {
              newTab: true,
              isSearch: entry.mode === 'google',
              query: entry.query,
            });
            onClose();
          }}
          title="Open in new tab"
          aria-label="Open in new tab"
          className="w-9 h-9 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
        >
          <PlusSquare className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onRemoveHistory(entry.id)}
          title="Remove"
          aria-label="Remove history entry"
          className="w-9 h-9 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6 oj-backdrop-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="oj-pop-enter w-full sm:max-w-lg max-h-[85dvh] bg-white dark:bg-[#0A0A0A] border-t sm:border border-black/10 dark:border-white/10 rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Grab handle on mobile */}
        <div className="sm:hidden pt-2.5 flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-black/15 dark:bg-white/20" />
        </div>

        {/* Header + Segmented tabs */}
        <div className="px-5 pt-4 pb-3 border-b border-black/[0.08] dark:border-white/[0.09] space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E]">
              <button
                type="button"
                onClick={() => {
                  setTab('bookmarks');
                  setConfirmClear(false);
                }}
                className={`min-h-[34px] px-4 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  tab === 'bookmarks'
                    ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" />
                Bookmarks
              </button>
              <button
                type="button"
                onClick={() => setTab('history')}
                className={`min-h-[34px] px-4 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  tab === 'history'
                    ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                History
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close library"
              className="w-9 h-9 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tab === 'bookmarks' ? 'Filter bookmarks…' : 'Search history…'}
              className="w-full h-10 pl-10 pr-9 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[16px] sm:text-sm text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-neutral-500 focus:outline-none focus:ring-1 focus:ring-black/15 dark:focus:ring-white/20"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {tab === 'bookmarks' ? (
            filteredBookmarks.length === 0 ? (
              <div className="py-12 text-center space-y-1.5">
                <p className="text-sm font-medium text-[#0D0D0D] dark:text-white">
                  {q ? 'No matching bookmarks' : 'No saved bookmarks yet'}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {q ? 'Try a different keyword.' : 'Tap the star icon while browsing to save a page here.'}
                </p>
              </div>
            ) : (
              <div>
                {filteredBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="py-2.5 flex items-center justify-between gap-3 border-b border-black/[0.06] dark:border-white/[0.07] last:border-b-0"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenUrl(bm.url);
                        onClose();
                      }}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-[44px]"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] inline-flex items-center justify-center shrink-0">
                        <SiteFavicon hostname={bm.hostname} size="sm" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate">
                          {bm.title}
                        </div>
                        <div className="text-[12px] text-neutral-500 dark:text-neutral-400 truncate">
                          {bm.hostname}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenUrl(bm.url, { newTab: true });
                          onClose();
                        }}
                        title="Open in new tab"
                        aria-label="Open bookmark in new tab"
                        className="w-9 h-9 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
                      >
                        <PlusSquare className="w-4 h-4" />
                      </button>
                      <a
                        href={bm.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open externally"
                        aria-label="Open externally"
                        className="w-9 h-9 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => onRemoveBookmark(bm.id)}
                        title="Remove bookmark"
                        aria-label="Remove bookmark"
                        className="w-9 h-9 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1C1C1E]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : filteredHistory.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-[#0D0D0D] dark:text-white">
                {q ? 'No matching history' : 'No browsing history yet'}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {q ? 'Try a different keyword.' : 'Pages you open and searches you run will show up here.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4 py-1">
              {todayHistory.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400 pb-1">
                    Today
                  </div>
                  {todayHistory.map(renderHistoryRow)}
                </div>
              )}
              {earlierHistory.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400 pb-1">
                    Earlier
                  </div>
                  {earlierHistory.map(renderHistoryRow)}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer for History clear */}
        {tab === 'history' && history.length > 0 && (
          <div className="px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-black/[0.08] dark:border-white/[0.09] flex items-center justify-between shrink-0">
            <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
              {history.length} saved
            </span>
            <button
              type="button"
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  return;
                }
                setConfirmClear(false);
                onClearHistory();
              }}
              className={`min-h-[36px] px-4 rounded-full text-xs font-medium transition-colors ${
                confirmClear
                  ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                  : 'bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-white hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E]'
              }`}
            >
              {confirmClear ? 'Confirm clear all' : 'Clear history'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
