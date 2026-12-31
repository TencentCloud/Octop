import { useState, useCallback, useRef, useEffect } from "react";
import * as chatStore from "./chatStore";
import { threadSearchApi } from "@/api/modules/threadSearch";
import {
  convertAroundMessages,
  mergeAroundPages,
  type AnchoredChatMessage,
} from "../utils/aroundHistory";

export type FailedHistoryOp =
  | "initial"
  | "older"
  | "latest"
  | "around_older"
  | "around_newer";

export interface AnchorWindowState {
  messages: AnchoredChatMessage[];
  targetAnchorKey: string | null;
  anchorStale: boolean;
  hasOlder: boolean;
  hasNewer: boolean;
  olderCursor: string | null;
  newerCursor: string | null;
  generation: number;
}

export function useChatAnchorWindow({
  stableSessionId,
  agentId,
  loadHistory,
  setHistoryError,
  onFailedOperation,
}: {
  stableSessionId: string;
  agentId: string | null;
  loadHistory: (targetThreadId: string) => Promise<void>;
  setHistoryError: (value: boolean) => void;
  onFailedOperation: (op: FailedHistoryOp) => void;
}) {
  const [anchorWindow, setAnchorWindow] = useState<AnchorWindowState | null>(
    null,
  );
  const [anchorNotice, setAnchorNotice] = useState<
    "stale" | "empty" | "generation" | null
  >(null);
  const [anchorLoading, setAnchorLoading] = useState(false);
  const aroundGenRef = useRef(0);
  const aroundPageInFlightRef = useRef(false);

  const resetAnchorWindow = useCallback(() => {
    ++aroundGenRef.current;
    aroundPageInFlightRef.current = false;
    setAnchorWindow(null);
    setAnchorNotice(null);
    setAnchorLoading(false);
  }, []);

  useEffect(() => {
    resetAnchorWindow();
    const generation = aroundGenRef;
    return () => {
      ++generation.current;
    };
  }, [stableSessionId, agentId, resetAnchorWindow]);

  const loadLatest = useCallback(
    (threadId: string, notice?: "empty" | "generation") => {
      resetAnchorWindow();
      if (notice) setAnchorNotice(notice);
      chatStore.invalidateHistory(threadId);
      return loadHistory(threadId);
    },
    [loadHistory, resetAnchorWindow],
  );

  const openAnchorWindow = useCallback(
    async (targetThreadId: string, anchor: string) => {
      if (!agentId || !targetThreadId || !anchor) return;
      const gen = ++aroundGenRef.current;
      aroundPageInFlightRef.current = true;
      setAnchorLoading(true);
      const finish = () => {
        if (aroundGenRef.current === gen) {
          aroundPageInFlightRef.current = false;
          setAnchorLoading(false);
        }
      };
      try {
        const around = await threadSearchApi.historyAround(
          agentId,
          targetThreadId,
          { anchor, direction: "around" },
        );
        if (aroundGenRef.current !== gen) return;
        const converted = convertAroundMessages(around.messages, agentId);
        if (converted.length === 0) {
          finish();
          return loadLatest(targetThreadId, "empty");
        }
        setAnchorWindow({
          messages: converted,
          targetAnchorKey: around.target_anchor_key,
          anchorStale: around.anchor_stale,
          hasOlder: around.has_older,
          hasNewer: around.has_newer,
          olderCursor: around.older_cursor,
          newerCursor: around.newer_cursor,
          generation: around.generation,
        });
        let notice: "stale" | null = null;
        if (around.anchor_stale) notice = "stale";
        setAnchorNotice(notice);
        setHistoryError(false);
      } catch {
        if (aroundGenRef.current === gen) {
          onFailedOperation("initial");
          setHistoryError(true);
          finish();
          return loadLatest(targetThreadId, "empty");
        }
      }
      finish();
    },
    [agentId, loadLatest, onFailedOperation, setHistoryError],
  );

  const loadAroundPage = useCallback(
    async (direction: "older" | "newer", limit?: number): Promise<boolean> => {
      if (!agentId || !anchorWindow || aroundPageInFlightRef.current)
        return false;
      const older = direction === "older";
      const cursor = older
        ? anchorWindow.hasOlder && anchorWindow.olderCursor
        : anchorWindow.hasNewer && anchorWindow.newerCursor;
      if (!cursor) return false;
      const gen = aroundGenRef.current;
      aroundPageInFlightRef.current = true;
      setAnchorLoading(true);
      const finish = () => {
        if (aroundGenRef.current === gen) {
          aroundPageInFlightRef.current = false;
          setAnchorLoading(false);
        }
      };
      let ok = false;
      const params = {
        direction,
        cursor,
        ...(limit !== undefined
          ? older
            ? { before: limit }
            : { after: limit }
          : {}),
      };
      try {
        const page = await threadSearchApi.historyAround(
          agentId,
          stableSessionId,
          params,
        );
        if (aroundGenRef.current !== gen) return false;
        if (page.generation !== anchorWindow.generation) {
          await loadLatest(stableSessionId, "generation");
          finish();
          return false;
        }
        const incoming = convertAroundMessages(page.messages, agentId);
        if (page.anchor_stale) setAnchorNotice("stale");
        // A window is opened only with nonempty messages. An empty page may
        // exhaust one cursor, but must not replace the other side or the target.
        setAnchorWindow((current) => {
          if (!current || current.generation !== page.generation)
            return current;
          return {
            ...current,
            messages: mergeAroundPages(current.messages, incoming, direction),
            anchorStale: current.anchorStale || page.anchor_stale,
            ...(older
              ? { hasOlder: page.has_older, olderCursor: page.older_cursor }
              : { hasNewer: page.has_newer, newerCursor: page.newer_cursor }),
          };
        });
        setHistoryError(false);
        ok = true;
      } catch {
        if (aroundGenRef.current === gen) {
          onFailedOperation(older ? "around_older" : "around_newer");
          setHistoryError(true);
        }
      }
      finish();
      return ok;
    },
    [
      agentId,
      anchorWindow,
      loadLatest,
      onFailedOperation,
      setHistoryError,
      stableSessionId,
    ],
  );

  const loadOlderAround = useCallback(
    (limit?: number) => loadAroundPage("older", limit),
    [loadAroundPage],
  );
  const loadNewerAround = useCallback(
    (limit?: number) => loadAroundPage("newer", limit),
    [loadAroundPage],
  );

  const exitAnchorWindow = useCallback(
    () => loadLatest(stableSessionId),
    [loadLatest, stableSessionId],
  );

  return {
    anchorWindow,
    anchorNotice,
    anchorLoading,
    resetAnchorWindow,
    openAnchorWindow,
    loadOlderAround,
    loadNewerAround,
    exitAnchorWindow,
  };
}
