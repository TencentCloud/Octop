import { createStore } from "zustand/vanilla";
import type { GlobalSearchSnapshot } from "../../hooks/useGlobalThreadSearch";

export interface SearchJumpTarget {
  kind: "conversation" | "file";
  agentId: string;
  threadId?: string;
  anchorKey?: string | null;
  producerAgentId?: string;
  relativePath?: string;
  filename?: string;
}

/** Reactive open state; React reads it with ``useStore(globalSearchStore, …)``. */
export const globalSearchStore = createStore<{
  open: boolean;
  restoreOnOpen: boolean;
}>()(() => ({ open: false, restoreOnOpen: false }));

let snapshot: GlobalSearchSnapshot | null = null;
let pendingJump: SearchJumpTarget | null = null;

export function isGlobalSearchOpen(): boolean {
  return globalSearchStore.getState().open;
}

export function shouldRestoreGlobalSearch(): boolean {
  return globalSearchStore.getState().restoreOnOpen;
}

export function openGlobalSearch(options?: { restore?: boolean }) {
  globalSearchStore.setState({
    open: true,
    restoreOnOpen: Boolean(options?.restore && snapshot),
  });
}

export function closeGlobalSearch() {
  globalSearchStore.setState({ open: false, restoreOnOpen: false });
}

export function saveGlobalSearchSnapshot(next: GlobalSearchSnapshot) {
  snapshot = next;
}

export function readGlobalSearchSnapshot(): GlobalSearchSnapshot | null {
  return snapshot;
}

export function clearGlobalSearchSnapshot() {
  snapshot = null;
}

export function setPendingSearchJump(target: SearchJumpTarget | null) {
  pendingJump = target;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("octop:search-jump"));
  }
}

export function takePendingSearchJump(): SearchJumpTarget | null {
  const next = pendingJump;
  pendingJump = null;
  return next;
}

export function peekPendingSearchJump(): SearchJumpTarget | null {
  return pendingJump;
}
