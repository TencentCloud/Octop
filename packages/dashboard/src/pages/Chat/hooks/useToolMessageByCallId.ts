import { useStore } from "zustand";
import { chatSnapshotsStore } from "./chatStoreState";
import type { ChatMessage } from "./useChat";

/** Live tool message row for a ``toolData.callId`` in the active thread. */
export function useToolMessageByCallId(
  threadId: string | null,
  callId: string,
): ChatMessage | null {
  return useStore(chatSnapshotsStore, (s) => {
    if (!threadId) return null;
    const snap = s.snapshots[threadId];
    if (!snap) return null;
    return (
      snap.messages.find(
        (m) => m.toolData?.callId === callId && m.toolData != null,
      ) ?? null
    );
  });
}
