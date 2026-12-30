/**
 * Module-level chat store that survives React component unmount/remount cycles.
 *
 * Key idea: WebSocket streams and accumulated messages live *outside* React.
 * Components subscribe to updates and get the latest snapshot on mount.
 * When the user navigates away and comes back, the messages (including
 * any in-flight streaming content) are still available.
 */

export type {
  ChatAttachment,
  ChatMessage,
  HitlActionRequest,
  HitlRequestData,
  SessionSnapshot,
  SessionStreamState,
  ToolCallData,
  UserComposerContext,
} from "./sseHelpers";

export {
  setFocusedChatSession,
  getFocusedChatSession,
  settleIdleCronTurn,
  setPendingPrefillText,
  consumePendingPrefillText,
  setPendingPrefillAttachments,
  consumePendingPrefillAttachments,
  readInputDraft,
  writeInputDraft,
  readInputDraftAttachments,
  writeInputDraftAttachments,
  listInputDraftKeys,
  onInputDraftChange,
} from "./chatStoreFocus";

export type {
  ToolEventKind,
  ToolEvent,
  StreamEventKind,
  StreamEvent,
  SlashActionEvent,
  SessionEventKind,
  SessionEvent,
} from "./chatStoreEvents";
export {
  onToolEvent,
  onStreamEvent,
  onSlashAction,
  emitToolEvent,
  onSessionEvent,
  emitSessionEvent,
} from "./chatStoreEvents";

export { hostWorkDelegated, hasLiveSocket } from "./chatStoreRuntime";

export {
  subscribe,
  beginHistoryRead,
  hydrateTurn,
  isHistoryReadCurrent,
  getSnapshot,
  setPendingPlanPath,
  setMessages,
  setHistoryPage,
  restoreInflightTail,
  invalidateHistory,
  isHistoryStale,
  prependHistoryMessages,
  setHistoryLoadingMore,
  appendUserMessage,
  truncateAndReplaceUserMessage,
  appendPushMessage,
  clearMessages,
  cancelStream,
  removeSession,
  detachSessionKey,
  renameSessionKey,
  resolveSessionKey,
  debugDump,
} from "./chatStoreSession";

export { setSessionTeamRoom, ingestHarnessChunk } from "./chatStoreHarness";

export { patchToolResultData } from "./chatStoreTools";

export { attachThread } from "./chatStoreHitl";

export { sendTurn, resumeHitl } from "./chatStoreSend";

export type { SteerRestoreEvent, SharedTurnBusyEvent } from "./chatStoreSteer";
export {
  onSharedTurnBusy,
  onSteerRestore,
  sharedTurnBlocksSender,
  sendSteerWhileBusy,
  withdrawCommittedSteer,
  getActiveTurnId,
  setSessionExpertId,
  getSessionExpertId,
} from "./chatStoreSteer";
