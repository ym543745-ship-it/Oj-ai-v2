import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function detectInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const displayModes = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'];
    const matchesDisplayMode = displayModes.some(
      (mode) => window.matchMedia && window.matchMedia(`(display-mode: ${mode})`).matches
    );
    const iosStandalone =
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    const androidTwa =
      typeof document !== 'undefined' && document.referrer.startsWith('android-app://');
    const electronApp =
      /Electron\//i.test(window.navigator.userAgent || '') ||
      Boolean((window as unknown as { ojDesktop?: unknown }).ojDesktop);
    return matchesDisplayMode || iosStandalone || androidTwa || electronApp;
  } catch {
    return false;
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectInstalledApp());
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    setIsInstalled(detectInstalledApp());

    const ua = window.navigator.userAgent.toLowerCase();
    const maxTouch = typeof window.navigator.maxTouchPoints === 'number' ? window.navigator.maxTouchPoints : 0;
    setIsIOS(/iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && maxTouch > 1));

    const mq = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
    const onDisplayModeChange = () => setIsInstalled(detectInstalledApp());
    mq?.addEventListener?.('change', onDisplayModeChange);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      mq?.removeEventListener?.('change', onDisplayModeChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return true;
      }
      return false;
    } catch {
      setDeferredPrompt(null);
      return false;
    }
  };

  return { isInstallable: Boolean(deferredPrompt), isInstalled, isIOS, install };
}

export const PWAInstallButton: React.FC<{
  compact?: boolean;
  menuItem?: boolean;
  onOpenDownload?: () => void;
}> = ({ compact = false, menuItem = false, onOpenDownload }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (onOpenDownload) {
    return (
      <button
        type="button"
        onClick={onOpenDownload}
        className={
          menuItem
            ? 'w-full min-h-[42px] px-3 py-2 rounded-lg inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors'
            : `inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] font-medium whitespace-nowrap shrink-0 transition-opacity hover:opacity-85 ${
                compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs'
              }`
        }
      >
        <Download className={menuItem ? 'w-4 h-4 text-slate-500 dark:text-slate-400' : 'w-3.5 h-3.5'} />
        {menuItem ? 'Download OJ AI' : 'Download'}
      </button>
    );
  }

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          menuItem
            ? 'w-full min-h-[42px] px-3 py-2 rounded-lg inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors'
            : `inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] font-medium whitespace-nowrap shrink-0 transition-opacity hover:opacity-85 ${
                compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs'
              }`
        }
      >
        <Download className={menuItem ? 'w-4 h-4 text-slate-500 dark:text-slate-400' : 'w-3.5 h-3.5'} />
        Install OJ AI
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={
            menuItem
              ? 'w-full min-h-[42px] px-3 py-2 rounded-lg inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors'
              : 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium whitespace-nowrap shrink-0'
          }
        >
          <Download className={menuItem ? 'w-4 h-4 text-slate-500 dark:text-slate-400' : 'w-3.5 h-3.5'} />
          {menuItem ? 'Install OJ AI' : 'Install'}
        </button>
        {showGuide &&
          createPortal(
            <div
              data-mobile-actions="true"
              className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 oj-backdrop-enter"
            >
              <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 shadow-xl oj-pop-enter">
                <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                  Install OJ AI on iPhone / iPad
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  1. Tap the <strong>Share</strong> button in Safari.<br />
                  2. Choose <strong>Add to Home Screen</strong> to open OJ AI in its own standalone app window.
                </p>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="w-full min-h-[40px] py-2 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-medium"
                >
                  Close
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const [online, setOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  if (online) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5" />
      Offline — local files, terminal, and saved chats remain available.
    </div>
  );
};
