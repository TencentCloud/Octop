import {
  useState,
  useCallback,
  useRef,
  useEffect,
  type MutableRefObject,
} from "react";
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
  highlightQuery: string | null;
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
  failedHistoryOperation,
}: {
  stableSessionId: string;
  agentId: string | null;
  loadHistory: (targetThreadId: string) => Promise<void>;
  setHistoryError: (value: boolean) => void;
  failedHistoryOperation: MutableRefObject<FailedHistoryOp>;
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

  useEffect(() => {
    const aroundGeneration = aroundGenRef;
    ++aroundGeneration.current;
    aroundPageInFlightRef.current = false;
    setAnchorWindow(null);
    setAnchorNotice(null);
    setAnchorLoading(false);
    return () => {
      ++aroundGeneration.current;
      aroundPageInFlightRef.current = false;
    };
  }, [stableSessionId, agentId]);

  const resetAnchorWindow = useCallback(() => {
    ++aroundGenRef.current;
    aroundPageInFlightRef.current = false;
    setAnchorWindow(null);
    setAnchorNotice(null);
    setAnchorLoading(false);
  }, []);

  const openAnchorWindow = useCallback(
    async (
      targetThreadId: string,
      anchor: string,
      highlightQuery?: string | null,
    ) => {
      if (!agentId || !targetThreadId || !anchor) return;
      const gen = ++aroundGenRef.current;
      aroundPageInFlightRef.current = false;
      setAnchorLoading(true);
      try {
        const around = await threadSearchApi.historyAround(
          agentId,
          targetThreadId,
          { anchor, direction: "around" },
        );
        if (aroundGenRef.current !== gen) return;
        const converted = convertAroundMessages(around.messages, agentId);
        if (converted.length === 0) {
          setAnchorWindow(null);
          setAnchorNotice("empty");
          setAnchorLoading(false);
          chatStore.invalidateHistory(targetThreadId);
          await loadHistory(targetThreadId);
          return;
        }
        setAnchorWindow({
          messages: converted,
          targetAnchorKey: around.target_anchor_key,
          highlightQuery: around.target_anchor_key
            ? highlightQuery?.trim() || null
            : null,
          anchorStale: around.anchor_stale,
          hasOlder: around.has_older,
          hasNewer: around.has_newer,
          olderCursor: around.older_cursor,
          newerCursor: around.newer_cursor,
          generation: around.generation,
        });
        setAnchorNotice(
          around.anchor_stale && converted.length > 0 ? "stale" : null,
        );
        setHistoryError(false);
      } catch {
        if (aroundGenRef.current === gen) {
          setAnchorWindow(null);
          failedHistoryOperation.current = "initial";
          setHistoryError(true);
          setAnchorNotice("empty");
          setAnchorLoading(false);
          chatStore.invalidateHistory(targetThreadId);
          await loadHistory(targetThreadId);
        }
      } finally {
        if (aroundGenRef.current === gen) setAnchorLoading(false);
      }
    },
    [agentId, failedHistoryOperation, loadHistory, setHistoryError],
  );

  const loadOlderAround = useCallback(async (): Promise<boolean> => {
    if (!agentId || !anchorWindow?.hasOlder || !anchorWindow.olderCursor) {
      return false;
    }
    if (aroundPageInFlightRef.current) return false;
    const gen = aroundGenRef.current;
    aroundPageInFlightRef.current = true;
    setAnchorLoading(true);
    try {
      const around = await threadSearchApi.historyAround(
        agentId,
        stableSessionId,
        {
          direction: "older",
          cursor: anchorWindow.olderCursor,
        },
      );
      if (aroundGenRef.current !== gen) return false;
      if (around.generation !== anchorWindow.generation) {
        setAnchorWindow(null);
        setAnchorNotice("generation");
        setAnchorLoading(false);
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      const incoming = convertAroundMessages(around.messages, agentId);
      if (around.anchor_stale) {
        setAnchorNotice(
          incoming.length > 0 || anchorWindow.messages.length > 0
            ? "stale"
            : "empty",
        );
      }
      if (incoming.length === 0 && anchorWindow.messages.length === 0) {
        setAnchorWindow(null);
        setAnchorNotice("empty");
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      setAnchorWindow((current) => {
        if (!current) return current;
        if (current.generation !== around.generation) return current;
        return {
          ...current,
          messages: mergeAroundPages(current.messages, incoming, "older"),
          hasOlder: around.has_older,
          olderCursor: around.older_cursor,
          anchorStale: current.anchorStale || around.anchor_stale,
          generation: current.generation,
        };
      });
      setHistoryError(false);
      return true;
    } catch {
      if (aroundGenRef.current === gen) {
        failedHistoryOperation.current = "around_older";
        setHistoryError(true);
      }
      return false;
    } finally {
      if (aroundGenRef.current === gen) {
        aroundPageInFlightRef.current = false;
        setAnchorLoading(false);
      }
    }
  }, [
    agentId,
    anchorWindow,
    failedHistoryOperation,
    loadHistory,
    setHistoryError,
    stableSessionId,
  ]);

  const loadNewerAround = useCallback(async (): Promise<boolean> => {
    if (!agentId || !anchorWindow?.hasNewer || !anchorWindow.newerCursor) {
      return false;
    }
    if (aroundPageInFlightRef.current) return false;
    const gen = aroundGenRef.current;
    aroundPageInFlightRef.current = true;
    setAnchorLoading(true);
    try {
      const around = await threadSearchApi.historyAround(
        agentId,
        stableSessionId,
        {
          direction: "newer",
          cursor: anchorWindow.newerCursor,
        },
      );
      if (aroundGenRef.current !== gen) return false;
      if (around.generation !== anchorWindow.generation) {
        setAnchorWindow(null);
        setAnchorNotice("generation");
        setAnchorLoading(false);
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      const incoming = convertAroundMessages(around.messages, agentId);
      if (around.anchor_stale) {
        setAnchorNotice(
          incoming.length > 0 || anchorWindow.messages.length > 0
            ? "stale"
            : "empty",
        );
      }
      if (incoming.length === 0 && anchorWindow.messages.length === 0) {
        setAnchorWindow(null);
        setAnchorNotice("empty");
        chatStore.invalidateHistory(stableSessionId);
        await loadHistory(stableSessionId);
        return false;
      }
      setAnchorWindow((current) => {
        if (!current) return current;
        if (current.generation !== around.generation) return current;
        return {
          ...current,
          messages: mergeAroundPages(current.messages, incoming, "newer"),
          hasNewer: around.has_newer,
          newerCursor: around.newer_cursor,
          anchorStale: current.anchorStale || around.anchor_stale,
          generation: current.generation,
        };
      });
      setHistoryError(false);
      return true;
    } catch {
      if (aroundGenRef.current === gen) {
        failedHistoryOperation.current = "around_newer";
        setHistoryError(true);
      }
      return false;
    } finally {
      if (aroundGenRef.current === gen) {
        aroundPageInFlightRef.current = false;
        setAnchorLoading(false);
      }
    }
  }, [
    agentId,
    anchorWindow,
    failedHistoryOperation,
    loadHistory,
    setHistoryError,
    stableSessionId,
  ]);

  const dismissAnchorHighlight = useCallback(() => {
    setAnchorWindow((current) => {
      if (!current || (!current.targetAnchorKey && !current.highlightQuery)) {
        return current;
      }
      return { ...current, targetAnchorKey: null, highlightQuery: null };
    });
  }, []);

  const exitAnchorWindow = useCallback(async () => {
    resetAnchorWindow();
    chatStore.invalidateHistory(stableSessionId);
    await loadHistory(stableSessionId);
  }, [loadHistory, resetAnchorWindow, stableSessionId]);

  return {
    anchorWindow,
    anchorNotice,
    anchorLoading,
    resetAnchorWindow,
    openAnchorWindow,
    loadOlderAround,
    loadNewerAround,
    dismissAnchorHighlight,
    exitAnchorWindow,
  };
}
