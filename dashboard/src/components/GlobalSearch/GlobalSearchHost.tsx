import { useEffect, useRef, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import {
  searchIdentityKey,
  useGlobalThreadSearch,
} from "../../hooks/useGlobalThreadSearch";
import type {
  ConversationGroupItem,
  ConversationHitItem,
  ExpertHitItem,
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
  onOpenFilePreview: (path: string, agentId?: string | null) => void;
}) {
  const navigate = useNavigate();
  const user = useCurrentUser();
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
      if (event.altKey) return;
      event.preventDefault();
      if (isGlobalSearchOpen()) closeGlobalSearch();
      else {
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
    setPendingSearchJump({
      kind: "conversation",
      agentId,
      threadId,
      anchorKey,
    });
    navigate(`/chat/${agentId}/${threadId}`);
  };

  const openExpert = (item: ExpertHitItem) => {
    rememberAndClose();
    navigate(`/chat/${item.agent_id}`);
  };

  const openConversation = (
    item: ConversationGroupItem | ConversationHitItem,
  ) => {
    const hit = "best_hit" in item ? item.best_hit : item;
    jumpToThread(hit.agent_id, hit.thread_id, hit.anchor_key);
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
      onClose={() => {
        saveGlobalSearchSnapshot(search.takeSnapshot());
        closeGlobalSearch();
      }}
      onOpenExpert={openExpert}
      onOpenConversation={openConversation}
      onOpenFile={openFile}
      onBackToThread={backToThread}
    />
  );
}
