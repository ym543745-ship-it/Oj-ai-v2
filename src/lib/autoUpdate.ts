import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'ready'
  | 'waiting-idle'
  | 'updating'
  | 'error';

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  currentBuildId: string;
  latestBuildId: string | null;
  latestVersion: string | null;
  lastCheckedAt: number | null;
  autoUpdateEnabled: boolean;
  justUpdated: boolean;
  errorMessage: string | null;
}

const AUTO_UPDATE_PREF_KEY = 'oj_auto_update_enabled_v1';
const LAST_APPLIED_BUILD_KEY = 'oj_auto_updated_to_build_v1';
const JUST_UPDATED_KEY = 'oj_just_updated_version_v1';
const PRELOAD_RETRY_KEY = 'oj_preload_retry_at_v1';
const CHECK_INTERVAL_MS = 10_000;
const STARTUP_CHECK_DELAY_MS = 1_000;
const CHECK_COOLDOWN_MS = 3_000;

const CURRENT_BUILD_ID =
  typeof __OJ_BUILD_ID__ === 'string' && __OJ_BUILD_ID__ ? __OJ_BUILD_ID__ : 'dev';
const CURRENT_VERSION =
  typeof __OJ_APP_VERSION__ === 'string' && __OJ_APP_VERSION__ ? __OJ_APP_VERSION__ : '1.0.0';

function stripUpdateQueryParam() {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('_u')) {
      url.searchParams.delete('_u');
      window.history.replaceState(window.history.state, '', url.toString());
    }
  } catch {
    // ignore
  }
}

function readAutoUpdatePref(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_UPDATE_PREF_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function readJustUpdatedFlag(): boolean {
  try {
    const flag = window.sessionStorage.getItem(JUST_UPDATED_KEY);
    if (!flag) return false;
    window.sessionStorage.removeItem(JUST_UPDATED_KEY);
    return true;
  } catch {
    return false;
  }
}

function getLastAppliedBuild(): string | null {
  try {
    return window.sessionStorage.getItem(LAST_APPLIED_BUILD_KEY);
  } catch {
    return null;
  }
}

function setLastAppliedBuild(buildId: string) {
  try {
    window.sessionStorage.setItem(LAST_APPLIED_BUILD_KEY, buildId);
  } catch {
    // ignore storage errors
  }
}

let state: AppUpdateState = {
  status: 'idle',
  currentVersion: CURRENT_VERSION,
  currentBuildId: CURRENT_BUILD_ID,
  latestBuildId: null,
  latestVersion: null,
  lastCheckedAt: null,
  autoUpdateEnabled: typeof window !== 'undefined' ? readAutoUpdatePref() : true,
  justUpdated: typeof window !== 'undefined' ? readJustUpdatedFlag() : false,
  errorMessage: null,
};

const listeners = new Set<() => void>();
let initialized = false;
let isAppBusy = false;
let isChecking = false;
let isApplying = false;
let pendingBuildId: string | null = null;
let devBaselineBuildId: string | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let hasHadController = false;
let lastCheckAttemptAt = 0;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function patchState(patch: Partial<AppUpdateState>) {
  state = { ...state, ...patch };
  emit();
}

export function subscribeAppUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppUpdateState(): AppUpdateState {
  return state;
}

export function dismissJustUpdated() {
  if (!state.justUpdated) return;
  patchState({ justUpdated: false });
}

export function setAutoUpdateEnabled(enabled: boolean) {
  try {
    window.localStorage.setItem(AUTO_UPDATE_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
  patchState({ autoUpdateEnabled: enabled });
  if (enabled && (state.status === 'ready' || state.status === 'waiting-idle')) {
    if (isAppBusy) {
      patchState({ status: 'waiting-idle' });
    } else {
      void applyAppUpdateNow(pendingBuildId || state.latestBuildId || undefined);
    }
  }
}

export function setAppUpdateBusy(busy: boolean) {
  isAppBusy = busy;
  if (!busy && state.status === 'waiting-idle' && state.autoUpdateEnabled) {
    void applyAppUpdateNow(pendingBuildId || state.latestBuildId || undefined);
  }
}

async function clearRuntimeCaches() {
  if (typeof caches === 'undefined') return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  } catch {
    // ignore cache clear errors
  }
}

async function refreshServiceWorkers() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      regs.map(async (reg) => {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        try {
          await reg.update();
        } catch {
          // ignore
        }
        // Unregister stale workers so iOS PWA/Safari fetches the fresh HTML and SW cleanly
        if (!reg.waiting) {
          try {
            await reg.unregister();
          } catch {
            // ignore
          }
        }
      })
    );
  } catch {
    // ignore
  }
}

function hardReloadOnce() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_u', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

export async function applyAppUpdateNow(targetBuildId?: string): Promise<void> {
  if (isApplying || typeof window === 'undefined') return;
  const resolvedBuildId = targetBuildId || pendingBuildId || state.latestBuildId || `sw-${Date.now()}`;

  // Loop guard: never reload repeatedly for the exact same build ID
  if (targetBuildId && getLastAppliedBuild() === targetBuildId) {
    return;
  }

  isApplying = true;
  patchState({ status: 'updating', errorMessage: null });

  try {
    setLastAppliedBuild(resolvedBuildId);
    window.sessionStorage.setItem(JUST_UPDATED_KEY, state.latestVersion || CURRENT_VERSION);
  } catch {
    // ignore
  }

  // Brief beat so users clearly see the smooth in-app update transition
  await new Promise((resolve) => globalThis.setTimeout(resolve, 650));

  try {
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (updateSwFn) {
      void updateSwFn(true).catch(() => {
        // fallback reload below
      });
    }
  } catch {
    // fallback reload below
  }

  await Promise.all([clearRuntimeCaches(), refreshServiceWorkers()]);

  // Guaranteed cache-busted navigation (defeats iOS Safari / standalone PWA stale HTML cache)
  globalThis.setTimeout(() => {
    hardReloadOnce();
  }, 250);
}

function queueUpdate(buildId: string, version?: string | null) {
  if (isApplying) return;
  if (buildId && getLastAppliedBuild() === buildId) {
    patchState({
      status: 'up-to-date',
      lastCheckedAt: Date.now(),
      latestBuildId: buildId,
      latestVersion: version || state.latestVersion,
    });
    return;
  }

  pendingBuildId = buildId;
  patchState({
    latestBuildId: buildId,
    latestVersion: version || state.latestVersion || CURRENT_VERSION,
    lastCheckedAt: Date.now(),
    errorMessage: null,
  });

  if (state.autoUpdateEnabled) {
    if (isAppBusy) {
      patchState({ status: 'waiting-idle' });
    } else {
      void applyAppUpdateNow(buildId);
    }
  } else {
    patchState({ status: 'ready' });
  }
}

interface RemoteVersionInfo {
  buildId: string;
  version: string;
  devMode?: boolean;
}

async function fetchRemoteVersion(): Promise<RemoteVersionInfo | null> {
  const bust = Date.now();
  const candidates = [`/api/version?_t=${bust}`, `/build-meta.json?_t=${bust}`];

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = (await res.json()) as Partial<RemoteVersionInfo>;
      if (data && typeof data.buildId === 'string' && data.buildId.trim()) {
        return {
          buildId: data.buildId.trim(),
          version: typeof data.version === 'string' && data.version.trim() ? data.version.trim() : CURRENT_VERSION,
          devMode: Boolean(data.devMode),
        };
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function checkForAppUpdates(options?: { manual?: boolean }): Promise<void> {
  if (typeof window === 'undefined' || isChecking || isApplying) return;
  if (!navigator.onLine) {
    if (options?.manual) {
      patchState({ status: 'error', errorMessage: 'Offline — reconnect to check for updates.' });
    }
    return;
  }

  const now = Date.now();
  if (!options?.manual && now - lastCheckAttemptAt < CHECK_COOLDOWN_MS) {
    return;
  }
  lastCheckAttemptAt = now;
  isChecking = true;

  if (options?.manual || state.status === 'idle') {
    patchState({ status: 'checking', errorMessage: null });
  }

  try {
    // Trigger browser service worker update check in parallel
    const swCheck = swRegistration
      ? swRegistration.update().catch(() => undefined)
      : Promise.resolve();

    const [remote] = await Promise.all([fetchRemoteVersion(), swCheck]);

    if (remote) {
      if (remote.devMode) {
        // In dev mode, compare against the baseline server boot ID observed at page load
        if (!devBaselineBuildId) {
          devBaselineBuildId = remote.buildId;
        } else if (remote.buildId !== devBaselineBuildId) {
          queueUpdate(remote.buildId, remote.version);
          return;
        }
      } else if (CURRENT_BUILD_ID !== 'dev' && remote.buildId !== CURRENT_BUILD_ID) {
        queueUpdate(remote.buildId, remote.version);
        return;
      }
    }

    // If a new SW is already waiting after update(), trigger update flow
    if (swRegistration?.waiting) {
      queueUpdate(remote?.buildId || `sw-waiting-${Date.now()}`, remote?.version);
      return;
    }

    if (state.status !== 'waiting-idle' && state.status !== 'ready' && state.status !== 'updating') {
      patchState({
        status: 'up-to-date',
        lastCheckedAt: Date.now(),
        latestBuildId: remote?.buildId || CURRENT_BUILD_ID,
        latestVersion: remote?.version || CURRENT_VERSION,
        errorMessage: null,
      });
    } else {
      patchState({ lastCheckedAt: Date.now() });
    }
  } catch {
    if (options?.manual) {
      patchState({ status: 'error', errorMessage: 'Could not reach server to check for updates.' });
    }
  } finally {
    isChecking = false;
  }
}

export function initAppAutoUpdate() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // Remove cache-busting ?_u=... param immediately after a forced update reload
  stripUpdateQueryParam();

  if ('serviceWorker' in navigator) {
    hasHadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Only auto-reload when replacing an existing controller (never on first install)
      if (!hasHadController) {
        hasHadController = true;
        return;
      }
      if (!isApplying && state.autoUpdateEnabled && !isAppBusy) {
        void applyAppUpdateNow(pendingBuildId || state.latestBuildId || `sw-ctrl-${Date.now()}`);
      } else if (!isApplying) {
        queueUpdate(pendingBuildId || state.latestBuildId || `sw-ctrl-${Date.now()}`);
      }
    });

    try {
      updateSwFn = registerSW({
        immediate: true,
        onNeedRefresh() {
          queueUpdate(pendingBuildId || `sw-refresh-${Date.now()}`);
        },
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            swRegistration = registration;
          }
        },
        onRegisterError() {
          // Non-fatal: server /api/version polling still keeps app updated
        },
      });
    } catch {
      // Non-fatal in unsupported browsers/private iframes
    }
  }

  // Recover automatically if a stale lazy chunk fails to fetch after a deployment
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const last = Number(window.sessionStorage.getItem(PRELOAD_RETRY_KEY) || 0);
      if (Date.now() - last < 30_000) return;
      window.sessionStorage.setItem(PRELOAD_RETRY_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    void applyAppUpdateNow(`chunk-recovery-${Date.now()}`);
  });

  // Initial silent check after app settles
  globalThis.setTimeout(() => {
    void checkForAppUpdates();
  }, STARTUP_CHECK_DELAY_MS);

  // Check whenever the user returns to the app (critical for iOS Home Screen PWAs!)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdates();
    }
  });
  window.addEventListener('focus', () => {
    void checkForAppUpdates();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      void checkForAppUpdates();
    }
  });
  window.addEventListener('online', () => {
    void checkForAppUpdates();
  });

  // Periodic background check while open
  globalThis.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdates();
    }
  }, CHECK_INTERVAL_MS);
}

export function useAppUpdate() {
  const [snap, setSnap] = useState<AppUpdateState>(state);

  useEffect(() => {
    setSnap(state);
    return subscribeAppUpdate(() => {
      setSnap(state);
    });
  }, []);

  return {
    ...snap,
    checkForUpdates: () => checkForAppUpdates({ manual: true }),
    applyUpdateNow: () => applyAppUpdateNow(pendingBuildId || snap.latestBuildId || undefined),
    setAutoUpdateEnabled,
    dismissJustUpdated,
  };
}
