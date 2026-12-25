import { createStore } from "zustand/vanilla";
import { type SessionSnapshot, type SessionStreamState } from "./sseHelpers";
import { type UsageChunk } from "@/utils/parseHarnessChunk";

export interface ChatSnapshotsStoreState {
  snapshots: Record<string, SessionSnapshot>;
}

/** Reactive Zustand store holding published SessionSnapshots per session key. */
export const chatSnapshotsStore = createStore<ChatSnapshotsStoreState>()(
  () => ({
    snapshots: {},
  }),
);

export const chatStoreMut = {
  focusedChatSessionId: null as string | null,
  nextHistoryEpoch: 0,
};

/** Sessions that dropped while unfocused; re-attach when the tab is shown again. */
export const pendingResumeBySession = new Map<
  string,
  {
    agentId: string;
    threadId: string;
    onStreamEnd?: () => void;
    resumeAttempt: number;
    opts?: { afterUnexpectedDrop?: boolean };
  }
>();

/** Default snapshot for sessions that don't exist yet. Stable reference. */
export const EMPTY_SNAPSHOT: SessionSnapshot = Object.freeze({
  messages: [],
  isStreaming: false,
  thinkingStartedAt: null,
  runUsage: null,
  contextUsage: null,
  historyHasMore: false,
  historyLoadingMore: false,
  historyNextOffset: 0,
  historyHydrated: false,
  pendingPlanPath: null,
  liveSpeakers: [] as string[],
  activeTurnId: null,
});

export const sessionStates = new Map<string, SessionStreamState>();

/** Per-call samples let reconnects replace replayed usage instead of double-counting. */
export const usageSamplesByState = new WeakMap<
  SessionStreamState,
  Map<string, UsageChunk["usage"]>
>();

export type LiveSocket = {
  ws: WebSocket;
  agentId: string;
  threadId: string;
  /**
   * Socket was closed on purpose (replace / done / user stop). Unexpected drop
   * is false so auto-resume can re-subscribe.
   */
  intentionalClose: boolean;
  /**
   * User hit stop (or cancelStream). Distinct from intentional socket *replace*
   * while the server turn should keep running.
   */
  userCancelled: boolean;
  /** Subscribe-only socket — replacing it must not send `cancel` to the host. */
  listenOnly?: boolean;
  pingTimer?: ReturnType<typeof setInterval>;
};

export const liveSockets = new Map<string, LiveSocket>();

/** Last stream-related activity (chunk / open / status) for sticky seals. */
export const streamActivityAt = new Map<string, number>();

export const streamWatchdogs = new Map<string, ReturnType<typeof setTimeout>>();
