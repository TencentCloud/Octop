import { useEffect, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { workspaceApi } from "../../api/modules/workspace";
import { ApiResponseError } from "../../api/responseError";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { useGlobalThreadSearch } from "../../hooks/useGlobalThreadSearch";
import type {
  ConversationGroupItem,
  ConversationHitItem,
  ExpertHitItem,
  FileHitItem,
} from "../../api/modules/threadSearch";
import GlobalSearchModal from "./GlobalSearchModal";
import {
  closeGlobalSearch,
  isGlobalSearchOpen,
  openGlobalSearch,
  readGlobalSearchSnapshot,
  saveGlobalSearchSnapshot,
  setPendingSearchJump,
  shouldRestoreGlobalSearch,
  subscribeGlobalSearch,
} from "./globalSearchSession";
import { message as antMessage } from "@/utils/antdMessage";
import { useTranslation } from "react-i18next";

export default function GlobalSearchHost({
  onOpenFilePreview,
}: {
  onOpenFilePreview: (path: string, agentId?: string | null) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useCurrentUser();
  const open = useSyncExternalStore(
    subscribeGlobalSearch,
    isGlobalSearchOpen,
    () => false,
  );
  const search = useGlobalThreadSearch({
    open,
    identity: { userId: user?.id ?? null },
  });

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
      else openGlobalSearch({ restore: Boolean(readGlobalSearchSnapshot()) });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (shouldRestoreGlobalSearch()) {
      const snapshot = readGlobalSearchSnapshot();
      if (snapshot) search.restoreSnapshot(snapshot);
      void search.refreshVisibility();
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

  const openFile = async (item: FileHitItem) => {
    try {
      await workspaceApi.readWorkspaceFile(
        item.producer_agent_id,
        item.relative_path,
      );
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
      onOpenFilePreview(item.relative_path, item.producer_agent_id);
    } catch (error) {
      const missing =
        error instanceof ApiResponseError &&
        (error.status === 404 || error.status === 410);
      antMessage.warning(
        missing
          ? t("chat.globalSearch.fileMissing", "文件已缺失，仍可回到会话")
          : t("chat.globalSearch.fileDenied", "无法打开该文件"),
      );
    }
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
      onOpenFile={(item) => void openFile(item)}
      onBackToThread={backToThread}
    />
  );
}
