import { AppSettings, McpServerConfig, OpenRouterModel, VfsMap } from '../types';
import {
  baseName,
  copyNode,
  formatBytes,
  formatContext,
  formatTree,
  listChildren,
  makeDir,
  normalizePath,
  removeNode,
  writeFile,
} from './vfs';
import { runSandboxedJs } from './sandbox';

export interface TerminalContext {
  cwd: string;
  setCwd: (cwd: string) => void;
  vfs: VfsMap;
  setVfs: (vfs: VfsMap) => void;
  history: string[];
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  models: OpenRouterModel[];
  activeModelId: string;
  setActiveModelId: (id: string) => void;
  mcpServers: McpServerConfig[];
  onExportWorkspace: () => void;
  onClearScreen: () => void;
  onOpenFile?: (path: string) => void;
  onOpenBrowser?: (opts: {
    mode: 'google' | 'reader' | 'app';
    query?: string;
    url?: string;
    path?: string;
  }) => void;
  onAskModel?: (prompt: string) => Promise<string>;
}

export interface TerminalRunResult {
  output: string;
  isError?: boolean;
  nextCwd?: string;
}

function tokenizeArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && !quote) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      continue;
    }
    if (/\s/.test(ch) && !quote) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function expandEnvVars(str: string, env: Record<string, string>, cwd: string): string {
  return str.replace(/\$([A-Z_][A-Z0-9_]*)/g, (_, key) => {
    if (key === 'PWD') return cwd;
    return env[key] ?? '';
  });
}

function splitRedirection(raw: string): { cmdPart: string; redirect?: { mode: '>' | '>>'; target: string } } {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if ((ch === '"' || ch === "'") && !quote) quote = ch;
    else if (ch === quote) quote = null;
    else if (!quote && ch === '>') {
      const append = raw[i + 1] === '>';
      const cmdPart = raw.slice(0, i).trim();
      const target = raw.slice(i + (append ? 2 : 1)).trim();
      return { cmdPart, redirect: { mode: append ? '>>' : '>', target } };
    }
  }
  return { cmdPart: raw };
}

export const KNOWN_COMMANDS = [
  'help',
  'ls',
  'cd',
  'pwd',
  'cat',
  'echo',
  'touch',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'tree',
  'grep',
  'wc',
  'head',
  'tail',
  'find',
  'stat',
  'open',
  'node',
  'js',
  'json',
  'base64',
  'hash',
  'calc',
  'search',
  'google',
  'browse',
  'preview',
  'fetch',
  'models',
  'model',
  'ask',
  'mcp',
  'theme',
  'accent',
  'env',
  'export',
  'alias',
  'date',
  'whoami',
  'uname',
  'history',
  'clear',
];

export async function executeTerminalCommand(
  rawInput: string,
  ctx: TerminalContext
): Promise<TerminalRunResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) return { output: '' };

  const { cmdPart, redirect } = splitRedirection(trimmed);
  let expanded = expandEnvVars(cmdPart, ctx.settings.envVars, ctx.cwd);
  let parts = tokenizeArgs(expanded);
  if (!parts.length) return { output: '' };

  // Expand single-level alias
  const aliasCmd = ctx.settings.aliases[parts[0]];
  if (aliasCmd) {
    expanded = `${aliasCmd} ${parts.slice(1).join(' ')}`.trim();
    parts = tokenizeArgs(expanded);
  }

  const cmd = parts[0];
  const args = parts.slice(1);
  let result: TerminalRunResult = { output: '' };

  const applyVfsWrite = (targetPath: string, content: string, append: boolean) => {
    const norm = normalizePath(targetPath, ctx.cwd);
    const prev = ctx.vfs[norm]?.type === 'file' ? ctx.vfs[norm].content ?? '' : '';
    const nextContent = append ? prev + content : content;
    ctx.setVfs(writeFile(ctx.vfs, norm, nextContent));
  };

  switch (cmd) {
    case 'help': {
      result = {
        output: [
          'Filesystem & Shell',
          '  ls [-la] [dir]       List files and directories',
          '  cd <dir>             Change directory',
          '  pwd                  Print working directory',
          '  tree [dir]           Print directory tree',
          '  cat <file>           Display file contents',
          '  echo <text> [> f]    Print text or redirect to file (> / >>)',
          '  touch <file>         Create an empty file',
          '  mkdir <dir>          Create a directory',
          '  rm [-r] <path>       Remove file or directory',
          '  cp <src> <dst>       Copy file or directory',
          '  mv <src> <dst>       Move or rename file/directory',
          '  grep <term> <file>   Search matching lines in a file',
          '  find [term]          Find paths containing term',
          '  head / tail <file>   Show first or last 10 lines',
          '  wc <file>            Count lines, words, characters',
          '  stat <path>          Show file metadata',
          '  open <file>          Open file in the Files editor',
          '',
          'Runtime & Utilities',
          '  node <file>          Run a JavaScript file in the isolated sandbox',
          '  js <expr>            Evaluate a JavaScript expression in the sandbox',
          '  json <file>          Validate and pretty-print a JSON file',
          '  hash <text>          Compute SHA-256 digest using Web Crypto',
          '  base64 enc|dec <txt> Encode or decode Base64 text',
          '  calc <expr>          Evaluate math expression in sandbox',
          '  search <query>       Search the live web and list top results',
          '  google <query>       Open Google search in the built-in browser',
          '  browse <url|query>   Open a URL, local app, or Google search in browser',
          '  preview <file>       Open a local HTML app in the App Tester viewport',
          '  fetch <url>          Fetch public URL as plain text via proxy',
          '',
          'Workbench & OpenRouter',
          '  models [filter]      List live OpenRouter free models',
          '  model [id]           Show or switch active model',
          '  ask <prompt>         Send a prompt to the active free model',
          '  mcp                  List connected MCP servers and tools',
          '  theme <dark|light>   Switch color theme',
          '  accent <name>        indigo | teal | cobalt | amber | plum',
          '  env / export K=V     Inspect or set shell variables',
          '  alias [name=cmd]     List or set command aliases',
          '  history              Show recent commands',
          '  clear                Clear terminal output',
        ].join('\n'),
      };
      break;
    }

    case 'clear': {
      ctx.onClearScreen();
      return { output: '' };
    }

    case 'pwd': {
      result = { output: ctx.cwd };
      break;
    }

    case 'whoami': {
      result = { output: ctx.settings.envVars.USER || 'local' };
      break;
    }

    case 'date': {
      result = { output: new Date().toString() };
      break;
    }

    case 'uname': {
      result = { output: 'OJAIBrowserShell 1.0 (local-sandbox)' };
      break;
    }

    case 'history': {
      result = {
        output: ctx.history.map((h, i) => `${String(i + 1).padStart(3, ' ')}  ${h}`).join('\n'),
      };
      break;
    }

    case 'env': {
      const merged: Record<string, string> = { ...ctx.settings.envVars, PWD: ctx.cwd, MODEL: ctx.activeModelId };
      result = {
        output: Object.entries(merged)
          .map(([k, v]) => `${k}=${v}`)
          .join('\n'),
      };
      break;
    }

    case 'export': {
      if (!args.length) {
        ctx.onExportWorkspace();
        result = { output: 'Exported workspace backup JSON.' };
        break;
      }
      const pair = args.join(' ');
      const eq = pair.indexOf('=');
      if (eq <= 0) {
        result = { output: 'Usage: export KEY=VALUE (or run "export" with no args to download backup)', isError: true };
        break;
      }
      const key = pair.slice(0, eq).trim().toUpperCase();
      const val = pair.slice(eq + 1);
      ctx.updateSettings({ envVars: { ...ctx.settings.envVars, [key]: val } });
      result = { output: `Set ${key}=${val}` };
      break;
    }

    case 'alias': {
      if (!args.length) {
        result = {
          output: Object.entries(ctx.settings.aliases)
            .map(([k, v]) => `alias ${k}='${v}'`)
            .join('\n') || '(no aliases)',
        };
        break;
      }
      const raw = args.join(' ');
      const eq = raw.indexOf('=');
      if (eq <= 0) {
        result = { output: 'Usage: alias name=command', isError: true };
        break;
      }
      const k = raw.slice(0, eq).trim();
      const v = raw.slice(eq + 1).trim();
      ctx.updateSettings({ aliases: { ...ctx.settings.aliases, [k]: v } });
      result = { output: `Alias added: ${k}='${v}'` };
      break;
    }

    case 'echo': {
      result = { output: args.join(' ') };
      break;
    }

    case 'ls': {
      const long = args.some((a) => a.startsWith('-') && a.includes('l'));
      const pathArg = args.find((a) => !a.startsWith('-'));
      const target = normalizePath(pathArg || ctx.cwd, ctx.cwd);
      const node = ctx.vfs[target];
      if (!node) {
        result = { output: `ls: cannot access '${target}': No such file or directory`, isError: true };
        break;
      }
      if (node.type === 'file') {
        result = { output: long ? `-rw-r--r--  ${formatBytes(node.content?.length ?? 0).padStart(8)}  ${baseName(target)}` : baseName(target) };
        break;
      }
      const items = listChildren(ctx.vfs, target);
      if (!items.length) {
        result = { output: '' };
        break;
      }
      if (long) {
        result = {
          output: items
            .map((it) => {
              const mode = it.type === 'dir' ? 'drwxr-xr-x' : '-rw-r--r--';
              const sz = it.type === 'dir' ? '-'.padStart(8) : formatBytes(it.size).padStart(8);
              const ts = new Date(it.updatedAt).toLocaleString();
              return `${mode}  ${sz}  ${ts}  ${it.name}${it.type === 'dir' ? '/' : ''}`;
            })
            .join('\n'),
        };
      } else {
        result = {
          output: items.map((it) => `${it.name}${it.type === 'dir' ? '/' : ''}`).join('  '),
        };
      }
      break;
    }

    case 'cd': {
      const target = normalizePath(args[0] || ctx.settings.envVars.HOME || '/workspace', ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'dir') {
        result = { output: `cd: ${target}: No such directory`, isError: true };
        break;
      }
      ctx.setCwd(target);
      result = { output: '', nextCwd: target };
      break;
    }

    case 'tree': {
      const target = normalizePath(args[0] || ctx.cwd, ctx.cwd);
      if (!ctx.vfs[target] || ctx.vfs[target].type !== 'dir') {
        result = { output: `tree: ${target}: No such directory`, isError: true };
        break;
      }
      result = { output: [target, ...formatTree(ctx.vfs, target)].join('\n') };
      break;
    }

    case 'cat': {
      if (!args[0]) {
        result = { output: 'Usage: cat <file>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      const node = ctx.vfs[target];
      if (!node) result = { output: `cat: ${target}: No such file`, isError: true };
      else if (node.type === 'dir') result = { output: `cat: ${target}: Is a directory`, isError: true };
      else result = { output: node.content ?? '' };
      break;
    }

    case 'touch': {
      if (!args[0]) {
        result = { output: 'Usage: touch <file>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      if (ctx.vfs[target]) {
        ctx.setVfs({ ...ctx.vfs, [target]: { ...ctx.vfs[target], updatedAt: Date.now() } });
      } else {
        ctx.setVfs(writeFile(ctx.vfs, target, ''));
      }
      result = { output: `Updated ${target}` };
      break;
    }

    case 'mkdir': {
      if (!args[0]) {
        result = { output: 'Usage: mkdir <dir>', isError: true };
        break;
      }
      const target = normalizePath(args.find((a) => !a.startsWith('-')) || '', ctx.cwd);
      ctx.setVfs(makeDir(ctx.vfs, target));
      result = { output: `Created ${target}` };
      break;
    }

    case 'rm': {
      const recursive = args.some((a) => a.startsWith('-') && (a.includes('r') || a.includes('R')));
      const targetArg = args.find((a) => !a.startsWith('-'));
      if (!targetArg) {
        result = { output: 'Usage: rm [-r] <path>', isError: true };
        break;
      }
      const target = normalizePath(targetArg, ctx.cwd);
      const res = removeNode(ctx.vfs, target, recursive);
      if (res.error) result = { output: `rm: ${res.error}`, isError: true };
      else {
        ctx.setVfs(res.vfs);
        result = { output: `Removed ${target}` };
      }
      break;
    }

    case 'cp': {
      if (args.length < 2) {
        result = { output: 'Usage: cp <src> <dst>', isError: true };
        break;
      }
      const res = copyNode(ctx.vfs, normalizePath(args[0], ctx.cwd), normalizePath(args[1], ctx.cwd));
      if (res.error) result = { output: `cp: ${res.error}`, isError: true };
      else {
        ctx.setVfs(res.vfs);
        result = { output: `Copied ${args[0]} -> ${args[1]}` };
      }
      break;
    }

    case 'mv': {
      if (args.length < 2) {
        result = { output: 'Usage: mv <src> <dst>', isError: true };
        break;
      }
      const src = normalizePath(args[0], ctx.cwd);
      const dst = normalizePath(args[1], ctx.cwd);
      const copied = copyNode(ctx.vfs, src, dst);
      if (copied.error) {
        result = { output: `mv: ${copied.error}`, isError: true };
        break;
      }
      const removed = removeNode(copied.vfs, src, true);
      if (removed.error) {
        result = { output: `mv: ${removed.error}`, isError: true };
        break;
      }
      ctx.setVfs(removed.vfs);
      result = { output: `Moved ${src} -> ${dst}` };
      break;
    }

    case 'grep': {
      if (args.length < 2) {
        result = { output: 'Usage: grep <pattern> <file>', isError: true };
        break;
      }
      const pattern = args[0].toLowerCase();
      const target = normalizePath(args[1], ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'file') {
        result = { output: `grep: ${target}: No such file`, isError: true };
        break;
      }
      const matches = (node.content ?? '')
        .split('\n')
        .map((line, i) => ({ line, num: i + 1 }))
        .filter((x) => x.line.toLowerCase().includes(pattern))
        .map((x) => `${x.num}: ${x.line}`);
      result = { output: matches.join('\n') || '(no matches)' };
      break;
    }

    case 'find': {
      const q = (args[0] || '').toLowerCase();
      const hits = Object.keys(ctx.vfs)
        .filter((k) => !q || k.toLowerCase().includes(q))
        .sort();
      result = { output: hits.join('\n') || '(no matches)' };
      break;
    }

    case 'head':
    case 'tail': {
      const targetArg = args.find((a) => !a.startsWith('-'));
      if (!targetArg) {
        result = { output: `Usage: ${cmd} <file>`, isError: true };
        break;
      }
      const target = normalizePath(targetArg, ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'file') {
        result = { output: `${cmd}: ${target}: No such file`, isError: true };
        break;
      }
      const lines = (node.content ?? '').split('\n');
      result = { output: (cmd === 'head' ? lines.slice(0, 10) : lines.slice(-10)).join('\n') };
      break;
    }

    case 'wc': {
      if (!args[0]) {
        result = { output: 'Usage: wc <file>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'file') {
        result = { output: `wc: ${target}: No such file`, isError: true };
        break;
      }
      const content = node.content ?? '';
      const lines = content ? content.split('\n').length : 0;
      const words = content.trim() ? content.trim().split(/\s+/).length : 0;
      result = { output: `${lines} lines  ${words} words  ${content.length} chars  ${target}` };
      break;
    }

    case 'stat': {
      const target = normalizePath(args[0] || ctx.cwd, ctx.cwd);
      const node = ctx.vfs[target];
      if (!node) {
        result = { output: `stat: ${target}: No such file or directory`, isError: true };
        break;
      }
      result = {
        output: [
          `Path:     ${target}`,
          `Type:     ${node.type}`,
          node.type === 'file' ? `Size:     ${formatBytes(node.content?.length ?? 0)}` : `Children: ${listChildren(ctx.vfs, target).length}`,
          `Modified: ${new Date(node.updatedAt).toLocaleString()}`,
        ].join('\n'),
      };
      break;
    }

    case 'open': {
      if (!args[0]) {
        result = { output: 'Usage: open <file>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      if (!ctx.vfs[target] || ctx.vfs[target].type !== 'file') {
        result = { output: `open: ${target}: No such file`, isError: true };
        break;
      }
      ctx.onOpenFile?.(target);
      result = { output: `Opened ${target} in Files view.` };
      break;
    }

    case 'node': {
      if (!args[0]) {
        result = { output: 'Usage: node <file.js>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'file') {
        result = { output: `node: ${target}: No such file`, isError: true };
        break;
      }
      const run = await runSandboxedJs(node.content ?? '');
      result = {
        output: run.ok ? run.output : `${run.output ? run.output + '\n' : ''}Error: ${run.error}`,
        isError: !run.ok,
      };
      break;
    }

    case 'js':
    case 'calc': {
      const code = args.join(' ');
      if (!code) {
        result = { output: `Usage: ${cmd} <expression>`, isError: true };
        break;
      }
      const wrapped = code.includes(';') || code.includes('return ') || code.includes('console.') ? code : `return (${code});`;
      const run = await runSandboxedJs(wrapped);
      result = {
        output: run.ok ? run.output : `Error: ${run.error}`,
        isError: !run.ok,
      };
      break;
    }

    case 'json': {
      if (!args[0]) {
        result = { output: 'Usage: json <file>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'file') {
        result = { output: `json: ${target}: No such file`, isError: true };
        break;
      }
      try {
        const parsed = JSON.parse(node.content ?? '');
        result = { output: JSON.stringify(parsed, null, 2) };
      } catch (e) {
        result = { output: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}`, isError: true };
      }
      break;
    }

    case 'hash': {
      const text = args.join(' ');
      if (!text) {
        result = { output: 'Usage: hash <text>', isError: true };
        break;
      }
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      result = { output: hex };
      break;
    }

    case 'base64': {
      const mode = args[0];
      const text = args.slice(1).join(' ');
      if (!mode || !text) {
        result = { output: 'Usage: base64 enc|dec <text>', isError: true };
        break;
      }
      try {
        if (mode === 'enc') {
          result = { output: btoa(unescape(encodeURIComponent(text))) };
        } else if (mode === 'dec') {
          result = { output: decodeURIComponent(escape(atob(text))) };
        } else {
          result = { output: 'Usage: base64 enc|dec <text>', isError: true };
        }
      } catch {
        result = { output: 'Invalid Base64 input.', isError: true };
      }
      break;
    }

    case 'search': {
      const query = args.join(' ').trim();
      if (!query) {
        result = { output: 'Usage: search <query>', isError: true };
        break;
      }
      try {
        const res = await fetch('/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, limit: 6 }),
        });
        const data = (await res.json()) as {
          results?: { title: string; url: string; snippet: string }[];
          error?: string;
        };
        if (!res.ok) {
          result = { output: `search: ${data.error || 'Search failed'}`, isError: true };
        } else if (!data.results?.length) {
          result = { output: `No results found for "${query}".` };
        } else {
          result = {
            output: data.results
              .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ''}`)
              .join('\n\n'),
          };
        }
      } catch (err) {
        result = { output: `search: ${err instanceof Error ? err.message : 'Network error'}`, isError: true };
      }
      break;
    }

    case 'google': {
      const query = args.join(' ').trim();
      if (!ctx.onOpenBrowser) {
        result = { output: 'Built-in browser is not available.', isError: true };
        break;
      }
      ctx.onOpenBrowser({ mode: 'google', query });
      result = {
        output: query
          ? `Opened built-in Google browser searching for "${query}".`
          : 'Opened built-in Google browser.',
      };
      break;
    }

    case 'browse': {
      const raw = args.join(' ').trim();
      if (!ctx.onOpenBrowser) {
        result = { output: 'Built-in browser is not available.', isError: true };
        break;
      }
      if (!raw) {
        ctx.onOpenBrowser({ mode: 'google', query: '' });
        result = { output: 'Opened built-in Google browser.' };
        break;
      }
      if (raw.startsWith('local://') || raw.startsWith('/workspace/')) {
        const target = normalizePath(raw.replace(/^local:\/\//, ''), ctx.cwd);
        ctx.onOpenBrowser({ mode: 'app', path: target });
        result = { output: `Opened ${target} in App Tester.` };
        break;
      }
      if (/^https?:\/\//i.test(raw)) {
        ctx.onOpenBrowser({ mode: 'reader', url: raw });
        result = { output: `Opened ${raw} in built-in browser reader.` };
        break;
      }
      if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(raw) && !raw.includes(' ')) {
        const url = `https://${raw}`;
        ctx.onOpenBrowser({ mode: 'reader', url });
        result = { output: `Opened ${url} in built-in browser reader.` };
        break;
      }
      ctx.onOpenBrowser({ mode: 'google', query: raw });
      result = { output: `Opened built-in Google browser searching for "${raw}".` };
      break;
    }

    case 'preview': {
      if (!args[0]) {
        result = { output: 'Usage: preview <file.html>', isError: true };
        break;
      }
      const target = normalizePath(args[0], ctx.cwd);
      const node = ctx.vfs[target];
      if (!node || node.type !== 'file') {
        result = { output: `preview: ${target}: No such file`, isError: true };
        break;
      }
      if (!ctx.onOpenBrowser) {
        result = { output: 'Built-in browser is not available.', isError: true };
        break;
      }
      ctx.onOpenBrowser({ mode: 'app', path: target });
      result = { output: `Opened ${target} in App Tester.` };
      break;
    }

    case 'fetch': {
      const url = args[0];
      if (!url) {
        result = { output: 'Usage: fetch <https://...>', isError: true };
        break;
      }
      try {
        const res = await fetch('/api/fetch-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const data = (await res.json()) as { title?: string; text?: string; error?: string; status?: number };
        if (!res.ok) result = { output: `fetch: ${data.error || 'Request failed'}`, isError: true };
        else result = { output: `${data.title ? data.title + '\n---\n' : ''}${(data.text || '').slice(0, 4000)}` };
      } catch (err) {
        result = { output: `fetch: ${err instanceof Error ? err.message : 'Network error'}`, isError: true };
      }
      break;
    }

    case 'models': {
      const filter = args.join(' ').toLowerCase();
      const matched = ctx.models
        .filter((m) => !filter || m.id.toLowerCase().includes(filter) || m.name.toLowerCase().includes(filter))
        .slice(0, 20);
      if (!matched.length) {
        result = { output: filter ? `No free models match "${filter}".` : 'No models loaded yet.' };
        break;
      }
      result = {
        output: matched
          .map((m) => {
            const active = m.id === ctx.activeModelId ? '*' : ' ';
            const caps = [
              m.supportsTools ? 'tools' : '',
              m.supportsVision ? 'vision' : '',
              m.supportsReasoning ? 'reason' : '',
            ]
              .filter(Boolean)
              .join(',');
            return `${active} ${m.id.padEnd(42)} ${formatContext(m.contextLength).padStart(5)}  ${caps}`;
          })
          .join('\n'),
      };
      break;
    }

    case 'model': {
      if (!args[0]) {
        result = { output: `Active model: ${ctx.activeModelId || '(none selected)'}` };
        break;
      }
      const next = args[0];
      const match = ctx.models.find((m) => m.id === next || m.id.toLowerCase().includes(next.toLowerCase()));
      const selected = match?.id || next;
      ctx.setActiveModelId(selected);
      result = { output: `Switched active model to ${selected}` };
      break;
    }

    case 'ask': {
      const prompt = args.join(' ');
      if (!prompt) {
        result = { output: 'Usage: ask <prompt>', isError: true };
        break;
      }
      if (!ctx.onAskModel) {
        result = { output: 'Model invocation is not connected.', isError: true };
        break;
      }
      const reply = await ctx.onAskModel(prompt);
      result = { output: reply };
      break;
    }

    case 'mcp': {
      if (!ctx.mcpServers.length) {
        result = { output: 'No remote MCP servers configured yet. Add one in Connections.' };
        break;
      }
      result = {
        output: ctx.mcpServers
          .map((s) => `${s.name} [${s.status}] — ${s.tools.length} tool(s)\n  ${s.url}`)
          .join('\n'),
      };
      break;
    }

    case 'theme': {
      const mode = args[0];
      if (mode !== 'dark' && mode !== 'light') {
        result = { output: `Current theme: ${ctx.settings.theme}. Usage: theme <dark|light>` };
        break;
      }
      ctx.updateSettings({ theme: mode });
      result = { output: `Theme set to ${mode}.` };
      break;
    }

    case 'accent': {
      const allowed = ['indigo', 'teal', 'cobalt', 'amber', 'plum'] as const;
      const val = args[0] as (typeof allowed)[number];
      if (!allowed.includes(val)) {
        result = { output: `Current accent: ${ctx.settings.accent}. Usage: accent <indigo|teal|cobalt|amber|plum>` };
        break;
      }
      ctx.updateSettings({ accent: val });
      result = { output: `Accent set to ${val}.` };
      break;
    }

    default: {
      result = { output: `${cmd}: command not found. Type "help" for available commands.`, isError: true };
    }
  }

  if (redirect && !result.isError && redirect.target) {
    applyVfsWrite(redirect.target, result.output + (redirect.mode === '>>' ? '\n' : '\n'), redirect.mode === '>>');
    return { output: `Wrote output to ${normalizePath(redirect.target, ctx.cwd)}` };
  }

  return result;
}

export function getTabCompletions(input: string, ctx: { cwd: string; vfs: VfsMap }): string[] {
  const parts = input.split(/\s+/);
  if (parts.length <= 1) {
    const prefix = parts[0] || '';
    return KNOWN_COMMANDS.filter((c) => c.startsWith(prefix)).slice(0, 8);
  }
  const last = parts[parts.length - 1];
  const slashIdx = last.lastIndexOf('/');
  const dirPart = slashIdx === -1 ? ctx.cwd : last.slice(0, slashIdx) || '/';
  const namePart = slashIdx === -1 ? last : last.slice(slashIdx + 1);
  const children = listChildren(ctx.vfs, normalizePath(dirPart, ctx.cwd));
  return children
    .filter((c) => c.name.startsWith(namePart))
    .map((c) => {
      const base = slashIdx === -1 ? '' : last.slice(0, slashIdx + 1);
      return `${base}${c.name}${c.type === 'dir' ? '/' : ''}`;
    })
    .slice(0, 8);
}
