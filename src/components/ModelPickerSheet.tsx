import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Brain, Check, Eye, RefreshCw, Search, Wrench, X } from 'lucide-react';
import { OpenRouterModel } from '../types';
import { formatContext } from '../lib/vfs';
import { getCleanModelName, getProviderMeta, ProviderLogo, resolveModelProviderKey } from './ProviderLogo';

interface ModelPickerSheetProps {
  open: boolean;
  onClose: () => void;
  models: OpenRouterModel[];
  activeModelId: string;
  onSelectModel: (id: string) => void;
  onOpenModels?: () => void;
  onRefreshModels?: () => void;
  loading?: boolean;
}

type CapFilter = 'all' | 'tools' | 'vision' | 'reasoning';

export const ModelPickerSheet: React.FC<ModelPickerSheetProps> = ({
  open,
  onClose,
  models,
  activeModelId,
  onSelectModel,
  onOpenModels,
  onRefreshModels,
  loading = false,
}) => {
  const [query, setQuery] = useState('');
  const [capFilter, setCapFilter] = useState<CapFilter>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    // Focus search gently on desktop without jarring mobile keyboards
    const isDesktop = typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches;
    const t = isDesktop ? globalThis.setTimeout(() => searchRef.current?.focus(), 60) : undefined;
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (t !== undefined) globalThis.clearTimeout(t);
    };
  }, [open, onClose]);

  const providers = useMemo(() => {
    const counts = new Map<string, { raw: string; name: string; shortName: string; count: number }>();
    for (const m of models) {
      const pKey = resolveModelProviderKey(m);
      const meta = getProviderMeta(pKey);
      const existing = counts.get(meta.slug);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(meta.slug, {
          raw: pKey,
          name: meta.name,
          shortName: meta.shortName,
          count: 1,
        });
      }
    }
    return Array.from(counts.entries())
      .map(([slug, info]) => ({ slug, ...info }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      const meta = getProviderMeta(resolveModelProviderKey(m));
      if (providerFilter !== 'all' && meta.slug !== providerFilter) return false;
      if (capFilter === 'tools' && !m.supportsTools) return false;
      if (capFilter === 'vision' && !m.supportsVision) return false;
      if (capFilter === 'reasoning' && !m.supportsReasoning) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        meta.name.toLowerCase().includes(q) ||
        (m.bestFor || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    });
  }, [models, query, capFilter, providerFilter]);

  const isDefaultBrowse = !query.trim() && capFilter === 'all' && providerFilter === 'all';

  const featuredModels = useMemo(() => {
    if (!isDefaultBrowse) return [];
    const ids = new Set<string>();
    const list: OpenRouterModel[] = [];
    const pushIfFound = (predicate: (m: OpenRouterModel) => boolean) => {
      const found = models.find(predicate);
      if (found && !ids.has(found.id)) {
        ids.add(found.id);
        list.push(found);
      }
    };
    pushIfFound((m) => m.id === activeModelId);
    pushIfFound((m) => m.id === 'nvidia/nemotron-3-ultra-550b-a55b:free');
    pushIfFound((m) => m.id === 'openrouter/free');
    return list;
  }, [isDefaultBrowse, models, activeModelId]);

  const groupedByProvider = useMemo(() => {
    if (!isDefaultBrowse) return [];
    const featuredSet = new Set(featuredModels.map((m) => m.id));
    const map = new Map<string, { raw: string; name: string; items: OpenRouterModel[] }>();
    for (const m of models) {
      if (featuredSet.has(m.id)) continue;
      const pKey = resolveModelProviderKey(m);
      const meta = getProviderMeta(pKey);
      const entry = map.get(meta.slug);
      if (entry) {
        entry.items.push(m);
      } else {
        map.set(meta.slug, { raw: pKey, name: meta.name, items: [m] });
      }
    }
    return Array.from(map.entries())
      .map(([slug, data]) => ({ slug, ...data }))
      .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
  }, [isDefaultBrowse, models, featuredModels]);

  if (!open || typeof document === 'undefined') return null;

  const handleChoose = (id: string) => {
    onSelectModel(id);
    onClose();
    setQuery('');
  };

  const renderModelRow = (m: OpenRouterModel) => {
    const isSelected = m.id === activeModelId;
    const pKey = resolveModelProviderKey(m);
    const meta = getProviderMeta(pKey);
    const cleanName = getCleanModelName(m);
    const isRecommended = m.id === 'nvidia/nemotron-3-ultra-550b-a55b:free';
    const isAutoRouter = m.id === 'openrouter/free';

    return (
      <button
        key={m.id}
        type="button"
        role="option"
        aria-selected={isSelected}
        data-no-press="true"
        onClick={() => handleChoose(m.id)}
        className={`w-full min-h-[58px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors ${
          isSelected
            ? 'bg-[#F2F2F4] dark:bg-[#2C2C2E]'
            : 'hover:bg-[#F7F7F8] dark:hover:bg-[#242426] active:bg-[#EFEFF1] dark:active:bg-[#2E2E30]'
        }`}
      >
        <ProviderLogo provider={pKey} size="md" />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white truncate">
              {cleanName}
            </span>
            {isRecommended && (
              <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                Top pick
              </span>
            )}
            {isAutoRouter && (
              <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                Auto
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-neutral-500 dark:text-neutral-400 min-w-0">
            <span className="shrink-0 font-medium text-neutral-600 dark:text-neutral-300">
              {meta.name}
            </span>
            <span aria-hidden="true" className="opacity-50">·</span>
            <span className="shrink-0 tabular-nums">{formatContext(m.contextLength)}</span>
            {m.bestFor && (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span className="truncate">{m.bestFor}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1 text-neutral-400 dark:text-neutral-500">
            {m.supportsTools && (
              <span title="Supports tools" className="inline-flex">
                <Wrench className="w-3.5 h-3.5" />
              </span>
            )}
            {m.supportsVision && (
              <span title="Supports images & vision" className="inline-flex">
                <Eye className="w-3.5 h-3.5" />
              </span>
            )}
            {m.supportsReasoning && (
              <span title="Supports reasoning" className="inline-flex">
                <Brain className="w-3.5 h-3.5" />
              </span>
            )}
          </div>

          <span
            className={`w-5 h-5 rounded-full inline-flex items-center justify-center transition-colors ${
              isSelected
                ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                : 'border border-black/15 dark:border-white/15'
            }`}
          >
            {isSelected && <Check className="w-3 h-3 stroke-[2.75]" />}
          </span>
        </div>
      </button>
    );
  };

  return createPortal(
    <div
      data-model-picker="true"
      className="fixed inset-0 z-[80] flex items-end sm:items-start sm:justify-center sm:pt-16"
    >
      {/* Dim backdrop */}
      <button
        type="button"
        data-no-press="true"
        aria-label="Close model picker"
        onClick={onClose}
        className="oj-backdrop-enter absolute inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-[2px]"
      />

      {/* Sheet (iOS bottom sheet on phone, floating centered modal on desktop) */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose a model"
        className="oj-sheet-up sm:oj-pop-enter relative z-10 w-full sm:max-w-[500px] sm:mx-4 max-h-[84dvh] sm:max-h-[76vh] flex flex-col bg-white dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-[#ECECEC] rounded-t-[28px] sm:rounded-[24px] border-t sm:border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-9 h-1 rounded-full bg-black/15 dark:bg-white/20" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 pt-2 sm:pt-4 pb-3 shrink-0 space-y-3 border-b border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white leading-tight">
                Choose model
              </h2>
              <p className="text-[12px] text-neutral-500 dark:text-neutral-400 mt-0.5 tabular-nums">
                {models.length} free models ready
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {onRefreshModels && (
                <button
                  type="button"
                  onClick={onRefreshModels}
                  disabled={loading}
                  aria-label="Refresh models"
                  title="Refresh models"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-600 dark:text-neutral-300 hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-600 dark:text-neutral-300 hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Search input */}
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models or companies…"
              className="w-full h-10 pl-10 pr-9 rounded-full bg-[#F4F4F4] dark:bg-[#2C2C2E] text-[16px] sm:text-[14px] text-[#0D0D0D] dark:text-white placeholder:text-neutral-500 focus:outline-none focus:ring-1 focus:ring-black/15 dark:focus:ring-white/20"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 w-6 h-6 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Capability segmented filter */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#2C2C2E]">
            {(
              [
                ['all', 'All'],
                ['tools', 'Tools'],
                ['vision', 'Vision'],
                ['reasoning', 'Reasoning'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCapFilter(key)}
                className={`flex-1 py-1.5 px-2 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors ${
                  capFilter === key
                    ? 'bg-white dark:bg-[#3A3A3C] text-[#0D0D0D] dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Horizontal company filter bar with small logos */}
          {providers.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto oj-no-scrollbar -mx-1 px-1 pb-0.5">
              <button
                type="button"
                onClick={() => setProviderFilter('all')}
                className={`px-3 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  providerFilter === 'all'
                    ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                    : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-700 dark:text-neutral-300 hover:bg-[#EAEAEA] dark:hover:bg-[#3A3A3C]'
                }`}
              >
                All
              </button>
              {providers.map((p) => {
                const active = providerFilter === p.slug;
                return (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => setProviderFilter(active ? 'all' : p.slug)}
                    className={`inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                        : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-700 dark:text-neutral-300 hover:bg-[#EAEAEA] dark:hover:bg-[#3A3A3C]'
                    }`}
                  >
                    <ProviderLogo provider={p.raw} size="xs" />
                    <span>{p.shortName}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable model list */}
        <div
          role="listbox"
          aria-label="Available models"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 sm:px-3 py-2.5 space-y-4"
        >
          {isDefaultBrowse ? (
            <>
              {featuredModels.length > 0 && (
                <section className="space-y-0.5">
                  <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-tight text-neutral-500 dark:text-neutral-400">
                    Featured
                  </div>
                  {featuredModels.map(renderModelRow)}
                </section>
              )}

              {groupedByProvider.map((group) => (
                <section key={group.slug} className="space-y-0.5">
                  <div className="px-2.5 pb-1 flex items-center gap-2">
                    <ProviderLogo provider={group.raw} size="xs" bare />
                    <span className="text-[11px] font-semibold tracking-tight text-neutral-500 dark:text-neutral-400">
                      {group.name}
                    </span>
                    <span className="text-[11px] text-neutral-400 dark:text-neutral-500 tabular-nums">
                      {group.items.length}
                    </span>
                  </div>
                  {group.items.map(renderModelRow)}
                </section>
              ))}
            </>
          ) : filtered.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <p className="text-sm font-medium text-[#0D0D0D] dark:text-white">No models found</p>
              <p className="text-xs text-neutral-500">Try a different search or clear your filters.</p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCapFilter('all');
                  setProviderFilter('all');
                }}
                className="mt-2 px-4 py-1.5 rounded-full bg-[#F4F4F4] dark:bg-[#2C2C2E] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#EAEAEA] dark:hover:bg-[#3A3A3C]"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="space-y-0.5">{filtered.map(renderModelRow)}</div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#1C1C1E]">
          <span className="text-[12px] text-neutral-500 dark:text-neutral-400 tabular-nums">
            {isDefaultBrowse ? `${models.length} free models` : `${filtered.length} of ${models.length} shown`}
          </span>
          {onOpenModels && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenModels();
              }}
              className="text-[12px] font-semibold text-[#0D0D0D] dark:text-white hover:opacity-70 transition-opacity"
            >
              Manage catalog
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
