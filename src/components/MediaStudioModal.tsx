import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Film, Image as ImageIcon, Loader2, X } from 'lucide-react';
import { GeneratedMediaItem } from '../types';

export type MediaStudioMode = 'image' | 'video';

interface MediaStudioModalProps {
  open: boolean;
  initialMode: MediaStudioMode;
  onClose: () => void;
  onGenerated: (media: GeneratedMediaItem) => void;
}

const IMAGE_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4'] as const;
const VIDEO_RATIOS = ['16:9', '9:16'] as const;
const VIDEO_DURATION_PRESETS = [6, 10, 15, 30, 60] as const;

function formatDurationLabel(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

export const MediaStudioModal: React.FC<MediaStudioModalProps> = ({
  open,
  initialMode,
  onClose,
  onGenerated,
}) => {
  const [mode, setMode] = useState<MediaStudioMode>(initialMode);
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<string>(initialMode === 'video' ? '16:9' : '1:1');
  const [durationSec, setDurationSec] = useState<number>(6);
  const [isCustomDuration, setIsCustomDuration] = useState<boolean>(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setAspectRatio(initialMode === 'video' ? '16:9' : '1:1');
    setError(null);
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const ratios = mode === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS;
  const clampedSec = Math.min(120, Math.max(3, Math.round(Number(durationSec) || 6)));
  const duration = `${clampedSec}s`;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrompt = prompt.trim();
    if (busy || !cleanPrompt) return;

    setBusy(true);
    setError(null);

    try {
      const endpoint = mode === 'video' ? '/api/generate-video' : '/api/generate-image';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          aspectRatio,
          ...(mode === 'video' ? { duration } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        id?: string;
        imageUrl?: string;
        videoUrl?: string;
        mimeType?: string;
        duration?: string;
        model?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setError(data.error || `Could not generate ${mode}.`);
        return;
      }

      const url = mode === 'video' ? data.videoUrl : data.imageUrl;
      if (!url) {
        setError(`No ${mode} was returned. Try another prompt.`);
        return;
      }

      onGenerated({
        id: data.id || `media_${Date.now()}`,
        kind: mode,
        url,
        mimeType: data.mimeType || (mode === 'video' ? 'video/mp4' : 'image/png'),
        prompt: cleanPrompt,
        aspectRatio,
        ...(mode === 'video' ? { duration: data.duration || duration } : {}),
        model: data.model,
      });
      setPrompt('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to generate ${mode}.`);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      data-model-picker="true"
      className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center"
    >
      <button
        type="button"
        data-no-press="true"
        aria-label="Close media generator"
        onClick={() => !busy && onClose()}
        className="oj-backdrop-enter absolute inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-[2px]"
      />
      <form
        onSubmit={(e) => void handleGenerate(e)}
        className="oj-sheet-up sm:oj-pop-enter relative z-10 w-full sm:max-w-[460px] sm:mx-4 rounded-t-[28px] sm:rounded-[24px] bg-white dark:bg-[#1C1C1E] text-[#0D0D0D] dark:text-[#ECECEC] border-t sm:border border-black/10 dark:border-white/10 shadow-2xl p-5 space-y-4"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="sm:hidden flex justify-center -mt-2 pb-1">
          <div className="w-9 h-1 rounded-full bg-black/15 dark:bg-white/20" />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F4F4F4] dark:bg-[#2C2C2E]">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode('image');
                if (!(IMAGE_RATIOS as readonly string[]).includes(aspectRatio)) setAspectRatio('1:1');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                mode === 'image'
                  ? 'bg-white dark:bg-[#3A3A3C] text-[#0D0D0D] dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Photo
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode('video');
                if (!(VIDEO_RATIOS as readonly string[]).includes(aspectRatio)) setAspectRatio('16:9');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                mode === 'video'
                  ? 'bg-white dark:bg-[#3A3A3C] text-[#0D0D0D] dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              Video
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-600 dark:text-neutral-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <textarea
          rows={3}
          value={prompt}
          disabled={busy}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            mode === 'video'
              ? 'Describe the video scene, camera motion, and lighting…'
              : 'Describe the photo you want to create…'
          }
          className="w-full rounded-2xl bg-[#F4F4F4] dark:bg-[#2C2C2E] px-4 py-3 text-[16px] sm:text-sm text-[#0D0D0D] dark:text-white placeholder:text-neutral-500 resize-none focus:outline-none focus:ring-1 focus:ring-black/15 dark:focus:ring-white/20"
        />

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-neutral-500">Aspect ratio</span>
            <div className="flex items-center gap-1 flex-wrap justify-end">
              {ratios.map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={busy}
                  onClick={() => setAspectRatio(r)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium tabular-nums transition-colors ${
                    aspectRatio === r
                      ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                      : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {mode === 'video' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-medium text-neutral-500">Duration</span>
                <div className="flex items-center gap-1 flex-wrap justify-end">
                  {VIDEO_DURATION_PRESETS.map((sec) => {
                    const active = !isCustomDuration && clampedSec === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setIsCustomDuration(false);
                          setDurationSec(sec);
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium tabular-nums transition-colors ${
                          active
                            ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                            : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-600 dark:text-neutral-300'
                        }`}
                      >
                        {formatDurationLabel(sec)}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setIsCustomDuration(true)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                      isCustomDuration
                        ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                        : 'bg-[#F4F4F4] dark:bg-[#2C2C2E] text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    Custom
                  </button>
                </div>
              </div>

              {isCustomDuration && (
                <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#F4F4F4] dark:bg-[#2C2C2E]">
                  <input
                    type="range"
                    min={3}
                    max={120}
                    step={1}
                    disabled={busy}
                    value={clampedSec}
                    onChange={(e) => setDurationSec(Number(e.target.value))}
                    className="flex-1 min-w-0"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      min={3}
                      max={120}
                      disabled={busy}
                      value={durationSec}
                      onChange={(e) => setDurationSec(Number(e.target.value))}
                      onBlur={() => setDurationSec(clampedSec)}
                      className="w-16 px-2 py-1 rounded-lg bg-white dark:bg-[#3A3A3C] text-xs font-mono text-center text-[#0D0D0D] dark:text-white"
                      aria-label="Custom video duration in seconds"
                    />
                    <span className="text-xs text-neutral-500 tabular-nums w-11 text-right">
                      {formatDurationLabel(clampedSec)}
                    </span>
                  </div>
                </div>
              )}

              {clampedSec > 15 && (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Long videos ({formatDurationLabel(clampedSec)}) are generated in seamless chained chapters and stitched into one MP4.
                </p>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="w-full h-11 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-45 transition-opacity"
        >
          {busy ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {mode === 'video'
                ? `Creating ${formatDurationLabel(clampedSec)} video…`
                : 'Creating photo…'}
            </>
          ) : (
            <span>
              {mode === 'video'
                ? `Generate ${formatDurationLabel(clampedSec)} video`
                : 'Generate photo'}
            </span>
          )}
        </button>
      </form>
    </div>,
    document.body
  );
};
