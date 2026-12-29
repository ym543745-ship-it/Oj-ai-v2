import { UserFork, UserForkSnapshot } from '../types';
import { runSandboxedJs } from './sandbox';

const MAX_CSS_BYTES = 40_000;
const MAX_CODE_BYTES = 24_000;
const MAX_HISTORY = 15;
const USER_CSS_STYLE_ID = 'oj-user-css';

export const DEFAULT_USER_FORK: UserFork = {
  enabled: true,
  appTitle: '',
  welcomeMessage: '',
  accentHex: '',
  customCss: '',
  userCode: '',
  updatedAt: 0,
  history: [],
};

export function sanitizeHexColor(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) return trimmed;
  return '';
}

export function sanitizeUserCss(raw: string): string {
  let css = String(raw || '').slice(0, MAX_CSS_BYTES);
  // Prevent external stylesheet exfiltration, script execution, and breaking out of <style>
  css = css
    .replace(/<\/?style[^>]*>/gi, '')
    .replace(/@import\b[^;]*;?/gi, '/* @import blocked */')
    .replace(/expression\s*\(/gi, '/* expression blocked */(')
    .replace(/javascript\s*:/gi, '/* js blocked */:')
    .replace(/vbscript\s*:/gi, '/* vbs blocked */:')
    .replace(/behavior\s*:/gi, '/* behavior blocked */:')
    .replace(/-moz-binding\s*:/gi, '/* binding blocked */:');
  return css;
}

export function sanitizeUserCode(raw: string): string {
  return String(raw || '').slice(0, MAX_CODE_BYTES);
}

export function createForkSnapshot(fork: UserFork, summary: string): UserForkSnapshot {
  return {
    id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    summary: (summary || 'Updated local AI code').slice(0, 120),
    appTitle: fork.appTitle,
    welcomeMessage: fork.welcomeMessage,
    accentHex: fork.accentHex,
    customCss: fork.customCss,
    userCode: fork.userCode,
  };
}

export function applyForkUpdate(
  current: UserFork,
  patch: Partial<Pick<UserFork, 'enabled' | 'appTitle' | 'welcomeMessage' | 'accentHex' | 'customCss' | 'userCode'>>,
  summary: string
): UserFork {
  const hasContentChange =
    (patch.appTitle !== undefined && patch.appTitle !== current.appTitle) ||
    (patch.welcomeMessage !== undefined && patch.welcomeMessage !== current.welcomeMessage) ||
    (patch.accentHex !== undefined && patch.accentHex !== current.accentHex) ||
    (patch.customCss !== undefined && patch.customCss !== current.customCss) ||
    (patch.userCode !== undefined && patch.userCode !== current.userCode);

  const now = Date.now();
  const latest = current.history[0];
  const shouldCoalesce =
    latest &&
    latest.summary === summary &&
    now - latest.timestamp < 4000;
  const history = hasContentChange
    ? shouldCoalesce
      ? current.history
      : [createForkSnapshot(current, summary), ...current.history].slice(0, MAX_HISTORY)
    : current.history;

  return {
    ...current,
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    appTitle:
      patch.appTitle !== undefined ? String(patch.appTitle).trim().slice(0, 48) : current.appTitle,
    welcomeMessage:
      patch.welcomeMessage !== undefined
        ? String(patch.welcomeMessage).trim().slice(0, 120)
        : current.welcomeMessage,
    accentHex:
      patch.accentHex !== undefined ? sanitizeHexColor(patch.accentHex) : current.accentHex,
    customCss:
      patch.customCss !== undefined ? sanitizeUserCss(patch.customCss) : current.customCss,
    userCode:
      patch.userCode !== undefined ? sanitizeUserCode(patch.userCode) : current.userCode,
    updatedAt: Date.now(),
    history,
  };
}

export function restoreForkFromSnapshot(current: UserFork, snapshot: UserForkSnapshot): UserFork {
  const history = [
    createForkSnapshot(current, `Before restore: ${snapshot.summary}`),
    ...current.history.filter((h) => h.id !== snapshot.id),
  ].slice(0, MAX_HISTORY);

  return {
    ...current,
    enabled: true,
    appTitle: snapshot.appTitle,
    welcomeMessage: snapshot.welcomeMessage,
    accentHex: snapshot.accentHex,
    customCss: snapshot.customCss,
    userCode: snapshot.userCode,
    updatedAt: Date.now(),
    history,
  };
}

export function applyUserForkToDom(fork: UserFork): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  let styleEl = document.getElementById(USER_CSS_STYLE_ID) as HTMLStyleElement | null;
  if (fork.enabled && fork.customCss.trim()) {
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = USER_CSS_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = sanitizeUserCss(fork.customCss);
  } else if (styleEl) {
    styleEl.textContent = '';
  }

  const safeHex = fork.enabled ? sanitizeHexColor(fork.accentHex) : '';
  if (safeHex) {
    root.style.setProperty('--accent', safeHex);
    root.style.setProperty('--accent-hover', safeHex);
    root.style.setProperty('--accent-text', safeHex);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-hover');
    root.style.removeProperty('--accent-text');
  }

  const title = fork.enabled && fork.appTitle.trim() ? fork.appTitle.trim() : 'OJ AI';
  if (document.title !== title) {
    document.title = title;
  }
}

export async function runUserForkHook(
  hookName: 'onUserMessage' | 'onAssistantMessage',
  text: string,
  fork: UserFork,
  ctx: Record<string, unknown> = {}
): Promise<{ text: string; error?: string }> {
  if (!fork.enabled || !fork.userCode.trim()) {
    return { text };
  }

  // Wrap user code inside the isolated Web Worker sandbox (no DOM/storage/cookies/server access)
  const wrappedCode = `
    const __ojInput = args.text;
    const __ojCtx = args.ctx || {};
    const __ojHookName = args.hookName;
    ${fork.userCode}
    const __ojFn =
      __ojHookName === 'onUserMessage'
        ? (typeof onUserMessage === 'function' ? onUserMessage : null)
        : (typeof onAssistantMessage === 'function' ? onAssistantMessage : null);
    if (!__ojFn) {
      return __ojInput;
    }
    const __ojOut = await __ojFn(__ojInput, __ojCtx);
    return typeof __ojOut === 'string' ? __ojOut : __ojInput;
  `;

  try {
    const res = await runSandboxedJs(
      wrappedCode,
      { text, ctx, hookName },
      1500
    );
    if (!res.ok) {
      return { text, error: res.error || `${hookName} hook failed` };
    }
    return { text: res.output || text };
  } catch (err) {
    return {
      text,
      error: err instanceof Error ? err.message : `${hookName} hook failed`,
    };
  }
}
