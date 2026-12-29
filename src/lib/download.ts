export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  const maxTouch = typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;
  return /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && maxTouch > 1);
}

export function isSafariOnIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  if (!/iphone|ipad|ipod/.test(ua)) return false;
  return /safari/.test(ua) && !/crios|fxios|edgios|opios|gsa/.test(ua);
}

export function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const utfMatch = header.match(/filename\*=UTF-8''([^;\n]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return utfMatch[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  const basicMatch = header.match(/filename="?([^";\n]+)"?/i);
  return basicMatch?.[1]?.trim() || null;
}

export type DownloadModalHandler = (info: { url: string; filename: string; blobUrl?: string }) => void;
let globalDownloadHandler: DownloadModalHandler | null = null;

export function registerDownloadHandler(handler: DownloadModalHandler | null) {
  globalDownloadHandler = handler;
}

export function triggerUrlDownload(href: string, filename: string, serverFallbackUrl?: string): boolean {
  if (typeof document === 'undefined') return false;

  if (globalDownloadHandler && isEmbeddedIframe()) {
    try {
      globalDownloadHandler({
        url: serverFallbackUrl || href,
        filename,
        blobUrl: href.startsWith('blob:') ? href : undefined,
      });
    } catch {
      // ignore
    }
  }

  try {
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

export function triggerBlobDownload(blob: Blob, filename: string, revokeAfterMs = 120_000): string | null {
  if (typeof URL === 'undefined' || typeof document === 'undefined') return null;
  const blobUrl = URL.createObjectURL(blob);
  triggerUrlDownload(blobUrl, filename);
  if (revokeAfterMs > 0) {
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }, revokeAfterMs);
  }
  return blobUrl;
}

export function canShareFiles(files: File[]): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
  try {
    return nav.canShare({ files });
  } catch {
    return false;
  }
}

export async function shareBlobAsFile(
  blob: Blob,
  filename: string,
  title?: string
): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
  try {
    const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
    if (!canShareFiles([file])) return false;
    await navigator.share({
      files: [file],
      title: title || filename,
    });
    return true;
  } catch {
    return false;
  }
}

export interface FetchDownloadResult {
  ok: boolean;
  blob?: Blob;
  blobUrl?: string;
  filename: string;
  error?: string;
}

/**
 * Fetches a file inside the active session (preserving iframe cookies/auth),
 * validates it is not an HTML login redirect, and triggers a clean local Blob download.
 */
export async function downloadFromUrl(
  url: string,
  fallbackFilename: string,
  options?: { revokeAfterMs?: number; skipTrigger?: boolean }
): Promise<FetchDownloadResult> {
  const filename = fallbackFilename || 'download';

  if (url.startsWith('blob:') || url.startsWith('data:')) {
    if (!options?.skipTrigger) {
      triggerUrlDownload(url, filename);
    }
    return { ok: true, blobUrl: url, filename };
  }

  try {
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      let msg = `Download failed (HTTP ${res.status}).`;
      try {
        const text = await res.text();
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // ignore non-JSON errors
      }
      return { ok: false, filename, error: msg };
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const expectsHtml = /\.(html|htm)$/i.test(filename);
    if (!expectsHtml && ct.includes('text/html')) {
      return {
        ok: false,
        filename,
        error: 'The preview session redirected instead of sending the file. Open the page in your browser tab and try again.',
      };
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      return { ok: false, filename, error: 'Downloaded file was empty.' };
    }

    const resolvedName = parseContentDispositionFilename(res.headers.get('content-disposition')) || filename;
    const blobUrl = URL.createObjectURL(blob);
    if (!options?.skipTrigger) {
      triggerUrlDownload(blobUrl, resolvedName, url);
    }
    const revokeMs = options?.revokeAfterMs ?? 120_000;
    if (revokeMs > 0) {
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      }, revokeMs);
    }

    return { ok: true, blob, blobUrl, filename: resolvedName };
  } catch (err) {
    return {
      ok: false,
      filename,
      error: err instanceof Error ? err.message : 'Download request failed.',
    };
  }
}

export type ClientPlatform = 'windows' | 'mac' | 'linux' | 'ios' | 'android';

export function detectClientPlatform(): ClientPlatform {
  if (typeof navigator === 'undefined') return 'windows';
  if (isIOSDevice()) return 'ios';
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/mac os x|macintosh/.test(ua)) return 'mac';
  if (/linux/.test(ua)) return 'linux';
  return 'windows';
}

export const isEmbeddedFrame = isEmbeddedIframe;

export function appendDownloadQueryParam(url: string, filename?: string): string {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return url;
  if (url.startsWith('/api/media/')) {
    const sep = url.includes('?') ? '&' : '?';
    const fn = filename ? `&filename=${encodeURIComponent(filename)}` : '';
    return `${url}${sep}download=1${fn}`;
  }
  return url;
}

export async function downloadFileSafely(options: {
  url: string;
  filename: string;
}): Promise<FetchDownloadResult> {
  return downloadFromUrl(options.url, options.filename);
}
