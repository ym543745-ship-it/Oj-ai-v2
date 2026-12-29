import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unplug,
} from 'lucide-react';
import { ComposioToolkit, CustomLocalTool, McpServerConfig, RestConnector } from '../types';
import { uid } from '../lib/defaults';
import { runSandboxedJs } from '../lib/sandbox';

interface ConnectionsViewProps {
  mcpServers: McpServerConfig[];
  onChangeMcpServers: (next: McpServerConfig[]) => void;
  localTools: CustomLocalTool[];
  onChangeLocalTools: (next: CustomLocalTool[]) => void;
  restConnectors: RestConnector[];
  onChangeRestConnectors: (next: RestConnector[]) => void;
  composioUserId?: string;
  composioConfigured?: boolean;
  composioConnectedApps?: ComposioToolkit[];
  onRefreshComposioConnected?: () => Promise<void>;
  onUseAppInChat?: (slug: string) => void;
  onOpenWebsiteInBrowser?: (url: string) => void;
}

type ConnTab = 'apps' | 'mcp' | 'local' | 'rest' | 'json';

function AppLogoBadge({ app }: { app: ComposioToolkit }) {
  const [imgFailed, setImgFailed] = useState(false);
  if (app.logo && !imgFailed) {
    return (
      <img
        src={app.logo}
        alt=""
        onError={() => setImgFailed(true)}
        className="w-8 h-8 rounded-lg object-contain bg-white p-1 border border-slate-200 dark:border-slate-700 shrink-0"
      />
    );
  }
  return (
    <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0">
      {app.name.slice(0, 2).toUpperCase()}
    </div>
  );
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  mcpServers,
  onChangeMcpServers,
  localTools,
  onChangeLocalTools,
  restConnectors,
  onChangeRestConnectors,
  composioUserId = '',
  composioConfigured = false,
  composioConnectedApps = [],
  onRefreshComposioConnected,
  onUseAppInChat,
  onOpenWebsiteInBrowser,
}) => {
  const [tab, setTab] = useState<ConnTab>('apps');

  // Composio apps search & connection state
  const [appQuery, setAppQuery] = useState('');
  const [appFilter, setAppFilter] = useState<'all' | 'connected'>('all');
  const [appResults, setAppResults] = useState<ComposioToolkit[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appServerConfigured, setAppServerConfigured] = useState(composioConfigured);
  const [appError, setAppError] = useState<string | null>(null);
  const [appBanner, setAppBanner] = useState<string | null>(null);
  const [connectingSlug, setConnectingSlug] = useState<string | null>(null);
  const [disconnectingSlug, setDisconnectingSlug] = useState<string | null>(null);
  const [connectLinks, setConnectLinks] = useState<Record<string, string>>({});

  // MCP add form
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpHeadersRaw, setMcpHeadersRaw] = useState('{}');
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);
  const [mcpFormError, setMcpFormError] = useState<string | null>(null);
  const [mcpCallArgs, setMcpCallArgs] = useState<Record<string, string>>({});
  const [mcpCallOutput, setMcpCallOutput] = useState<Record<string, string>>({});

  // Custom local tool form
  const [toolName, setToolName] = useState('');
  const [toolDesc, setToolDesc] = useState('');
  const [toolSchemaRaw, setToolSchemaRaw] = useState(
    '{\n  "type": "object",\n  "properties": {\n    "text": { "type": "string", "description": "Input text" }\n  },\n  "required": ["text"]\n}'
  );
  const [toolCode, setToolCode] = useState(
    'return { length: (args.text || "").length, upper: (args.text || "").toUpperCase() };'
  );
  const [toolTestResult, setToolTestResult] = useState<string | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);

  // REST connector form
  const [restName, setRestName] = useState('');
  const [restDesc, setRestDesc] = useState('');
  const [restMethod, setRestMethod] = useState<RestConnector['method']>('GET');
  const [restUrl, setRestUrl] = useState('');
  const [restHeadersRaw, setRestHeadersRaw] = useState('{}');
  const [restBody, setRestBody] = useState('');
  const [restBusyId, setRestBusyId] = useState<string | null>(null);
  const [restError, setRestError] = useState<string | null>(null);

  // JSON import/export
  const [copiedJson, setCopiedJson] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [jsonStatus, setJsonStatus] = useState<string | null>(null);

  const exportedMcpJson = useMemo(() => {
    const obj: Record<string, { url: string; headers?: Record<string, string> }> = {};
    for (const s of mcpServers) {
      obj[s.name] = {
        url: s.url,
        ...(Object.keys(s.headers).length ? { headers: s.headers } : {}),
      };
    }
    return JSON.stringify({ mcpServers: obj }, null, 2);
  }, [mcpServers]);

  const fetchApps = useCallback(
    async (query: string, filter: 'all' | 'connected') => {
      if (!composioUserId) return;
      setAppsLoading(true);
      setAppError(null);
      try {
        const params = new URLSearchParams();
        params.set('userId', composioUserId);
        params.set('limit', '36');
        if (query.trim()) params.set('search', query.trim());
        if (filter === 'connected') params.set('connected', '1');
        const res = await fetch(`/api/composio/toolkits?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as {
          configured?: boolean;
          items?: ComposioToolkit[];
          error?: string;
        };
        if (typeof data.configured === 'boolean') setAppServerConfigured(data.configured);
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setAppResults(Array.isArray(data.items) ? data.items : []);
      } catch (err) {
        setAppError(err instanceof Error ? err.message : 'Unable to search apps right now.');
      } finally {
        setAppsLoading(false);
      }
    },
    [composioUserId]
  );

  useEffect(() => {
    if (tab !== 'apps') return;
    const delay = appQuery.trim() ? 220 : 0;
    const timer = window.setTimeout(() => {
      void fetchApps(appQuery, appFilter);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [tab, appQuery, appFilter, composioConfigured, fetchApps]);

  // Clear pending connect links automatically once an app flips to connected
  useEffect(() => {
    const connectedSlugs = new Set(composioConnectedApps.map((a) => a.slug.toLowerCase()));
    setConnectLinks((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const slug of Object.keys(next)) {
        if (connectedSlugs.has(slug.toLowerCase())) {
          delete next[slug];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [composioConnectedApps]);

  // Poll for completed OAuth sign-in when any Connect Link is open
  const hasPendingConnectLinks = Object.keys(connectLinks).length > 0;
  useEffect(() => {
    if (!hasPendingConnectLinks || tab !== 'apps') return;
    const refreshBoth = () => {
      void onRefreshComposioConnected?.();
      void fetchApps(appQuery, appFilter);
    };
    const interval = window.setInterval(refreshBoth, 3500);
    window.addEventListener('focus', refreshBoth);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshBoth);
    };
  }, [hasPendingConnectLinks, tab, appQuery, appFilter, onRefreshComposioConnected, fetchApps]);

  const handleConnectApp = async (app: ComposioToolkit) => {
    if (!composioUserId) return;
    setConnectingSlug(app.slug);
    setAppError(null);
    setAppBanner(null);
    try {
      const res = await fetch('/api/composio/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: composioUserId,
          toolkit: app.slug,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        redirectUrl?: string;
        connectedAccountId?: string | null;
        error?: string;
        code?: string;
      };
      if (!res.ok || !data.redirectUrl) {
        throw new Error(data.error || `Could not start connection for ${app.name}.`);
      }
      setConnectLinks((prev) => ({ ...prev, [app.slug]: data.redirectUrl! }));
      setAppBanner(`Sign-in link ready for ${app.name}. Tap "Open sign-in" below to authorize.`);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : `Could not connect ${app.name}.`);
    } finally {
      setConnectingSlug(null);
    }
  };

  const handleDisconnectApp = async (app: ComposioToolkit) => {
    if (!composioUserId || !app.connectedAccountId) return;
    setDisconnectingSlug(app.slug);
    setAppError(null);
    setAppBanner(null);
    try {
      const res = await fetch('/api/composio/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: composioUserId,
          connectedAccountId: app.connectedAccountId,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not disconnect app.');
      setAppBanner(`Disconnected ${app.name}.`);
      await onRefreshComposioConnected?.();
      await fetchApps(appQuery, appFilter);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Disconnect failed.');
    } finally {
      setDisconnectingSlug(null);
    }
  };

  const normalizeWebsiteCandidate = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(trimmed)) return `https://${trimmed}`;
    return null;
  };

  const connectMcpServer = async (server: McpServerConfig) => {
    setMcpBusyId(server.id);
    try {
      const res = await fetch('/api/mcp/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: server.url, headers: server.headers }),
      });
      const data = (await res.json()) as {
        error?: string;
        serverInfo?: { name?: string; version?: string };
        tools?: McpServerConfig['tools'];
        resources?: McpServerConfig['resources'];
        prompts?: McpServerConfig['prompts'];
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      onChangeMcpServers(
        mcpServers.map((s) =>
          s.id === server.id
            ? {
                ...s,
                status: 'connected',
                lastError: undefined,
                lastSynced: Date.now(),
                serverInfo: data.serverInfo,
                tools: data.tools || [],
                resources: data.resources || [],
                prompts: data.prompts || [],
              }
            : s
        )
      );
    } catch (err) {
      onChangeMcpServers(
        mcpServers.map((s) =>
          s.id === server.id
            ? {
                ...s,
                status: 'error',
                lastError: err instanceof Error ? err.message : 'Connection failed.',
              }
            : s
        )
      );
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    setMcpFormError(null);
    if (!mcpName.trim() || !mcpUrl.trim()) {
      setMcpFormError('Provide both a server name and an https MCP endpoint URL.');
      return;
    }
    let headers: Record<string, string> = {};
    try {
      const parsed = JSON.parse(mcpHeadersRaw || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) headers = parsed;
    } catch {
      setMcpFormError('Headers must be valid JSON.');
      return;
    }

    const nextServer: McpServerConfig = {
      id: uid('mcp'),
      name: mcpName.trim(),
      url: mcpUrl.trim(),
      transport: 'http',
      headers,
      enabled: true,
      status: 'disconnected',
      tools: [],
      resources: [],
      prompts: [],
    };
    const nextList = [...mcpServers, nextServer];
    onChangeMcpServers(nextList);
    setMcpName('');
    setMcpUrl('');
    setMcpHeadersRaw('{}');

    setMcpBusyId(nextServer.id);
    try {
      const res = await fetch('/api/mcp/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: nextServer.url, headers: nextServer.headers }),
      });
      const data = (await res.json()) as {
        error?: string;
        serverInfo?: { name?: string; version?: string };
        tools?: McpServerConfig['tools'];
        resources?: McpServerConfig['resources'];
        prompts?: McpServerConfig['prompts'];
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onChangeMcpServers(
        nextList.map((s) =>
          s.id === nextServer.id
            ? {
                ...s,
                status: 'connected',
                lastSynced: Date.now(),
                serverInfo: data.serverInfo,
                tools: data.tools || [],
                resources: data.resources || [],
                prompts: data.prompts || [],
              }
            : s
        )
      );
    } catch (err) {
      onChangeMcpServers(
        nextList.map((s) =>
          s.id === nextServer.id
            ? {
                ...s,
                status: 'error',
                lastError: err instanceof Error ? err.message : 'Connection failed.',
              }
            : s
        )
      );
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleTestMcpTool = async (server: McpServerConfig, toolName: string) => {
    const key = `${server.id}:${toolName}`;
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = JSON.parse(mcpCallArgs[key] || '{}');
    } catch {
      setMcpCallOutput((p) => ({ ...p, [key]: 'Invalid JSON arguments.' }));
      return;
    }
    setMcpCallOutput((p) => ({ ...p, [key]: 'Calling tool…' }));
    try {
      const res = await fetch('/api/mcp/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: server.url,
          headers: server.headers,
          name: toolName,
          arguments: parsedArgs,
        }),
      });
      const data = await res.json();
      setMcpCallOutput((p) => ({ ...p, [key]: JSON.stringify(data, null, 2) }));
    } catch (err) {
      setMcpCallOutput((p) => ({
        ...p,
        [key]: err instanceof Error ? err.message : 'Call failed.',
      }));
    }
  };

  const handleAddLocalTool = (e: React.FormEvent) => {
    e.preventDefault();
    setToolError(null);
    const cleanName = toolName.trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (!cleanName || !toolDesc.trim()) {
      setToolError('Tool name and description are required.');
      return;
    }
    let schema: CustomLocalTool['inputSchema'];
    try {
      schema = JSON.parse(toolSchemaRaw);
    } catch {
      setToolError('Input schema must be valid JSON.');
      return;
    }
    const created: CustomLocalTool = {
      id: uid('tool'),
      name: cleanName,
      description: toolDesc.trim(),
      inputSchema: schema,
      code: toolCode,
      enabled: true,
    };
    onChangeLocalTools([...localTools, created]);
    setToolName('');
    setToolDesc('');
    setToolTestResult(null);
  };

  const handleTestLocalDraft = async () => {
    setToolTestResult('Running in sandbox…');
    const res = await runSandboxedJs(toolCode, { text: 'hello relay' });
    setToolTestResult(
      res.ok ? `${res.output} (${res.durationMs}ms)` : `Error: ${res.error} (${res.durationMs}ms)`
    );
  };

  const handleAddRest = (e: React.FormEvent) => {
    e.preventDefault();
    setRestError(null);
    if (!restName.trim() || !restUrl.trim()) {
      setRestError('Name and endpoint URL are required.');
      return;
    }
    let headers: Record<string, string> = {};
    try {
      const parsed = JSON.parse(restHeadersRaw || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) headers = parsed;
    } catch {
      setRestError('Headers must be valid JSON.');
      return;
    }
    const next: RestConnector = {
      id: uid('rest'),
      name: restName.trim().replace(/[^a-zA-Z0-9_]/g, '_'),
      description: restDesc.trim() || `Calls ${restMethod} ${restUrl.trim()}`,
      method: restMethod,
      url: restUrl.trim(),
      headers,
      bodyTemplate: restBody,
      enabled: true,
      exposeAsTool: true,
    };
    onChangeRestConnectors([...restConnectors, next]);
    setRestName('');
    setRestDesc('');
    setRestUrl('');
    setRestHeadersRaw('{}');
    setRestBody('');
  };

  const handleTestRest = async (conn: RestConnector) => {
    setRestBusyId(conn.id);
    try {
      const res = await fetch('/api/connector/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: conn.url,
          method: conn.method,
          headers: conn.headers,
          body: conn.bodyTemplate,
        }),
      });
      const data = (await res.json()) as {
        status?: number;
        durationMs?: number;
        body?: string;
        error?: string;
      };
      onChangeRestConnectors(
        restConnectors.map((c) =>
          c.id === conn.id
            ? {
                ...c,
                lastStatus: data.status ?? res.status,
                lastDurationMs: data.durationMs,
                lastResponse: data.error || data.body || '',
              }
            : c
        )
      );
    } finally {
      setRestBusyId(null);
    }
  };

  const handleImportMcpJson = () => {
    setJsonStatus(null);
    try {
      const parsed = JSON.parse(importJson) as {
        mcpServers?: Record<string, { url?: string; headers?: Record<string, string> }>;
      };
      const entries = Object.entries(parsed?.mcpServers || {});
      if (!entries.length) {
        setJsonStatus('No mcpServers entries with a url field were found.');
        return;
      }
      const added: McpServerConfig[] = [];
      for (const [name, cfg] of entries) {
        if (!cfg?.url) continue;
        added.push({
          id: uid('mcp'),
          name,
          url: cfg.url,
          transport: 'http',
          headers: cfg.headers || {},
          enabled: true,
          status: 'disconnected',
          tools: [],
          resources: [],
          prompts: [],
        });
      }
      onChangeMcpServers([...mcpServers, ...added]);
      setImportJson('');
      setJsonStatus(`Imported ${added.length} MCP server(s). Click Sync on each to discover tools.`);
    } catch {
      setJsonStatus('Invalid JSON format.');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-950 dark:text-white">
              Connections
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Attach remote MCP servers, local browser tools, and REST webhooks directly to your active model.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/70 overflow-x-auto max-w-full">
            {([
              ['apps', `Apps (${composioConnectedApps.length})`],
              ['mcp', 'MCP Servers'],
              ['local', 'Local Tools'],
              ['rest', 'REST & Webhooks'],
              ['json', 'MCP JSON'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === id
                    ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Composio Connected Apps & Website Search Tab */}
        {tab === 'apps' && (
          <div className="space-y-5">
            {!appServerConfigured && (
              <div className="rounded-xl border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/80 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="font-semibold">Composio API key not configured yet</div>
                <p>
                  To enable live one-click OAuth connections across 1,500+ apps, add{' '}
                  <code className="font-mono font-semibold">COMPOSIO_API_KEY</code> in{' '}
                  <strong>Settings → Secrets</strong>. Popular apps are listed below, and custom REST connectors or the built-in browser work immediately.
                </p>
              </div>
            )}

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={appQuery}
                    onChange={(e) => setAppQuery(e.target.value)}
                    placeholder="Search apps or websites (e.g. gmail, slack, notion, github, youtube.com)..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>

                <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setAppFilter('all')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                      appFilter === 'all'
                        ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    All apps
                  </button>
                  <button
                    type="button"
                    onClick={() => setAppFilter('connected')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                      appFilter === 'connected'
                        ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Connected ({composioConnectedApps.length})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void onRefreshComposioConnected?.();
                    void fetchApps(appQuery, appFilter);
                  }}
                  disabled={appsLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${appsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Click <strong>Connect</strong> on any app, then type <code className="font-mono">@appname</code> in chat (for example <code className="font-mono">@gmail</code> or <code className="font-mono">@github</code>) to run actions directly.
                </span>
                {onOpenWebsiteInBrowser && normalizeWebsiteCandidate(appQuery) && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = normalizeWebsiteCandidate(appQuery);
                        if (target) onOpenWebsiteInBrowser(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-medium"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Open {normalizeWebsiteCandidate(appQuery)} in Browser
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = normalizeWebsiteCandidate(appQuery);
                        if (target) {
                          setRestUrl(target);
                          setRestName(
                            appQuery
                              .trim()
                              .replace(/^https?:\/\//i, '')
                              .split('/')[0]
                              .replace(/[^a-zA-Z0-9_]/g, '_')
                          );
                          setTab('rest');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-slate-700 dark:text-slate-200"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add custom REST button
                    </button>
                  </div>
                )}
              </div>

              {appError && (
                <div className="text-xs text-rose-600 dark:text-rose-400">{appError}</div>
              )}
              {appBanner && (
                <div className="text-xs text-emerald-700 dark:text-emerald-300">{appBanner}</div>
              )}
            </div>

            {composioConnectedApps.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Quick chat shortcuts
                </div>
                <div className="flex flex-wrap gap-2">
                  {composioConnectedApps.map((app) => (
                    <button
                      key={`chip-${app.slug}`}
                      type="button"
                      onClick={() => onUseAppInChat?.(app.slug)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/20 transition-colors"
                    >
                      <AtSign className="w-3 h-3" />
                      <span>{app.slug}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {appResults.map((app) => {
                const pendingLink = connectLinks[app.slug];
                return (
                  <div
                    key={app.slug}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AppLogoBadge app={app} />
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                              {app.name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate">
                              @{app.slug}
                            </div>
                          </div>
                        </div>
                        {app.connected && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                            <Check className="w-3 h-3" />
                            Connected
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 min-h-[2rem]">
                        {app.description || `Connect ${app.name} actions via Composio.`}
                      </p>
                    </div>

                    <div className="space-y-2 pt-1">
                      {pendingLink && !app.connected && (
                        <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 flex items-center justify-between gap-2">
                          <a
                            href={pendingLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            Open sign-in
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              void onRefreshComposioConnected?.();
                              void fetchApps(appQuery, appFilter);
                            }}
                            className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline"
                          >
                            Check now
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {app.connected ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onUseAppInChat?.(app.slug)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 dark:bg-white text-white dark:text-slate-950"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              Use @{app.slug}
                            </button>
                            {app.connectedAccountId && (
                              <button
                                type="button"
                                onClick={() => void handleDisconnectApp(app)}
                                disabled={disconnectingSlug === app.slug}
                                title="Disconnect"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-50"
                              >
                                <Unplug className="w-3.5 h-3.5" />
                                {disconnectingSlug === app.slug ? '...' : 'Disconnect'}
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleConnectApp(app)}
                              disabled={connectingSlug === app.slug}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 dark:bg-white text-white dark:text-slate-950 disabled:opacity-50"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              {connectingSlug === app.slug ? 'Preparing...' : 'Connect'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onUseAppInChat?.(app.slug)}
                              title={`Mention @${app.slug} in chat`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              @{app.slug}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {!appsLoading && appResults.length === 0 && (
              <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-sm text-slate-500 space-y-2">
                <div>
                  {appFilter === 'connected'
                    ? 'No connected Composio apps yet. Switch to "All apps" and click Connect on any service.'
                    : 'No matching apps found in Composio.'}
                </div>
                {appQuery.trim() && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {onOpenWebsiteInBrowser && normalizeWebsiteCandidate(appQuery) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = normalizeWebsiteCandidate(appQuery);
                          if (target) onOpenWebsiteInBrowser(target);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 dark:bg-white text-white dark:text-slate-950"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        Open in OJ AI Browser
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const maybeUrl = normalizeWebsiteCandidate(appQuery);
                        if (maybeUrl) setRestUrl(maybeUrl);
                        setRestName(appQuery.trim().replace(/[^a-zA-Z0-9_]/g, '_'));
                        setTab('rest');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Create Custom REST Button
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* MCP Servers Tab */}
        {tab === 'mcp' && (
          <div className="space-y-8">
            <form
              onSubmit={handleAddMcp}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-4"
            >
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Add remote HTTP MCP server
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Supports public Streamable-HTTP and JSON-RPC 2.0 MCP endpoints. Connections are proxied server-side.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Server name</span>
                  <input
                    type="text"
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="docs-server"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Endpoint URL</span>
                  <input
                    type="url"
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    placeholder="https://example.com/mcp"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs text-slate-500">Optional headers (JSON)</span>
                <input
                  type="text"
                  value={mcpHeadersRaw}
                  onChange={(e) => setMcpHeadersRaw(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </label>
              {mcpFormError && <p className="text-xs text-rose-500">{mcpFormError}</p>}
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md accent-bg text-xs font-medium whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Connect server
              </button>
            </form>

            {mcpServers.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500 border-t border-slate-200 dark:border-slate-800">
                No remote MCP servers added yet. Add an HTTP MCP endpoint above, or use the built-in tools in the Local Tools tab.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                {mcpServers.map((server) => (
                  <div key={server.id} className="py-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                          <span>{server.name}</span>
                          <span className="text-slate-400 font-normal">·</span>
                          <span
                            className={`text-xs font-normal capitalize ${
                              server.status === 'connected'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : server.status === 'error'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500'
                            }`}
                          >
                            {server.status}
                          </span>
                          <span className="text-slate-400 font-normal">·</span>
                          <span className="text-xs font-normal text-slate-500 tabular-nums">
                            {server.tools.length} tools
                          </span>
                        </div>
                        <div className="text-xs font-mono text-slate-500 mt-0.5 truncate">
                          {server.url}
                        </div>
                        {server.lastError && (
                          <p className="text-xs text-rose-500 mt-1">{server.lastError}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 mr-2">
                          <input
                            type="checkbox"
                            checked={server.enabled}
                            onChange={(e) =>
                              onChangeMcpServers(
                                mcpServers.map((s) =>
                                  s.id === server.id ? { ...s, enabled: e.target.checked } : s
                                )
                              )
                            }
                          />
                          Active
                        </label>
                        <button
                          type="button"
                          onClick={() => connectMcpServer(server)}
                          disabled={mcpBusyId === server.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${mcpBusyId === server.id ? 'animate-spin' : ''}`}
                          />
                          Sync
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeMcpServers(mcpServers.filter((s) => s.id !== server.id))
                          }
                          className="p-1.5 text-slate-400 hover:text-rose-500"
                          title="Remove server"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {server.tools.length > 0 && (
                      <div className="space-y-3 pl-2">
                        {server.tools.map((tool) => {
                          const key = `${server.id}:${tool.name}`;
                          return (
                            <div
                              key={tool.name}
                              className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                                    {tool.name}
                                  </span>
                                  <p className="text-xs text-slate-500 mt-0.5">{tool.description}</p>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={tool.enabled}
                                  title="Expose tool to chat"
                                  onChange={(e) =>
                                    onChangeMcpServers(
                                      mcpServers.map((s) =>
                                        s.id === server.id
                                          ? {
                                              ...s,
                                              tools: s.tools.map((t) =>
                                                t.name === tool.name
                                                  ? { ...t, enabled: e.target.checked }
                                                  : t
                                              ),
                                            }
                                          : s
                                      )
                                    )
                                  }
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={mcpCallArgs[key] ?? '{}'}
                                  onChange={(e) =>
                                    setMcpCallArgs((p) => ({ ...p, [key]: e.target.value }))
                                  }
                                  className="flex-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                                  placeholder='{"query": "test"}'
                                />
                                <button
                                  type="button"
                                  onClick={() => handleTestMcpTool(server, tool.name)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                                >
                                  <Play className="w-3 h-3" />
                                  Test
                                </button>
                              </div>
                              {mcpCallOutput[key] && (
                                <pre className="p-2 rounded bg-slate-950 text-slate-200 text-[11px] font-mono overflow-x-auto max-h-40">
                                  {mcpCallOutput[key]}
                                </pre>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Local Tools Tab */}
        {tab === 'local' && (
          <div className="space-y-8">
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {localTools.map((tool) => (
                <div key={tool.id} className="py-3.5 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                        {tool.name}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs text-slate-500">
                        {tool.builtIn ? 'Built-in browser tool' : 'Custom sandbox tool'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      {tool.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={tool.enabled}
                        onChange={(e) =>
                          onChangeLocalTools(
                            localTools.map((t) =>
                              t.id === tool.id ? { ...t, enabled: e.target.checked } : t
                            )
                          )
                        }
                      />
                      Enabled
                    </label>
                    {!tool.builtIn && (
                      <button
                        type="button"
                        onClick={() => onChangeLocalTools(localTools.filter((t) => t.id !== tool.id))}
                        className="p-1 text-slate-400 hover:text-rose-500"
                        title="Delete custom tool"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddLocalTool}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-4"
            >
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Create custom in-browser tool
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Runs in an isolated Web Worker sandbox with <code className="font-mono">args</code> and <code className="font-mono">console</code> available.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Tool identifier</span>
                  <input
                    type="text"
                    value={toolName}
                    onChange={(e) => setToolName(e.target.value)}
                    placeholder="text_stats"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Description</span>
                  <input
                    type="text"
                    value={toolDesc}
                    onChange={(e) => setToolDesc(e.target.value)}
                    placeholder="Computes character length and uppercase preview."
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Parameters JSON schema</span>
                  <textarea
                    rows={6}
                    value={toolSchemaRaw}
                    onChange={(e) => setToolSchemaRaw(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">JavaScript handler body</span>
                  <textarea
                    rows={6}
                    value={toolCode}
                    onChange={(e) => setToolCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                  />
                </label>
              </div>
              {toolError && <p className="text-xs text-rose-500">{toolError}</p>}
              {toolTestResult && (
                <pre className="p-2.5 rounded bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto">
                  {toolTestResult}
                </pre>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md accent-bg text-xs font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save tool
                </button>
                <button
                  type="button"
                  onClick={handleTestLocalDraft}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Play className="w-3.5 h-3.5" />
                  Test in sandbox
                </button>
              </div>
            </form>
          </div>
        )}

        {/* REST & Webhooks Tab */}
        {tab === 'rest' && (
          <div className="space-y-8">
            <form
              onSubmit={handleAddRest}
              className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-4"
            >
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Add REST API or webhook connector
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Requests route through the server-side proxy with public-host validation.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Method</span>
                  <select
                    value={restMethod}
                    onChange={(e) => setRestMethod(e.target.value as RestConnector['method'])}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                  >
                    {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 sm:col-span-3">
                  <span className="text-xs text-slate-500">Endpoint URL</span>
                  <input
                    type="url"
                    value={restUrl}
                    onChange={(e) => setRestUrl(e.target.value)}
                    placeholder="https://api.github.com/zen"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Tool name</span>
                  <input
                    type="text"
                    value={restName}
                    onChange={(e) => setRestName(e.target.value)}
                    placeholder="github_zen"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Description</span>
                  <input
                    type="text"
                    value={restDesc}
                    onChange={(e) => setRestDesc(e.target.value)}
                    placeholder="Returns a short GitHub engineering principle."
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Headers (JSON)</span>
                  <input
                    type="text"
                    value={restHeadersRaw}
                    onChange={(e) => setRestHeadersRaw(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-slate-500">Request body template (optional)</span>
                  <input
                    type="text"
                    value={restBody}
                    onChange={(e) => setRestBody(e.target.value)}
                    placeholder='{"text": "{{input}}"}'
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                  />
                </label>
              </div>
              {restError && <p className="text-xs text-rose-500">{restError}</p>}
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md accent-bg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Add connector
              </button>
            </form>

            {restConnectors.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500 border-t border-slate-200 dark:border-slate-800">
                No REST connectors configured yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                {restConnectors.map((conn) => (
                  <div key={conn.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                            {conn.name}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-xs font-mono text-slate-500">{conn.method}</span>
                          {conn.lastStatus !== undefined && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span className="text-xs font-mono tabular-nums text-slate-500">
                                HTTP {conn.lastStatus}
                                {conn.lastDurationMs !== undefined ? ` (${conn.lastDurationMs}ms)` : ''}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-xs font-mono text-slate-500 truncate mt-0.5">
                          {conn.url}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                          <input
                            type="checkbox"
                            checked={conn.exposeAsTool}
                            onChange={(e) =>
                              onChangeRestConnectors(
                                restConnectors.map((c) =>
                                  c.id === conn.id ? { ...c, exposeAsTool: e.target.checked } : c
                                )
                              )
                            }
                          />
                          AI tool
                        </label>
                        <button
                          type="button"
                          onClick={() => handleTestRest(conn)}
                          disabled={restBusyId === conn.id}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          {restBusyId === conn.id ? 'Testing…' : 'Test'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeRestConnectors(restConnectors.filter((c) => c.id !== conn.id))
                          }
                          className="p-1 text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    {conn.lastResponse && (
                      <pre className="p-3 rounded-md bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
                        {conn.lastResponse}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* MCP JSON Config Tab */}
        {tab === 'json' && (
          <div className="space-y-6">
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Current mcpServers JSON
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(exportedMcpJson).catch(() => {});
                    setCopiedJson(true);
                    window.setTimeout(() => setCopiedJson(false), 1600);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedJson ? 'Copied' : 'Copy JSON'}
                </button>
              </div>
              <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto">
                {exportedMcpJson}
              </pre>
            </section>

            <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Import mcpServers configuration
              </h2>
              <textarea
                rows={7}
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder={'{\n  "mcpServers": {\n    "my-server": { "url": "https://example.com/mcp" }\n  }\n}'}
                className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
              />
              {jsonStatus && <p className="text-xs text-slate-500">{jsonStatus}</p>}
              <button
                type="button"
                onClick={handleImportMcpJson}
                className="px-4 py-2 rounded-md accent-bg text-xs font-medium"
              >
                Import servers
              </button>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
