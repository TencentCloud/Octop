import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useCommittedRef } from "@octop/ui";
import { useNavigate } from "react-router-dom";
import { useAgent } from "../../context/AgentContext";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import {
  CLASSIC_CHAT_BASE_PATH,
  sessionPath,
} from "../../layouts/chatHistoryRail";
import {
  searchIdentityKey,
  useGlobalThreadSearch,
} from "../../hooks/useGlobalThreadSearch";
import type {
  ConversationHitItem,
  FileHitItem,
} from "../../api/modules/threadSearch";
import GlobalSearchModal from "./GlobalSearchModal";
import {
  clearGlobalSearchSnapshot,
  closeGlobalSearch,
  isGlobalSearchOpen,
  openGlobalSearch,
  readGlobalSearchSnapshot,
  saveGlobalSearchSnapshot,
  setPendingSearchJump,
  shouldRestoreGlobalSearch,
  subscribeGlobalSearch,
} from "./globalSearchSession";

export default function GlobalSearchHost({
  isProjectLayout = false,
}: {
  isProjectLayout?: boolean;
}) {
  const navigate = useNavigate();
  const user = useCurrentUser();
  const { agents } = useAgent();
  const agentNames = useMemo(
    () => new Map(agents.map((agent) => [agent.agent_id, agent.name])),
    [agents],
  );
  const identity = { userId: user?.id ?? null };
  const identityKey = searchIdentityKey(identity);
  const identityKeyRef = useRef(identityKey);
  const open = useSyncExternalStore(
    subscribeGlobalSearch,
    isGlobalSearchOpen,
    () => false,
  );
  const search = useGlobalThreadSearch({
    open,
    identity,
  });
  const takeSnapshotRef = useCommittedRef(search.takeSnapshot);

  useEffect(() => {
    return () => closeGlobalSearch();
  }, []);

  useEffect(() => {
    if (identityKeyRef.current !== identityKey) {
      identityKeyRef.current = identityKey;
      clearGlobalSearchSnapshot();
    }
  }, [identityKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      ) {
        return;
      }
      if (
        event.altKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      event.preventDefault();
      if (isGlobalSearchOpen()) {
        saveGlobalSearchSnapshot(takeSnapshotRef.current());
        closeGlobalSearch();
      } else {
        const snapshot = readGlobalSearchSnapshot();
        openGlobalSearch({
          restore: Boolean(snapshot && snapshot.identityKey === identityKey),
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [identityKey, takeSnapshotRef]);

  const restoreOnOpen = useEffectEvent(() => {
    if (shouldRestoreGlobalSearch()) {
      const snapshot = readGlobalSearchSnapshot();
      if (snapshot && snapshot.identityKey === identityKey) {
        search.restoreSnapshot(snapshot);
      } else {
        clearGlobalSearchSnapshot();
      }
    }
  });

  useEffect(() => {
    if (!open) return;
    restoreOnOpen();
  }, [open]);

  const rememberAndClose = () => {
    saveGlobalSearchSnapshot(search.takeSnapshot());
    closeGlobalSearch();
  };

  const navigateToThread = (agentId: string, threadId: string) => {
    navigate(
      isProjectLayout
        ? sessionPath(threadId)
        : `${CLASSIC_CHAT_BASE_PATH}/${encodeURIComponent(agentId)}/${encodeURIComponent(threadId)}`,
    );
  };

  const jumpToThread = (
    agentId: string,
    threadId: string,
    anchorKey?: string | null,
  ) => {
    rememberAndClose();
    setPendingSearchJump({
      kind: "conversation",
      agentId,
      threadId,
      anchorKey,
    });
    navigateToThread(agentId, threadId);
  };

  const openConversation = (item: ConversationHitItem) => {
    jumpToThread(item.agent_id, item.thread_id, item.anchor_key);
  };

  const backToThread = (item: FileHitItem) => {
    jumpToThread(item.agent_id, item.thread_id);
  };

  const openFile = (item: FileHitItem) => {
    rememberAndClose();
    setPendingSearchJump({
      kind: "file",
      agentId: item.agent_id,
      threadId: item.thread_id,
      producerAgentId: item.producer_agent_id,
      relativePath: item.relative_path,
      filename: item.filename,
    });
    navigateToThread(item.agent_id, item.thread_id);
  };

  return (
    <GlobalSearchModal
      open={open}
      search={search}
      agentNames={agentNames}
      onClose={() => {
        saveGlobalSearchSnapshot(search.takeSnapshot());
        closeGlobalSearch();
      }}
      onOpenConversation={openConversation}
      onOpenFile={openFile}
      onBackToThread={backToThread}
    />
  );
}
