import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Laptop,
  Loader2,
  Lock,
  Monitor,
  RefreshCw,
  Share,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { usePWAInstall } from './PWAInstall';
import {
  ClientPlatform,
  detectClientPlatform,
  downloadFileSafely,
  isEmbeddedFrame,
  isSafariOnIOS,
} from '../lib/download';

type InstallerSlotKey = 'win-installer' | 'win-portable' | 'mac-dmg';
type DetectedPlatform = 'windows' | 'mac' | 'linux' | 'ios' | 'android';

interface InstallerSlot {
  key: InstallerSlotKey;
  platform: 'windows' | 'mac';
  label: string;
  ext: '.exe' | '.dmg';
  available: boolean;
  fileName: string | null;
  sizeBytes: number;
  version: string;
  sha256: string;
  uploadedAt: string | null;
}

interface UploadState {
  fileName: string;
  loaded: number;
  total: number;
  percent: number;
}

const DEFAULT_SLOTS: InstallerSlot[] = [
  {
    key: 'win-installer',
    platform: 'windows',
    label: 'Setup installer (.exe)',
    ext: '.exe',
    available: false,
    fileName: null,
    sizeBytes: 0,
    version: '',
    sha256: '',
    uploadedAt: null,
  },
  {
    key: 'win-portable',
    platform: 'windows',
    label: 'Portable (.exe)',
    ext: '.exe',
    available: false,
    fileName: null,
    sizeBytes: 0,
    version: '',
    sha256: '',
    uploadedAt: null,
  },
  {
    key: 'mac-dmg',
    platform: 'mac',
    label: 'Disk image (.dmg)',
    ext: '.dmg',
    available: false,
    fileName: null,
    sizeBytes: 0,
    version: '',
    sha256: '',
    uploadedAt: null,
  },
];

const SLOT_DESCRIPTIONS: Record<InstallerSlotKey, string> = {
  'win-installer': 'Standard Windows installation wizard (x64).',
  'win-portable': 'Standalone executable that runs without installing (x64).',
  'mac-dmg': 'macOS disk image installer for Apple Silicon or Intel.',
};

function getLauncherDownloadUrl(platform: ClientPlatform): string {
  const origin =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : '';
  return origin
    ? `/api/download-launcher/${platform}?origin=${encodeURIComponent(origin)}`
    : `/api/download-launcher/${platform}`;
}

function getLauncherFallbackFilename(platform: ClientPlatform): string {
  if (platform === 'windows') return 'OJ-AI-Launcher-Windows.zip';
  if (platform === 'mac') return 'OJ-AI-Launcher-macOS.zip';
  if (platform === 'linux') return 'OJ-AI-Launcher-Linux.zip';
  if (platform === 'ios') return 'OJ-AI.mobileconfig';
  return 'OJ-AI-Launcher.html';
}

function getDownloadPageUrl(autoPlatform?: ClientPlatform): string {
  if (typeof window === 'undefined') {
    return autoPlatform ? `/?view=download&auto=${autoPlatform}` : '/?view=download';
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'download');
    if (autoPlatform) url.searchParams.set('auto', autoPlatform);
    else url.searchParams.delete('auto');
    return url.toString();
  } catch {
    return autoPlatform ? `/?view=download&auto=${autoPlatform}` : '/?view=download';
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getPostDownloadSteps(
  platform: ClientPlatform,
  nativeAvailable: boolean
): { title: string; detail: string }[] {
  if (platform === 'ios') {
    return [
      { title: 'Tap Allow', detail: 'When Safari asks to download the configuration profile, tap Allow.' },
      { title: 'Open Settings', detail: 'Go to Settings → Profile Downloaded (near the top).' },
      { title: 'Tap Install', detail: 'Confirm Install — the OJ AI app icon appears on your Home Screen.' },
    ];
  }
  if (platform === 'android') {
    return [
      { title: 'Open the file', detail: 'Tap OJ-AI-Launcher.html in your browser Downloads.' },
      { title: 'Add to Home Screen', detail: 'Tap ⋮ in Chrome and choose Install app or Add to Home screen.' },
      { title: 'Launch OJ AI', detail: 'Open OJ AI right from your Android Home Screen.' },
    ];
  }
  if (platform === 'windows') {
    if (nativeAvailable) {
      return [
        { title: 'Open the installer', detail: 'Click the downloaded OJ-AI-Setup.exe file in your browser bar.' },
        { title: 'Complete setup', detail: 'Follow the wizard to install OJ AI on your PC.' },
        { title: 'Launch OJ AI', detail: 'Open OJ AI directly from your Desktop or Start Menu.' },
      ];
    }
    return [
      { title: 'Extract the ZIP', detail: 'Open OJ-AI-Launcher-Windows.zip and extract the folder.' },
      { title: 'Run Install OJ AI', detail: 'Double-click "Install OJ AI.cmd" to add the Desktop icon.' },
      { title: 'Launch OJ AI', detail: 'OJ AI opens in its own dedicated window with no browser tabs.' },
    ];
  }
  if (platform === 'mac') {
    if (nativeAvailable) {
      return [
        { title: 'Open the disk image', detail: 'Click the downloaded .dmg file in your browser Downloads.' },
        { title: 'Drag to Applications', detail: 'Drop OJ AI into your Applications folder.' },
        { title: 'Launch OJ AI', detail: 'Open OJ AI from Launchpad, Spotlight, or your Dock.' },
      ];
    }
    return [
      { title: 'Extract the ZIP', detail: 'Double-click OJ-AI-Launcher-macOS.zip to unzip it.' },
      { title: 'Run the installer', detail: 'Right-click "Install OJ AI.command" and choose Open.' },
      { title: 'Launch OJ AI', detail: 'OJ AI.app is added to Applications and launches right away.' },
    ];
  }
  return [
    { title: 'Extract the ZIP', detail: 'Unzip OJ-AI-Launcher-Linux.zip into any folder.' },
    { title: 'Run install script', detail: 'Execute ./install-oj-ai.sh to add the app launcher.' },
    { title: 'Launch OJ AI', detail: 'Start OJ AI from your application menu anytime.' },
  ];
}

export const DesktopView: React.FC = () => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const detectedPlatform = useMemo(() => detectClientPlatform(), []);
  const iosSafari = useMemo(() => isSafariOnIOS(), []);
  const isInIframe = useMemo(() => isEmbeddedFrame(), []);

  const [startedPlatform, setStartedPlatform] = useState<ClientPlatform | null>(null);
  const [downloadingPlatform, setDownloadingPlatform] = useState<ClientPlatform | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [slots, setSlots] = useState<InstallerSlot[]>(DEFAULT_SLOTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploadProtected, setUploadProtected] = useState(false);
  const [uploadToken, setUploadToken] = useState('');
  const [versionInput, setVersionInput] = useState('');
  const [maxBytes, setMaxBytes] = useState(500 * 1024 * 1024);

  const [uploads, setUploads] = useState<Partial<Record<InstallerSlotKey, UploadState>>>({});
  const [slotErrors, setSlotErrors] = useState<Partial<Record<InstallerSlotKey, string>>>({});
  const [slotNotices, setSlotNotices] = useState<Partial<Record<InstallerSlotKey, string>>>({});
  const [dragOverSlot, setDragOverSlot] = useState<InstallerSlotKey | null>(null);
  const [confirmRemoveSlot, setConfirmRemoveSlot] = useState<InstallerSlotKey | null>(null);
  const [removingSlot, setRemovingSlot] = useState<InstallerSlotKey | null>(null);
  const [copiedHashSlot, setCopiedHashSlot] = useState<InstallerSlotKey | null>(null);

  const xhrRefs = useRef<Partial<Record<InstallerSlotKey, XMLHttpRequest>>>({});
  const fileInputRefs = useRef<Partial<Record<InstallerSlotKey, HTMLInputElement | null>>>({});

  const fetchInstallers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/desktop-installers', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Could not load installer list (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as {
        slots?: InstallerSlot[];
        uploadProtected?: boolean;
        maxBytes?: number;
      };
      if (Array.isArray(data.slots) && data.slots.length > 0) {
        setSlots(data.slots);
      }
      setUploadProtected(Boolean(data.uploadProtected));
      if (typeof data.maxBytes === 'number' && data.maxBytes > 0) {
        setMaxBytes(data.maxBytes);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to reach the server to check installers.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchInstallers();
    const activeXhrs = xhrRefs.current;
    return () => {
      Object.values(activeXhrs).forEach((xhr) => {
        xhr?.abort();
      });
    };
  }, [fetchInstallers]);

  const winNativeAvailable = Boolean(slots.find((s) => s.key === 'win-installer')?.available);
  const macNativeAvailable = Boolean(slots.find((s) => s.key === 'mac-dmg')?.available);

  const downloadPageUrl = useMemo(() => getDownloadPageUrl(), []);

  const copyCurrentUrl = () => {
    if (typeof window === 'undefined') return;
    navigator.clipboard?.writeText(downloadPageUrl).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const triggerPlatformDownload = useCallback(async (platform: ClientPlatform) => {
    setDownloadError(null);
    const url = getLauncherDownloadUrl(platform);

    if (platform === 'ios') {
      setStartedPlatform('ios');
      window.location.assign(url);
      return;
    }

    setDownloadingPlatform(platform);
    const fallbackFilename = getLauncherFallbackFilename(platform);
    const result = await downloadFileSafely({ url, filename: fallbackFilename });
    setDownloadingPlatform(null);

    if (result.ok) {
      setStartedPlatform(platform);
    } else {
      setDownloadError(result.error || 'Could not start download. Try opening the direct download page.');
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const rawAuto = (url.searchParams.get('auto') || '').toLowerCase();
      if (
        rawAuto === 'windows' ||
        rawAuto === 'mac' ||
        rawAuto === 'linux' ||
        rawAuto === 'ios' ||
        rawAuto === 'android'
      ) {
        url.searchParams.delete('auto');
        window.history.replaceState(window.history.state, '', url.toString());
        if (!isInIframe) {
          void triggerPlatformDownload(rawAuto);
        }
      }
    } catch {
      // ignore query parsing errors
    }
  }, [isInIframe, triggerPlatformDownload]);

  const getLinkProps = (platform: ClientPlatform) => {
    const href = getLauncherDownloadUrl(platform);

    // On iOS inside an embedded preview iframe, open the top-level download page
    // with ?auto=ios so Safari handles the .mobileconfig Configuration Profile prompt.
    if (platform === 'ios' && isInIframe) {
      return {
        href: getDownloadPageUrl('ios'),
        target: '_blank' as const,
        rel: 'noopener noreferrer',
        onClick: () => {
          setDownloadError(null);
          setStartedPlatform('ios');
        },
      };
    }

    // On top-level iPhone/iPad Safari, navigate directly in the same tab so
    // Safari triggers its native Configuration Profile installation prompt
    // without getting blocked by Safari's popup blocker.
    if (platform === 'ios') {
      return {
        href,
        onClick: () => {
          setDownloadError(null);
          setStartedPlatform('ios');
        },
      };
    }

    return {
      href,
      download: getLauncherFallbackFilename(platform),
      onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
        e.preventDefault();
        void triggerPlatformDownload(platform);
      },
    };
  };

  const primaryLabel = (() => {
    if (detectedPlatform === 'windows') {
      return winNativeAvailable ? 'Download for Windows (.exe)' : 'Download for Windows';
    }
    if (detectedPlatform === 'mac') {
      return macNativeAvailable ? 'Download for Mac (.dmg)' : 'Download for Mac';
    }
    if (detectedPlatform === 'linux') return 'Download for Linux';
    if (detectedPlatform === 'ios') return 'Download for iPhone / iPad';
    return isInstallable ? 'Install on Android' : 'Download for Android';
  })();

  const primaryMeta = (() => {
    if (detectedPlatform === 'windows') {
      return winNativeAvailable ? 'Windows Setup Installer' : 'Windows 10 / 11 · Launcher Package';
    }
    if (detectedPlatform === 'mac') {
      return macNativeAvailable ? 'macOS Disk Image' : 'macOS · Launcher Package';
    }
    if (detectedPlatform === 'linux') return 'Linux · Desktop Launcher';
    if (detectedPlatform === 'ios') return 'iPhone / iPad · Profile Installer (.mobileconfig)';
    return 'Android · Standalone App';
  })();

  const updateSlotRecord = (updated: InstallerSlot) => {
    setSlots((prev) => prev.map((s) => (s.key === updated.key ? updated : s)));
  };

  const clearSlotFeedback = (key: InstallerSlotKey) => {
    setSlotErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSlotNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const setSlotError = (key: InstallerSlotKey, message: string) => {
    setSlotNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSlotErrors((prev) => ({ ...prev, [key]: message }));
  };

  const startUpload = (slot: InstallerSlot, file: File) => {
    clearSlotFeedback(slot.key);
    setConfirmRemoveSlot(null);

    if (!file.name.toLowerCase().endsWith(slot.ext)) {
      setSlotError(
        slot.key,
        `Invalid file type. Select a real ${slot.ext} file for ${slot.label}.`
      );
      return;
    }

    if (file.size < 1024) {
      setSlotError(
        slot.key,
        `This file is too small to be a valid ${slot.ext} desktop installer.`
      );
      return;
    }

    if (file.size > maxBytes) {
      setSlotError(
        slot.key,
        `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB upload limit.`
      );
      return;
    }

    if (uploadProtected && !uploadToken.trim()) {
      setSlotError(slot.key, 'Enter the upload passcode above before uploading a binary.');
      return;
    }

    xhrRefs.current[slot.key]?.abort();

    const xhr = new XMLHttpRequest();
    xhrRefs.current[slot.key] = xhr;

    setUploads((prev) => ({
      ...prev,
      [slot.key]: {
        fileName: file.name,
        loaded: 0,
        total: file.size,
        percent: 0,
      },
    }));

    xhr.open('POST', `/api/desktop-installers/${slot.key}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    if (versionInput.trim()) {
      xhr.setRequestHeader('X-Build-Version', versionInput.trim());
    }
    if (uploadToken.trim()) {
      xhr.setRequestHeader('Authorization', `Bearer ${uploadToken.trim()}`);
    }

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
      const loaded = Math.min(total, event.loaded);
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
      setUploads((prev) => ({
        ...prev,
        [slot.key]: { fileName: file.name, loaded, total, percent },
      }));
    };

    const cleanupUpload = () => {
      delete xhrRefs.current[slot.key];
      setUploads((prev) => {
        const next = { ...prev };
        delete next[slot.key];
        return next;
      });
    };

    xhr.onload = () => {
      cleanupUpload();
      let payload: { slot?: InstallerSlot; error?: string } = {};
      try {
        payload = JSON.parse(xhr.responseText || '{}') as {
          slot?: InstallerSlot;
          error?: string;
        };
      } catch {
        payload = {};
      }

      if (xhr.status >= 200 && xhr.status < 300 && payload.slot) {
        updateSlotRecord(payload.slot);
        setSlotNotices((prev) => ({
          ...prev,
          [slot.key]: `Uploaded ${payload.slot?.fileName ?? file.name}.`,
        }));
      } else {
        setSlotError(slot.key, payload.error || `Upload failed (HTTP ${xhr.status}).`);
      }
    };

    xhr.onerror = () => {
      cleanupUpload();
      setSlotError(slot.key, 'Network error while uploading. Please try again.');
    };

    xhr.onabort = () => {
      cleanupUpload();
    };

    xhr.send(file);
  };

  const cancelUpload = (key: InstallerSlotKey) => {
    const xhr = xhrRefs.current[key];
    if (xhr) xhr.abort();
  };

  const removeInstaller = async (slot: InstallerSlot) => {
    clearSlotFeedback(slot.key);
    if (uploadProtected && !uploadToken.trim()) {
      setSlotError(slot.key, 'Enter the upload passcode above before removing a binary.');
      setConfirmRemoveSlot(null);
      return;
    }

    setRemovingSlot(slot.key);
    try {
      const headers: Record<string, string> = {};
      if (uploadToken.trim()) {
        headers.Authorization = `Bearer ${uploadToken.trim()}`;
      }
      const res = await fetch(`/api/desktop-installers/${slot.key}`, {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json().catch(() => ({}))) as {
        slot?: InstallerSlot;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Failed to remove installer (HTTP ${res.status}).`);
      }
      if (data.slot) updateSlotRecord(data.slot);
      setConfirmRemoveSlot(null);
      setSlotNotices((prev) => ({ ...prev, [slot.key]: `${slot.label} removed.` }));
    } catch (err) {
      setSlotError(
        slot.key,
        err instanceof Error ? err.message : 'Failed to remove installer.'
      );
    } finally {
      setRemovingSlot(null);
    }
  };

  const copyChecksum = (key: InstallerSlotKey, hash: string) => {
    navigator.clipboard?.writeText(hash).catch(() => {});
    setCopiedHashSlot(key);
    window.setTimeout(() => setCopiedHashSlot((curr) => (curr === key ? null : curr)), 1600);
  };

  const openFilePicker = (key: InstallerSlotKey) => {
    const input = fileInputRefs.current[key];
    if (input) {
      input.value = '';
      input.click();
    }
  };

  const renderSlot = (slot: InstallerSlot, index: number) => {
    const upload = uploads[slot.key];
    const error = slotErrors[slot.key];
    const notice = slotNotices[slot.key];
    const isDragging = dragOverSlot === slot.key;
    const isConfirmingRemove = confirmRemoveSlot === slot.key;
    const isRemoving = removingSlot === slot.key;

    return (
      <div
        key={slot.key}
        className={`space-y-3 ${index > 0 ? 'pt-4 border-t border-black/[0.08] dark:border-white/[0.08]' : ''}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-medium text-[#0D0D0D] dark:text-white">{slot.label}</h3>
            <p className="text-xs text-neutral-500 mt-0.5">{SLOT_DESCRIPTIONS[slot.key]}</p>
          </div>
          <input
            ref={(el) => {
              fileInputRefs.current[slot.key] = el;
            }}
            type="file"
            accept={slot.ext}
            aria-label={`Upload ${slot.label}`}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) startUpload(slot, file);
            }}
          />
        </div>

        {loading ? (
          <div className="h-[72px] rounded-lg bg-neutral-100 dark:bg-neutral-900" />
        ) : upload ? (
          <div className="p-3.5 rounded-lg border border-black/10 dark:border-white/10 bg-neutral-50 dark:bg-neutral-950 space-y-2.5">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="truncate font-medium text-[#0D0D0D] dark:text-white">
                Uploading {upload.fileName}
              </span>
              <span className="font-mono tabular-nums text-neutral-500 shrink-0">
                {upload.percent}%
              </span>
            </div>
            <progress
              value={upload.percent}
              max={100}
              aria-label={`Upload progress for ${slot.label}`}
              className="w-full h-1.5 overflow-hidden rounded-full appearance-none bg-neutral-200 dark:bg-neutral-800 [&::-webkit-progress-bar]:bg-neutral-200 dark:[&::-webkit-progress-bar]:bg-neutral-800 [&::-webkit-progress-value]:bg-[#0D0D0D] dark:[&::-webkit-progress-value]:bg-white"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-mono tabular-nums text-neutral-500">
                {formatBytes(upload.loaded)} / {formatBytes(upload.total)}
              </span>
              <button
                type="button"
                onClick={() => cancelUpload(slot.key)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-black/10 dark:border-white/10 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900"
              >
                <X className="w-3 h-3" />
                Cancel
              </button>
            </div>
          </div>
        ) : slot.available && slot.fileName ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverSlot(slot.key);
            }}
            onDragLeave={() => setDragOverSlot((curr) => (curr === slot.key ? null : curr))}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverSlot(null);
              const file = e.dataTransfer.files?.[0];
              if (file) startUpload(slot, file);
            }}
            className={`p-3.5 rounded-lg border transition-colors space-y-3 ${
              isDragging
                ? 'border-[#0D0D0D] dark:border-white bg-neutral-100 dark:bg-neutral-900'
                : 'border-black/10 dark:border-white/10 bg-neutral-50 dark:bg-neutral-950/60'
            }`}
          >
            <div className="space-y-1 min-w-0">
              <div className="text-xs font-mono font-medium text-[#0D0D0D] dark:text-white truncate">
                {slot.fileName}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 font-mono tabular-nums">
                <span>{formatBytes(slot.sizeBytes)}</span>
                {slot.version && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{slot.version}</span>
                  </>
                )}
                {slot.uploadedAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatDate(slot.uploadedAt)}</span>
                  </>
                )}
              </div>
              {slot.sha256 && (
                <div className="flex items-center gap-2 text-[11px] text-neutral-500 pt-0.5">
                  <span className="font-mono truncate">
                    SHA-256: {slot.sha256.slice(0, 16)}…{slot.sha256.slice(-8)}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyChecksum(slot.key, slot.sha256)}
                    className="inline-flex items-center gap-1 hover:text-[#0D0D0D] dark:hover:text-white shrink-0"
                  >
                    {copiedHashSlot === slot.key ? (
                      <>
                        <Check className="w-3 h-3" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {isConfirmingRemove ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/10 dark:border-white/10">
                <span className="text-xs text-neutral-700 dark:text-neutral-300">
                  Remove this uploaded {slot.ext} file?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveSlot(null)}
                    disabled={isRemoving}
                    className="px-2.5 py-1.5 rounded-md border border-black/10 dark:border-white/10 text-xs disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeInstaller(slot)}
                    disabled={isRemoving}
                    className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50"
                  >
                    {isRemoving ? 'Removing…' : 'Confirm remove'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/desktop-installers/${slot.key}/download`}
                  download={slot.fileName}
                  onClick={(e) => {
                    e.preventDefault();
                    void downloadFileSafely({
                      url: `/api/desktop-installers/${slot.key}/download`,
                      filename: slot.fileName || `OJ-AI${slot.ext}`,
                    }).then((res) => {
                      if (!res.ok) setSlotError(slot.key, res.error || 'Download failed.');
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download {slot.ext}
                </a>
                <button
                  type="button"
                  onClick={() => openFilePicker(slot.key)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-black/10 dark:border-white/10 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-900"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Replace
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveSlot(slot.key)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-black/10 dark:border-white/10 text-xs text-neutral-600 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
            )}
          </div>
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverSlot(slot.key);
            }}
            onDragLeave={() => setDragOverSlot((curr) => (curr === slot.key ? null : curr))}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverSlot(null);
              const file = e.dataTransfer.files?.[0];
              if (file) startUpload(slot, file);
            }}
            className={`p-4 rounded-lg border border-dashed transition-colors flex flex-wrap items-center justify-between gap-3 ${
              isDragging
                ? 'border-[#0D0D0D] dark:border-white bg-neutral-100 dark:bg-neutral-900'
                : 'border-black/15 dark:border-white/15 bg-neutral-50/60 dark:bg-neutral-950/40'
            }`}
          >
            <span className="text-xs text-neutral-500">
              No {slot.ext} uploaded yet — drop file here or choose from disk
            </span>
            <button
              type="button"
              onClick={() => openFilePicker(slot.key)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload {slot.ext}
            </button>
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 text-xs text-red-600 dark:text-red-400">
            <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <button
              type="button"
              onClick={() => clearSlotFeedback(slot.key)}
              aria-label="Dismiss error"
              className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {notice && !error && (
          <div className="flex items-center gap-1.5 text-xs text-neutral-700 dark:text-neutral-300">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>
    );
  };

  const windowsSlots = slots.filter((s) => s.platform === 'windows');
  const macSlots = slots.filter((s) => s.platform === 'mac');
  const activeSteps = startedPlatform
    ? getPostDownloadSteps(
        startedPlatform,
        startedPlatform === 'windows' ? winNativeAvailable : startedPlatform === 'mac' ? macNativeAvailable : false
      )
    : null;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-8 sm:py-12">
      <div className="max-w-3xl mx-auto space-y-10">
        {/* Epic Games Launcher-style Download Hero */}
        <section className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-[#FAFAFA] dark:bg-[#111113] p-8 sm:p-12 text-center space-y-6">
          <div className="flex justify-center">
            <img
              src="/pwa-192x192.png"
              alt="OJ AI"
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover"
            />
          </div>

          <div className="space-y-2 max-w-lg mx-auto">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] text-[#0D0D0D] dark:text-white">
              {isInstalled ? 'OJ AI is installed' : 'Download OJ AI'}
            </h1>
            <p className="text-sm sm:text-[15px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {isInstalled
                ? 'You are already running the installed OJ AI app.'
                : 'Get the free OJ AI launcher in its own dedicated window on Windows, macOS, Linux, or mobile.'}
            </p>
          </div>

          <div className="flex flex-col items-center gap-3 pt-1">
            {isInstalled ? (
              <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-sm font-medium text-[#0D0D0D] dark:text-white">
                <Check className="w-4 h-4" />
                Installed on this device
              </div>
            ) : detectedPlatform === 'android' && isInstallable ? (
              <button
                type="button"
                onClick={async () => {
                  const accepted = await install();
                  if (!accepted) {
                    void triggerPlatformDownload('android');
                  }
                }}
                className="inline-flex items-center justify-center gap-2.5 min-w-[240px] px-7 py-3.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-sm sm:text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] transition"
              >
                <Download className="w-4 h-4 stroke-[2.2]" />
                {primaryLabel}
              </button>
            ) : (
              <a
                {...getLinkProps(detectedPlatform)}
                className="inline-flex items-center justify-center gap-2.5 min-w-[240px] px-7 py-3.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-sm sm:text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] transition"
              >
                {downloadingPlatform === detectedPlatform ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 stroke-[2.2]" />
                )}
                {downloadingPlatform === detectedPlatform ? 'Preparing download…' : primaryLabel}
              </a>
            )}
            {!isInstalled && (
              <span className="text-xs text-neutral-500 dark:text-neutral-400">{primaryMeta}</span>
            )}

            {downloadError && (
              <div
                role="alert"
                className="mt-1 w-full max-w-md rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2 text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{downloadError}</span>
                </span>
                <a
                  href={getDownloadPageUrl(detectedPlatform)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded-md bg-red-700 text-white font-medium shrink-0"
                >
                  Open page
                </a>
              </div>
            )}

            {detectedPlatform === 'ios' && !iosSafari && (
              <div className="mt-1 rounded-xl border border-black/10 dark:border-white/15 bg-white dark:bg-[#0D0D0F] p-3.5 max-w-sm text-center space-y-2">
                <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  Apple requires <strong>Safari</strong> to install iPhone app profiles. Open this page in Safari, or tap <strong>Share → Add to Home Screen</strong>.
                </p>
                <button
                  type="button"
                  onClick={copyCurrentUrl}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-black/15 dark:border-white/15 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedLink ? 'Link copied for Safari' : 'Copy link for Safari'}
                </button>
              </div>
            )}

            {detectedPlatform === 'ios' && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="mt-1 text-xs font-medium text-[#0D0D0D] dark:text-white underline underline-offset-4 hover:opacity-75 transition-opacity"
              >
                Or add manually with Safari Share
              </button>
            )}

            {detectedPlatform === 'android' && !isInstallable && (
              <button
                type="button"
                onClick={() => setShowAndroidGuide(true)}
                className="mt-1 text-xs font-medium text-[#0D0D0D] dark:text-white underline underline-offset-4 hover:opacity-75 transition-opacity"
              >
                Or install directly from Chrome menu
              </button>
            )}

            {isInstallable && detectedPlatform !== 'android' && (
              <button
                type="button"
                onClick={() => void install()}
                className="mt-1 text-xs font-medium text-[#0D0D0D] dark:text-white underline underline-offset-4 hover:opacity-75 transition-opacity"
              >
                Or install directly in this browser
              </button>
            )}

            {isInIframe && (
              <div className="mt-2 w-full max-w-md rounded-xl border border-black/10 dark:border-white/15 bg-white dark:bg-[#0D0D0F] p-3.5 text-center space-y-2.5">
                <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  Embedded preview windows can block downloads. Open this page in your browser if Download doesn&apos;t start.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <a
                    href={downloadPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium hover:opacity-90"
                  >
                    Open Download Page
                  </a>
                  <button
                    type="button"
                    onClick={copyCurrentUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-black/15 dark:border-white/15 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedLink ? 'Link copied' : 'Copy download link'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Post-download 3-step guide (appears right after clicking Download) */}
        {activeSteps && startedPlatform && (
          <section
            aria-live="polite"
            className="rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#0D0D0F] p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] flex items-center justify-center shrink-0">
                  <Check className="w-4 h-4 stroke-[2.5]" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                    Your download has started
                  </h2>
                  <p className="text-xs text-neutral-500">
                    {startedPlatform === 'ios'
                      ? 'Tap Allow on Safari’s profile prompt, then install in Settings.'
                      : 'Follow these three quick steps to launch OJ AI.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <a
                  {...getLinkProps(startedPlatform)}
                  className="text-xs font-medium text-[#0D0D0D] dark:text-white underline underline-offset-4 hover:opacity-75"
                >
                  Download again
                </a>
                {isInIframe && (
                  <a
                    href={getDownloadPageUrl(startedPlatform)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-neutral-600 dark:text-neutral-300 underline underline-offset-4 hover:opacity-75"
                  >
                    Direct link
                  </a>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
              {activeSteps.map((step, i) => (
                <div key={step.title} className="space-y-1 pt-2">
                  <div className="text-[11px] font-semibold text-neutral-400">
                    {i + 1}. {step.title}
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {step.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* All Platforms row */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-neutral-500">
            All platforms
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <a
              {...getLinkProps('windows')}
              className="p-4 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] hover:border-black/30 dark:hover:border-white/30 text-left space-y-2 transition-colors block"
            >
              <Monitor className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
              <div>
                <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">Windows</div>
                <div className="text-xs text-neutral-500">
                  {winNativeAvailable ? 'Setup (.exe)' : 'Launcher (.zip)'}
                </div>
              </div>
            </a>

            <a
              {...getLinkProps('mac')}
              className="p-4 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] hover:border-black/30 dark:hover:border-white/30 text-left space-y-2 transition-colors block"
            >
              <Laptop className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
              <div>
                <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">macOS</div>
                <div className="text-xs text-neutral-500">
                  {macNativeAvailable ? 'Installer (.dmg)' : 'Launcher (.zip)'}
                </div>
              </div>
            </a>

            <a
              {...getLinkProps('linux')}
              className="p-4 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] hover:border-black/30 dark:hover:border-white/30 text-left space-y-2 transition-colors block"
            >
              <Monitor className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
              <div>
                <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">Linux</div>
                <div className="text-xs text-neutral-500">Launcher (.zip)</div>
              </div>
            </a>

            <a
              {...getLinkProps('ios')}
              className="p-4 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] hover:border-black/30 dark:hover:border-white/30 text-left space-y-2 transition-colors block"
            >
              <Smartphone className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
              <div>
                <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                  iPhone / iPad
                </div>
                <div className="text-xs text-neutral-500">Profile (.mobileconfig)</div>
              </div>
            </a>

            {isInstallable ? (
              <button
                type="button"
                onClick={async () => {
                  const accepted = await install();
                  if (!accepted) {
                    void triggerPlatformDownload('android');
                  }
                }}
                className="p-4 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] hover:border-black/30 dark:hover:border-white/30 text-left space-y-2 transition-colors"
              >
                <Smartphone className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
                <div>
                  <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">Android</div>
                  <div className="text-xs text-neutral-500">Install app</div>
                </div>
              </button>
            ) : (
              <a
                {...getLinkProps('android')}
                className="p-4 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] hover:border-black/30 dark:hover:border-white/30 text-left space-y-2 transition-colors block"
              >
                <Smartphone className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
                <div>
                  <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">Android</div>
                  <div className="text-xs text-neutral-500">Launcher (.html)</div>
                </div>
              </a>
            )}
          </div>
        </section>

        {/* Collapsible Native Installer Builds & Developer Source Kit */}
        <section className="border-t border-black/[0.08] dark:border-white/[0.08] pt-6">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="w-full flex items-center justify-between gap-3 py-2 text-left group"
          >
            <div>
              <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                Native installer builds (.exe &amp; .dmg)
              </div>
              <p className="text-xs text-neutral-500 mt-0.5">
                Upload compiled Electron installers or download the desktop build kit.
              </p>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-neutral-500 transition-transform ${
                showAdvanced ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showAdvanced && (
            <div className="mt-5 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="desktop-build-version">
                    Version label (optional)
                  </label>
                  <input
                    id="desktop-build-version"
                    type="text"
                    value={versionInput}
                    onChange={(e) => setVersionInput(e.target.value)}
                    placeholder="Version (e.g. v1.0.0)"
                    maxLength={40}
                    className="px-3 py-1.5 rounded-md border border-black/15 dark:border-white/15 bg-white dark:bg-[#111113] text-xs w-44"
                  />
                  {uploadProtected && (
                    <>
                      <label className="sr-only" htmlFor="desktop-upload-token">
                        Upload passcode
                      </label>
                      <div className="relative flex items-center">
                        <Lock className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 pointer-events-none" />
                        <input
                          id="desktop-upload-token"
                          type="password"
                          value={uploadToken}
                          onChange={(e) => setUploadToken(e.target.value)}
                          placeholder="Upload passcode"
                          autoComplete="off"
                          className="pl-8 pr-3 py-1.5 rounded-md border border-black/15 dark:border-white/15 bg-white dark:bg-[#111113] text-xs w-40"
                        />
                      </div>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void fetchInstallers()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-black/15 dark:border-white/15 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                  <a
                    href="/api/desktop-kit.zip"
                    download="oj-ai-desktop-build-kit.zip"
                    onClick={(e) => {
                      e.preventDefault();
                      void downloadFileSafely({
                        url: '/api/desktop-kit.zip',
                        filename: 'oj-ai-desktop-build-kit.zip',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Build Kit (.zip)
                  </a>
                </div>
              </div>

              {loadError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg border border-red-300 dark:border-red-900 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {loadError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchInstallers()}
                    className="px-2.5 py-1 rounded border border-red-300 dark:border-red-800"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] space-y-4">
                  <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                    Windows (.exe)
                  </div>
                  {windowsSlots.map((slot, idx) => renderSlot(slot, idx))}
                </div>

                <div className="p-5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#111113] space-y-4">
                  <div className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                    macOS (.dmg)
                  </div>
                  {macSlots.map((slot, idx) => renderSlot(slot, idx))}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* iOS Safari Add to Home Screen guide */}
      {showIOSGuide && (
        <div
          data-mobile-actions="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#111113] p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#0D0D0D] dark:text-white">
                Install on iPhone / iPad
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close"
                className="p-1 text-neutral-500 hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-xs text-neutral-600 dark:text-neutral-300 space-y-2.5 leading-relaxed">
              <li className="flex items-start gap-2.5">
                <Share className="w-4 h-4 mt-0.5 shrink-0 text-[#0D0D0D] dark:text-white" />
                <span>
                  Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Download className="w-4 h-4 mt-0.5 shrink-0 text-[#0D0D0D] dark:text-white" />
                <span>
                  Scroll down and tap <strong>Add to Home Screen</strong>, then tap{' '}
                  <strong>Add</strong>.
                </span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Android manual install fallback guide */}
      {showAndroidGuide && (
        <div
          data-mobile-actions="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#111113] p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-[#0D0D0D] dark:text-white">
              Install on Android
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              1. Tap the <strong>⋮ Menu</strong> button in Chrome.
              <br />
              2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowAndroidGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
