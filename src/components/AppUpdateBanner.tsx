import React, { useEffect } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { useAppUpdate } from '../lib/autoUpdate';

export const AppUpdateBanner: React.FC = () => {
  const { status, justUpdated, applyUpdateNow, dismissJustUpdated } = useAppUpdate();

  useEffect(() => {
    if (!justUpdated) return;
    const timer = globalThis.setTimeout(() => {
      dismissJustUpdated();
    }, 3500);
    return () => globalThis.clearTimeout(timer);
  }, [justUpdated, dismissJustUpdated]);

  const showUpdating = status === 'updating';
  const showWaiting = status === 'waiting-idle';
  const showReady = status === 'ready';
  const showJustUpdated = !showUpdating && !showWaiting && !showReady && justUpdated;

  if (!showUpdating && !showWaiting && !showReady && !showJustUpdated) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      style={{ top: 'calc(env(safe-area-inset-top, 0px) + 58px)' }}
      className="fixed left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-24px)] pointer-events-auto oj-pop-enter"
    >
      <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-full bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] shadow-lg border border-white/10 dark:border-black/10 text-xs font-medium whitespace-nowrap">
        {showUpdating && (
          <>
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Updating OJ AI…</span>
          </>
        )}
        {showWaiting && (
          <>
            <RefreshCw className="w-3.5 h-3.5 shrink-0 opacity-80" />
            <span>Update ready — applying after reply</span>
            <button
              type="button"
              onClick={() => void applyUpdateNow()}
              className="ml-0.5 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 dark:bg-black/10 dark:hover:bg-black/20 text-[11px] font-semibold transition-colors"
            >
              Now
            </button>
          </>
        )}
        {showReady && (
          <>
            <RefreshCw className="w-3.5 h-3.5 shrink-0 opacity-80" />
            <span>New update available</span>
            <button
              type="button"
              onClick={() => void applyUpdateNow()}
              className="ml-0.5 px-2.5 py-1 rounded-full bg-white text-[#0D0D0D] hover:bg-neutral-200 dark:bg-[#0D0D0D] dark:text-white dark:hover:bg-neutral-800 text-[11px] font-semibold transition-colors"
            >
              Update
            </button>
          </>
        )}
        {showJustUpdated && (
          <>
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>Updated to latest version</span>
          </>
        )}
      </div>
    </div>
  );
};
