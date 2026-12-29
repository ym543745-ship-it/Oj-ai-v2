// Runs user or tool-provided JavaScript inside an isolated Web Worker sandbox
// with captured console output and a strict timeout (no DOM / storage / parent access).

export interface SandboxResult {
  ok: boolean;
  output: string;
  error?: string;
  durationMs: number;
}

export function runSandboxedJs(
  code: string,
  args: Record<string, unknown> = {},
  timeoutMs = 3000
): Promise<SandboxResult> {
  const started = performance.now();

  return new Promise((resolve) => {
    const workerSource = `
      self.onmessage = async (event) => {
        const { code, args } = event.data;
        const logs = [];
        const formatVal = (val) => {
          if (typeof val === 'string') return val;
          try { return JSON.stringify(val, null, 2); } catch { return String(val); }
        };
        const consoleProxy = {
          log: (...xs) => logs.push(xs.map(formatVal).join(' ')),
          info: (...xs) => logs.push(xs.map(formatVal).join(' ')),
          warn: (...xs) => logs.push('[warn] ' + xs.map(formatVal).join(' ')),
          error: (...xs) => logs.push('[error] ' + xs.map(formatVal).join(' ')),
        };
        try {
          const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
          const fn = new AsyncFunction('console', 'args', '"use strict";\\n' + code);
          const result = await fn(consoleProxy, args || {});
          const parts = [...logs];
          if (result !== undefined) parts.push(formatVal(result));
          self.postMessage({ ok: true, output: parts.join('\\n') || '(no output)' });
        } catch (err) {
          const msg = err && err.message ? err.message : String(err);
          self.postMessage({ ok: false, output: logs.join('\\n'), error: msg });
        }
      };
    `;

    let blobUrl = '';
    let worker: Worker | null = null;
    let settled = false;

    const cleanup = () => {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = '';
      }
    };

    try {
      const blob = new Blob([workerSource], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
    } catch (err) {
      cleanup();
      resolve({
        ok: false,
        output: '',
        error: err instanceof Error ? err.message : 'Unable to start sandbox worker.',
        durationMs: Math.round(performance.now() - started),
      });
      return;
    }

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        output: '',
        error: `Execution timed out after ${timeoutMs}ms.`,
        durationMs: Math.round(performance.now() - started),
      });
    }, timeoutMs);

    worker.onmessage = (event) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      const data = event.data as { ok: boolean; output: string; error?: string };
      cleanup();
      resolve({
        ok: Boolean(data?.ok),
        output: data?.output ?? '',
        error: data?.error,
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve({
        ok: false,
        output: '',
        error: event.message || 'Worker runtime error.',
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.postMessage({ code, args });
  });
}
