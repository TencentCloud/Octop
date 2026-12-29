import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import { desktopApi } from "../api/modules/desktop";

export type DesktopInstallPhase =
  | "idle"
  | "installing"
  | "install_success"
  | "install_failed";

export interface DesktopInstallState {
  phase: DesktopInstallPhase;
  logs: string[];
}

// Module-level store so the install progress (and its SSE stream) persists
// across RemoteDesktopPage mount/unmount. Leaving and re-entering the page
// keeps showing the ongoing installation instead of aborting it.
export const useDesktopInstallStore = create<DesktopInstallState>()(() => ({
  phase: "idle",
  logs: [],
}));
let controller: AbortController | null = null;

export function startDesktopInstall(): void {
  if (useDesktopInstallStore.getState().phase === "installing") return;
  controller?.abort();
  useDesktopInstallStore.setState({ phase: "installing", logs: [] });
  controller = desktopApi.installDesktop(
    (line) =>
      useDesktopInstallStore.setState((s) => ({
        logs: [...s.logs, line],
      })),
    (success) => {
      controller = null;
      useDesktopInstallStore.setState({
        phase: success ? "install_success" : "install_failed",
      });
    },
  );
}

export function cancelDesktopInstall(): void {
  controller?.abort();
  controller = null;
  useDesktopInstallStore.setState({ phase: "idle", logs: [] });
}

export function resetDesktopInstall(): void {
  if (useDesktopInstallStore.getState().phase === "installing") return;
  useDesktopInstallStore.setState({ phase: "idle", logs: [] });
}

export function useDesktopInstall(): DesktopInstallState {
  return useDesktopInstallStore(
    useShallow((s) => ({ phase: s.phase, logs: s.logs })),
  );
}
