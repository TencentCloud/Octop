import { create } from "zustand";

/**
 * Capture beforeinstallprompt synchronously at module load time.
 *
 * IMPORTANT: This file must be imported as early as possible (top of main.tsx)
 * because Chrome fires beforeinstallprompt right after the SW activates and
 * the page load event — which can happen BEFORE React mounts and runs useEffect.
 * If we register the listener inside a component useEffect, we always miss it.
 *
 * Pattern: capture here → store in Zustand store → React component reads it.
 */

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface PwaInstallSnapshot {
  prompt: BeforeInstallPromptEvent | null;
  swReady: boolean;
  installed: boolean;
}

interface PwaPromptStoreState {
  deferredPrompt: BeforeInstallPromptEvent | null;
  installed: boolean;
  swReady: boolean;
  snapshot: PwaInstallSnapshot;
}

const initialSnapshot: PwaInstallSnapshot = {
  prompt: null,
  swReady: false,
  installed: false,
};

export const usePwaPromptStore = create<PwaPromptStoreState>()(() => ({
  deferredPrompt: null,
  installed: false,
  swReady: false,
  snapshot: initialSnapshot,
}));

function updatePwaState(
  partial: Partial<
    Pick<PwaPromptStoreState, "deferredPrompt" | "installed" | "swReady">
  >,
): void {
  usePwaPromptStore.setState((prev) => {
    const deferredPrompt =
      partial.deferredPrompt !== undefined
        ? partial.deferredPrompt
        : prev.deferredPrompt;
    const installed =
      partial.installed !== undefined ? partial.installed : prev.installed;
    const swReady =
      partial.swReady !== undefined ? partial.swReady : prev.swReady;
    const prompt = installed ? null : deferredPrompt;
    const snapshot =
      prev.snapshot.prompt === prompt &&
      prev.snapshot.swReady === swReady &&
      prev.snapshot.installed === installed
        ? prev.snapshot
        : { prompt, swReady, installed };
    return { deferredPrompt, installed, swReady, snapshot };
  });
}

function _refreshSwReady(): void {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.getRegistration("/").then((reg) => {
    const ready = !!(reg?.active || navigator.serviceWorker.controller);
    if (ready !== usePwaPromptStore.getState().swReady) {
      updatePwaState({ swReady: ready });
    }
  });
}

// Capture the event synchronously as early as possible.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    updatePwaState({ deferredPrompt: e as BeforeInstallPromptEvent });
  });

  window.addEventListener("appinstalled", () => {
    updatePwaState({ installed: true, deferredPrompt: null });
  });

  window.addEventListener("load", () => {
    _refreshSwReady();
    navigator.serviceWorker?.addEventListener(
      "controllerchange",
      _refreshSwReady,
    );
  });

  // SW may already control the page on repeat visits before load fires.
  _refreshSwReady();
}

/** Reactive hook for install UI state (prompt + SW readiness). */
export function usePwaInstallSnapshot(): PwaInstallSnapshot {
  return usePwaPromptStore((s) => s.snapshot);
}

/** Subscribe to prompt state changes. */
export function subscribePwaPrompt(fn: () => void): () => void {
  return usePwaPromptStore.subscribe((curr, prev) => {
    if (curr.snapshot !== prev.snapshot) fn();
  });
}

/** Snapshot (legacy — prompt only). */
export function getPwaPromptSnapshot(): BeforeInstallPromptEvent | null {
  const s = usePwaPromptStore.getState();
  if (s.installed) return null;
  return s.deferredPrompt;
}

/** Broader install UI snapshot (prompt + SW readiness). */
export function getPwaInstallSnapshot(): PwaInstallSnapshot {
  return usePwaPromptStore.getState().snapshot;
}

/** Trigger the native install dialog. */
export async function triggerInstall(): Promise<
  "accepted" | "dismissed" | "unavailable"
> {
  const deferredPrompt = usePwaPromptStore.getState().deferredPrompt;
  if (!deferredPrompt) return "unavailable";
  await deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  updatePwaState({ deferredPrompt: null });
  return outcome;
}

/** Wait until Chrome fires beforeinstallprompt (or timeout). */
export function waitForInstallPrompt(
  timeoutMs = 4000,
): Promise<BeforeInstallPromptEvent | null> {
  const existing = usePwaPromptStore.getState().deferredPrompt;
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (prompt: BeforeInstallPromptEvent | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsub();
      resolve(prompt);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const unsub = subscribePwaPrompt(() => {
      const prompt = usePwaPromptStore.getState().deferredPrompt;
      if (prompt) finish(prompt);
    });
  });
}
