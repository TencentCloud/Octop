import { useMemo, useRef, useState } from "react";
import { Form, useCommittedRef } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useKnowledgeCatalog } from "@/hooks/useKnowledgeCatalog";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { userCan } from "@/utils/permissions";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeDocument,
} from "@/api/modules/knowledgeBases";
import { useKnowledgeBrowserState } from "./useKnowledgeBrowserState";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useHorizontalResize } from "@/hooks/useHorizontalResize";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useListPanelCollapsed } from "@/hooks/useListPanelCollapsed";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { createDetailRequestGate } from "@/utils/detailRequestGate";
import { canPreviewKnowledgeDocument } from "@/utils/knowledgeDocPreview";
import { KNOWLEDGE_DOC_TREE_ROOT } from "./knowledgeFolder";
import { type TextDocumentFormat } from "./TextDocumentEditorModal";
import { defaultKnowledgeBaseConfig } from "./KnowledgeBaseConfigFields";
import {
  type BaseFormValues,
  type BaseView,
  CATALOG_VIEW_STORAGE_KEY,
  DOCS_VIEW_STORAGE_KEY,
  loadStoredView,
} from "./knowledgeBasesShared";
import { useKnowledgeFeatureDraftState } from "./useKnowledgeFeatureDraftState";
import { useKnowledgePreviewState } from "./useKnowledgePreviewState";

export function useKnowledgeBasesState() {
  const [pageTab, setPageTab] = useState<"mine" | "memory">("mine");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkConsumedRef = useRef<string | null>(null);
  const isMobile = useIsMobile();
  const timeZone = useServerTimezone();
  const user = useCurrentUser();
  const privateOnly =
    userCan(user, "knowledge_bases_private") &&
    !userCan(user, "knowledge_bases");
  const canConfigureKb = userCan(user, "knowledge_settings");
  const {
    viewMode: catalogView,
    setViewMode: setCatalogView,
    showCardView: showCatalogCards,
  } = useCardTableView(loadStoredView(CATALOG_VIEW_STORAGE_KEY));
  const {
    viewMode: docsView,
    setViewMode: setDocsView,
    showCardView: showDocsCards,
  } = useCardTableView(loadStoredView(DOCS_VIEW_STORAGE_KEY));
  const queries = useKnowledgeCatalog(user?.id ?? null);
  const bases = queries.bases.data ?? [];
  const capability = queries.capability.data ?? null;
  const loading = queries.bases.isPending || queries.capability.isPending;
  const [selected, setSelected] = useState<KnowledgeBase | null>(null);
  const selectedIdRef = useCommittedRef<string | null>(selected?.id ?? null);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [currentFolder, setCurrentFolder] = useState("");
  const [docTreeExpanded, setDocTreeExpanded] = useState<string[]>([
    KNOWLEDGE_DOC_TREE_ROOT,
  ]);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [webModalOpen, setWebModalOpen] = useState(false);
  const [webUrl, setWebUrl] = useState("");
  const [webAction, setWebAction] = useState<"preview" | "add" | null>(null);
  const [webPreview, setWebPreview] = useState<Awaited<
    ReturnType<typeof knowledgeBasesApi.previewWebPage>
  > | null>(null);
  const [refreshingPage, setRefreshingPage] = useState<string | null>(null);
  const [folderName, setFolderName] = useState("");
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<KnowledgeDocument | null>(
    null,
  );
  const [renameName, setRenameName] = useState("");
  const [moveTarget, setMoveTarget] = useState<KnowledgeDocument | null>(null);
  const [moveDestination, setMoveDestination] = useState<{
    kbId: string;
    path: string;
  } | null>(null);
  const [moveDocsByBase, setMoveDocsByBase] = useState<
    Record<string, KnowledgeDocument[]>
  >({});
  const [moveLoading, setMoveLoading] = useState(false);
  const [moving, setMoving] = useState(false);
  const browserState = useKnowledgeBrowserState(
    capability,
    capability ? "ready" : queries.capability.isError ? "error" : "loading",
  );
  const { browsingMode, folderEntriesRef, navigationDocs } = browserState;
  const featureDraft = useKnowledgeFeatureDraftState();
  const [detailLoading, setDetailLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [inBase, setInBase] = useState(false);
  const [baseView, setBaseView] = useState<BaseView>("docs");
  const [graphActionsHost, setGraphActionsHost] =
    useState<HTMLDivElement | null>(null);
  const [baseQuery, setBaseQuery] = useState("");
  const [baseDrawerOpen, setBaseDrawerOpen] = useState(false);
  const [editingBaseId, setEditingBaseId] = useState<string | null>(null);

  const previewState = useKnowledgePreviewState();
  const { previewDocId } = previewState;
  const previewableDocs = useMemo(() => {
    if (browsingMode === "v2" && navigationDocs) {
      return navigationDocs.filter((document) =>
        canPreviewKnowledgeDocument(document),
      );
    }
    const source = browsingMode === "v2" ? folderEntriesRef.current : documents;
    return source.filter(
      (document) => !document.is_dir && canPreviewKnowledgeDocument(document),
    );
  }, [browsingMode, documents, folderEntriesRef, navigationDocs]);
  const previewNavIndex = useMemo(
    () =>
      previewDocId
        ? previewableDocs.findIndex((document) => document.id === previewDocId)
        : -1,
    [previewDocId, previewableDocs],
  );

  const [textEditorOpen, setTextEditorOpen] = useState(false);
  const [textEditorMode, setTextEditorMode] = useState<"create" | "edit">(
    "create",
  );
  const [textEditorLoading, setTextEditorLoading] = useState(false);
  const [textEditorSaving, setTextEditorSaving] = useState(false);
  const [textEditorDocId, setTextEditorDocId] = useState<string | null>(null);
  const [textEditorName, setTextEditorName] = useState("");
  const [textEditorFormat, setTextEditorFormat] =
    useState<TextDocumentFormat>("md");
  const [textEditorContent, setTextEditorContent] = useState("");

  const [baseForm] = Form.useForm<BaseFormValues>();
  const iconName = Form.useWatch("icon_name", baseForm);
  const iconUrl = Form.useWatch("icon_url", baseForm);
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [defaultOpenChecked, setDefaultOpenChecked] = useState(false);
  const [baseVisibility, setBaseVisibility] =
    useState<ResourceVisibilityMode>("owner");
  const [baseGroupIds, setBaseGroupIds] = useState<string[]>([]);
  const [baseConfig, setBaseConfig] = useState(defaultKnowledgeBaseConfig);
  const [uploadState, setUploadState] = useState<{
    baseId: string;
    filename: string;
    index: number;
    total: number;
    percent: number;
  } | null>(null);
  const uploadInFlightRef = useRef(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);
  const detailRequestGate = useRef(createDetailRequestGate());
  const { collapsed: docTreeCollapsed, toggle: toggleDocTree } =
    useListPanelCollapsed("octop:knowledge-bases:doc-tree-collapsed", {
      defaultCollapsed: true,
    });
  const { size: docTreeWidth, onResizeStart: onDocTreeResizeStart } =
    useHorizontalResize({
      min: 180,
      max: 420,
      defaultSize: 220,
      storageKey: "octop:knowledge-bases:doc-tree-width",
    });

  return {
    pageTab,
    setPageTab,
    t,
    navigate,
    searchParams,
    setSearchParams,
    deepLinkConsumedRef,
    isMobile,
    timeZone,
    user,
    canConfigureKb,
    privateOnly,
    canViewMemory: userCan(user, "memory"),
    catalogView,
    setCatalogView,
    showCatalogCards,
    docsView,
    setDocsView,
    showDocsCards,
    bases,
    queries,
    selected,
    setSelected,
    selectedIdRef,
    documents,
    setDocuments,
    currentFolder,
    setCurrentFolder,
    docTreeExpanded,
    setDocTreeExpanded,
    folderModalOpen,
    setFolderModalOpen,
    webModalOpen,
    setWebModalOpen,
    webUrl,
    setWebUrl,
    webAction,
    setWebAction,
    webPreview,
    setWebPreview,
    refreshingPage,
    setRefreshingPage,
    folderName,
    setFolderName,
    renameModalOpen,
    setRenameModalOpen,
    renameTarget,
    setRenameTarget,
    renameName,
    setRenameName,
    moveTarget,
    setMoveTarget,
    moveDestination,
    setMoveDestination,
    moveDocsByBase,
    setMoveDocsByBase,
    moveLoading,
    setMoveLoading,
    moving,
    setMoving,
    capability,
    ...browserState,
    ...featureDraft,
    loading,
    detailLoading,
    setDetailLoading,
    refreshing,
    setRefreshing,
    inBase,
    setInBase,
    baseView,
    setBaseView,
    graphActionsHost,
    setGraphActionsHost,
    baseQuery,
    setBaseQuery,
    baseDrawerOpen,
    setBaseDrawerOpen,
    editingBaseId,
    setEditingBaseId,
    ...previewState,
    previewableDocs,
    previewNavIndex,
    textEditorOpen,
    setTextEditorOpen,
    textEditorMode,
    setTextEditorMode,
    textEditorLoading,
    setTextEditorLoading,
    textEditorSaving,
    setTextEditorSaving,
    textEditorDocId,
    setTextEditorDocId,
    textEditorName,
    setTextEditorName,
    textEditorFormat,
    setTextEditorFormat,
    textEditorContent,
    setTextEditorContent,
    baseForm,
    iconName,
    iconUrl,
    pendingAvatarFile,
    setPendingAvatarFile,
    avatarBusy,
    setAvatarBusy,
    defaultOpenChecked,
    setDefaultOpenChecked,
    baseVisibility,
    setBaseVisibility,
    baseGroupIds,
    setBaseGroupIds,
    baseConfig,
    setBaseConfig,
    uploadState,
    setUploadState,
    uploadInFlightRef,
    uploadRef,
    dragDepthRef,
    dragActive,
    setDragActive,
    detailRequestGate,
    docTreeCollapsed,
    toggleDocTree,
    docTreeWidth,
    onDocTreeResizeStart,
  };
}

export type KnowledgeBasesState = ReturnType<typeof useKnowledgeBasesState>;
