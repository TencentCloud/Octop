import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { useAgent } from "../../context/AgentContext";
import { useCurrentUser } from "../../hooks/useCurrentUser";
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
  onOpenFilePreview: _onOpenFilePreview,
}: {
  onOpenFilePreview?: (path: string, agentId?: string | null) => void;
} = {}) {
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
  const takeSnapshotRef = useRef(search.takeSnapshot);
  takeSnapshotRef.current = search.takeSnapshot;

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
  }, [identityKey]);

  useEffect(() => {
    if (!open) return;
    if (shouldRestoreGlobalSearch()) {
      const snapshot = readGlobalSearchSnapshot();
      if (snapshot && snapshot.identityKey === identityKey) {
        search.restoreSnapshot(snapshot);
      } else {
        clearGlobalSearchSnapshot();
      }
    }
    // Restore once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const rememberAndClose = () => {
    saveGlobalSearchSnapshot(search.takeSnapshot());
    closeGlobalSearch();
  };

  const jumpToThread = (
    agentId: string,
    threadId: string,
    anchorKey?: string | null,
  ) => {
    rememberAndClose();
    const query = search.submittedQuery || search.query.trim();
    setPendingSearchJump({
      kind: "conversation",
      ...(anchorKey && query ? { query } : {}),
      agentId,
      threadId,
      anchorKey,
    });
    navigate(`/chat/${agentId}/${threadId}`);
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
    navigate(`/chat/${item.agent_id}/${item.thread_id}`);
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
