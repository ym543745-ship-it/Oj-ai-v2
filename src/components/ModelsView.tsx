import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Brain,
  Check,
  CheckCircle2,
  Eye,
  Key,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { CustomApiKeyInfo, OpenRouterModel } from '../types';
import { formatContext } from '../lib/vfs';
import { getCleanModelName, getProviderMeta, ProviderLogo, resolveModelProviderKey } from './ProviderLogo';

interface ModelsViewProps {
  models: OpenRouterModel[];
  loading: boolean;
  error: string | null;
  lastFetched: number | null;
  activeModelId: string;
  fallbackModels: string[];
  onRefresh: () => void;
  onSelectModel: (id: string) => void;
  onKeyAdded?: (topModelId?: string) => void | Promise<void>;
  onUpdateFallbacks: (next: string[]) => void;
}

type FilterMode = 'all' | 'tools' | 'vision' | 'reasoning';

export const ModelsView: React.FC<ModelsViewProps> = ({
  models,
  loading,
  error,
  lastFetched,
  activeModelId,
  fallbackModels,
  onRefresh,
  onSelectModel,
  onKeyAdded,
  onUpdateFallbacks,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [providerSlug, setProviderSlug] = useState('all');

  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [savedKeys, setSavedKeys] = useState<CustomApiKeyInfo[]>([]);
  const [keysLoading, setKeysLoading] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [newProvider, setNewProvider] = useState('');
  const [newBaseUrl, setNewBaseUrl] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [addingKey, setAddingKey] = useState(false);
  const [addKeyError, setAddKeyError] = useState<string | null>(null);
  const [addKeySuccess, setAddKeySuccess] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    setKeysLoading(true);
    try {
      const r = await fetch('/api/keys', { cache: 'no-store' });
      const d = (await r.json().catch(() => ({}))) as { keys?: CustomApiKeyInfo[] };
      if (r.ok && Array.isArray(d.keys)) {
        setSavedKeys(d.keys);
      }
    } catch {
      // ignore transient error
    } finally {
      setKeysLoading(false);
    }
  }, []);

  useEffect(() => {
    if (keyModalOpen) {
      void loadKeys();
    }
  }, [keyModalOpen, loadKeys]);

  const handleAddKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = newApiKey.trim();
    if (!trimmedKey) {
      setAddKeyError('Please paste an API key.');
      return;
    }
    setAddingKey(true);
    setAddKeyError(null);
    setAddKeySuccess(null);
    try {
      const r = await fetch('/api/keys/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: trimmedKey,
          provider: newProvider || undefined,
          baseUrl: newBaseUrl.trim() || undefined,
          label: newLabel.trim() || undefined,
        }),
      });
      const d = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        providerName?: string;
        modelsCount?: number;
        topModelId?: string;
        error?: string;
      };
      if (!r.ok || !d.ok) {
        setAddKeyError(d.error || 'Could not verify or add this API key.');
        return;
      }
      setNewApiKey('');
      setNewLabel('');
      setNewBaseUrl('');
      setNewProvider('');
      setAddKeySuccess(
        `Added ${d.providerName || 'API'} key (${d.modelsCount || 0} models loaded${d.topModelId ? `, selected ${d.topModelId}` : ''}).`
      );
      await loadKeys();
      if (onKeyAdded) {
        await onKeyAdded(d.topModelId);
      } else {
        onRefresh();
      }
    } catch (err) {
      setAddKeyError(err instanceof Error ? err.message : 'Network error adding API key.');
    } finally {
      setAddingKey(false);
    }
  };

  const handleDeleteKey = async (id: string) => {
    try {
      await fetch(`/api/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadKeys();
      onRefresh();
    } catch {
      // ignore
    }
  };

  const providers = useMemo(() => {
    const map = new Map<string, { raw: string; name: string; shortName: string; count: number }>();
    for (const m of models) {
      const pKey = resolveModelProviderKey(m);
      const meta = getProviderMeta(pKey);
      const entry = map.get(meta.slug);
      if (entry) entry.count += 1;
      else map.set(meta.slug, { raw: pKey, name: meta.name, shortName: meta.shortName, count: 1 });
    }
    return Array.from(map.entries())
      .map(([slug, data]) => ({ slug, ...data }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      const meta = getProviderMeta(resolveModelProviderKey(m));
      if (providerSlug !== 'all' && meta.slug !== providerSlug) return false;
      if (filter === 'tools' && !m.supportsTools) return false;
      if (filter === 'vision' && !m.supportsVision) return false;
      if (filter === 'reasoning' && !m.supportsReasoning) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        meta.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        (m.bestFor || '').toLowerCase().includes(q)
      );
    });
  }, [models, query, filter, providerSlug]);

  const toggleFallback = (id: string) => {
    if (fallbackModels.includes(id)) {
      onUpdateFallbacks(fallbackModels.filter((x) => x !== id));
    } else {
      onUpdateFallbacks([...fallbackModels, id].slice(0, 3));
    }
  };

  const moveFallback = (idx: number, dir: -1 | 1) => {
    const next = [...fallbackModels];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    onUpdateFallbacks(next);
  };

  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-transparent text-[#0D0D0D] dark:text-[#ECECEC] px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 pb-10">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#0D0D0D] dark:text-white">
              Models
            </h1>
            <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              {models.some((m) => m.customGateway) ? 'Free & custom catalog' : 'Free OpenRouter catalog'} · {models.length} ready
              {lastFetched &&
                ` · Updated ${new Date(lastFetched).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAddKeyError(null);
                setAddKeySuccess(null);
                setKeyModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] hover:opacity-85 text-xs font-semibold transition-opacity whitespace-nowrap shrink-0"
            >
              <Key className="w-3.5 h-3.5" />
              Add API Key
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E] text-xs font-medium text-[#0D0D0D] dark:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Fallback chain */}
        {fallbackModels.length > 0 && (
          <section className="py-4 border-y border-black/[0.07] dark:border-white/[0.09] space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                Automatic fallback ({fallbackModels.length}/3)
              </h2>
              <button
                type="button"
                onClick={() => onUpdateFallbacks([])}
                className="text-xs text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white"
              >
                Clear
              </button>
            </div>
            <div className="space-y-1.5">
              {fallbackModels.map((id, idx) => {
                const m = models.find((x) => x.id === id);
                const pKey = resolveModelProviderKey(m, id);
                const meta = getProviderMeta(pKey);
                return (
                  <div
                    key={id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#F7F7F8] dark:bg-[#1C1C1E]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-xs font-mono text-neutral-400 tabular-nums w-4 shrink-0">
                        {idx + 1}.
                      </span>
                      <ProviderLogo provider={pKey} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
                          {getCleanModelName(m, id)}
                        </div>
                        <div className="text-[11px] text-neutral-500 truncate">{meta.name}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveFallback(idx, -1)}
                        disabled={idx === 0}
                        aria-label="Move up"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveFallback(idx, 1)}
                        disabled={idx === fallbackModels.length - 1}
                        aria-label="Move down"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFallback(id)}
                        aria-label="Remove fallback"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-500 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Search & capability filters */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models or companies…"
                className="w-full h-10 pl-10 pr-9 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] text-[16px] sm:text-sm text-[#0D0D0D] dark:text-white placeholder:text-neutral-500 focus:outline-none focus:ring-1 focus:ring-black/15 dark:focus:ring-white/20"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full inline-flex items-center justify-center text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E]">
              {([
                ['all', 'All'],
                ['tools', 'Tools'],
                ['vision', 'Vision'],
                ['reasoning', 'Reasoning'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    filter === key
                      ? 'bg-white dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white shadow-sm'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Horizontal company filter bar with crisp logos */}
          {providers.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto oj-no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setProviderSlug('all')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  providerSlug === 'all'
                    ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                    : 'bg-[#F4F4F4] dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-300 hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E]'
                }`}
              >
                All companies
              </button>
              {providers.map((p) => {
                const active = providerSlug === p.slug;
                return (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => setProviderSlug(active ? 'all' : p.slug)}
                    className={`inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                        : 'bg-[#F4F4F4] dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-300 hover:bg-[#EAEAEA] dark:hover:bg-[#2C2C2E]'
                    }`}
                  >
                    <ProviderLogo provider={p.raw} size="xs" />
                    <span>{p.shortName}</span>
                    <span className="opacity-60 tabular-nums">{p.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {error && (
          <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}

        {/* Model list (clean responsive rows, zero horizontal scroll on phones) */}
        <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0F0F10] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
          {loading && models.length === 0 ? (
            Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="p-4 flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] animate-pulse shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-40 rounded bg-[#F4F4F4] dark:bg-[#1C1C1E] animate-pulse" />
                  <div className="h-3 w-64 max-w-full rounded bg-[#F4F4F4] dark:bg-[#1C1C1E] animate-pulse" />
                </div>
              </div>
            ))
          ) : filtered.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <p className="text-sm font-medium text-[#0D0D0D] dark:text-white">
                No free models match your filter
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                  setProviderSlug('all');
                }}
                className="px-4 py-1.5 rounded-full bg-[#F4F4F4] dark:bg-[#1C1C1E] text-xs font-medium text-[#0D0D0D] dark:text-white"
              >
                Reset filters
              </button>
            </div>
          ) : (
            filtered.map((m) => {
              const isActive = m.id === activeModelId;
              const inFallback = fallbackModels.includes(m.id);
              const pKey = resolveModelProviderKey(m);
              const meta = getProviderMeta(pKey);
              const cleanName = getCleanModelName(m);
              const isRecommended = m.id === 'nvidia/nemotron-3-ultra-550b-a55b:free';
              const isAutoRouter = m.id === 'openrouter/free';

              return (
                <div
                  key={m.id}
                  className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-colors ${
                    isActive
                      ? 'bg-[#F6F6F7] dark:bg-[#1C1C1E]/80'
                      : 'hover:bg-[#FAFAFA] dark:hover:bg-[#18181A]'
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                    <ProviderLogo provider={pKey} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white truncate">
                          {cleanName}
                        </span>
                        {isRecommended && (
                          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                            Top pick
                          </span>
                        )}
                        {isAutoRouter && (
                          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                            Auto router
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        <span className="font-medium text-neutral-700 dark:text-neutral-300">
                          {meta.name}
                        </span>
                        <span aria-hidden="true" className="opacity-50">·</span>
                        <span className="tabular-nums">{formatContext(m.contextLength)}</span>
                        {(m.bestFor || m.description) && (
                          <>
                            <span aria-hidden="true" className="opacity-50 hidden sm:inline">·</span>
                            <span className="truncate max-w-md w-full sm:w-auto">
                              {m.bestFor || m.description}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400">
                        {m.supportsTools && (
                          <span className="inline-flex items-center gap-1">
                            <Wrench className="w-3 h-3" /> Tools
                          </span>
                        )}
                        {m.supportsVision && (
                          <span className="inline-flex items-center gap-1">
                            <Eye className="w-3 h-3" /> Vision
                          </span>
                        )}
                        {m.supportsReasoning && (
                          <span className="inline-flex items-center gap-1">
                            <Brain className="w-3 h-3" /> Reasoning
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleFallback(m.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        inFallback
                          ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white bg-black/[0.04] dark:bg-white/[0.08]'
                          : 'border-black/10 dark:border-white/10 text-neutral-600 dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2E]'
                      }`}
                    >
                      {inFallback ? 'In fallback' : 'Fallback'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectModel(m.id)}
                      className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-[#F0F0F2] dark:bg-[#2C2C2E] text-[#0D0D0D] dark:text-white'
                          : 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] hover:opacity-85'
                      }`}
                    >
                      {isActive && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                      {isActive ? 'Active' : 'Use'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {keyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setKeyModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#141416] border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.07] dark:border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <Key className="w-4 h-4 text-[#0D0D0D] dark:text-white" />
                <h2 className="text-base font-semibold text-[#0D0D0D] dark:text-white">
                  Add API Key
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setKeyModalOpen(false)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
              <form onSubmit={handleAddKeySubmit} className="space-y-3.5">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Paste any API key (Experiential Labs, OpenRouter, APInex, FreeAI, Pollinations, Groq, OpenAI, or any OpenAI-compatible gateway). Models are detected and selected automatically.
                </p>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    API Key
                  </label>
                  <input
                    type="password"
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    placeholder="xpl_... / sk-or-... / sk-apx... / fai_..."
                    autoComplete="off"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] border border-transparent focus:border-black/20 dark:focus:border-white/25 outline-none text-sm font-mono text-[#0D0D0D] dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Provider (optional)
                    </label>
                    <select
                      value={newProvider}
                      onChange={(e) => setNewProvider(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] border border-transparent focus:border-black/20 dark:focus:border-white/25 outline-none text-xs text-[#0D0D0D] dark:text-white"
                    >
                      <option value="">Auto-detect</option>
                      <option value="experiential">Experiential Labs</option>
                      <option value="openrouter">OpenRouter</option>
                      <option value="apinex">APInex</option>
                      <option value="freeai">FreeAI</option>
                      <option value="pollinations">Pollinations</option>
                      <option value="groq">Groq</option>
                      <option value="openai">OpenAI</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Label (optional)
                    </label>
                    <input
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="My API Key"
                      className="w-full px-3 py-2 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] border border-transparent focus:border-black/20 dark:focus:border-white/25 outline-none text-xs text-[#0D0D0D] dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    Custom Base URL (optional)
                  </label>
                  <input
                    type="url"
                    value={newBaseUrl}
                    onChange={(e) => setNewBaseUrl(e.target.value)}
                    placeholder="https://api.experientiallabs.ai/v1"
                    className="w-full px-3 py-2 rounded-xl bg-[#F4F4F4] dark:bg-[#1C1C1E] border border-transparent focus:border-black/20 dark:focus:border-white/25 outline-none text-xs font-mono text-[#0D0D0D] dark:text-white"
                  />
                </div>

                {addKeyError && (
                  <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 text-xs">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{addKeyError}</span>
                  </div>
                )}

                {addKeySuccess && (
                  <div className="flex items-start gap-2 p-3 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{addKeySuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={addingKey || !newApiKey.trim()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {addingKey ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Verifying & Loading Models...
                    </>
                  ) : (
                    'Add & Activate Key'
                  )}
                </button>
              </form>

              <div className="pt-4 border-t border-black/[0.07] dark:border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Active API Keys ({savedKeys.length})
                  </h3>
                  {keysLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-neutral-400" />}
                </div>
                {savedKeys.length === 0 ? (
                  <p className="text-xs text-neutral-500">No saved keys loaded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {savedKeys.map((k) => (
                      <div
                        key={k.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#F7F7F8] dark:bg-[#1C1C1E]"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
                            {k.label}
                          </div>
                          <div className="text-[11px] text-neutral-500 font-mono truncate">
                            {k.keyMasked} · {k.modelsCount} models
                          </div>
                        </div>
                        {k.source === 'user' ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteKey(k.id)}
                            aria-label="Remove key"
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-red-500/10 transition-colors shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] font-medium text-neutral-400 shrink-0">
                            Secret
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
