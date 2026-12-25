import type { GlobalSearchSnapshot } from "../../hooks/useGlobalThreadSearch";

export interface SearchJumpTarget {
  kind: "conversation" | "file";
  agentId: string;
  threadId?: string;
  anchorKey?: string | null;
  query?: string;
  producerAgentId?: string;
  relativePath?: string;
  filename?: string;
}

type Listener = () => void;

let open = false;
let restoreOnOpen = false;
let snapshot: GlobalSearchSnapshot | null = null;
let pendingJump: SearchJumpTarget | null = null;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeGlobalSearch(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isGlobalSearchOpen(): boolean {
  return open;
}

export function shouldRestoreGlobalSearch(): boolean {
  return restoreOnOpen;
}

export function openGlobalSearch(options?: { restore?: boolean }) {
  restoreOnOpen = Boolean(options?.restore && snapshot);
  open = true;
  emit();
}

export function closeGlobalSearch() {
  open = false;
  restoreOnOpen = false;
  emit();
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
