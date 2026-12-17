import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  Alert,
  App,
  Button,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Radio,
  Segmented,
  Select,
  Spin,
  Switch,
  Tabs,
  Tooltip,
  Tree,
  Typography,
} from "@/ui";
import type { MenuProps, TreeDataNode } from "@/ui";
import type { InputRef } from "@/ui";
import { ResizableTable } from "@/components/ResizableTable";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  ExternalLink,
  FilePlus,
  FileUp,
  Folder,
  FolderInput,
  FolderPlus,
  Globe,
  LayoutGrid,
  List as ListIcon,
  ListTree,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  Pencil,
  PencilLine,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Signpost,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";

import SegmentPreview from "./SegmentPreview";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { userCan } from "../../utils/permissions";
import type { OctopUser } from "../../api/modules/auth";
import {
  DEFAULT_KNOWLEDGE_LIMITS,
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeAdvancedSettings,
  type KnowledgeCapability,
  type KnowledgeRerankOptions,
  type KnowledgeDocument,
  type KnowledgeDocumentChunks,
  type KnowledgeDocumentNavigationItem,
  type KnowledgeGraphOptions,
  type KnowledgeOnnxModel,
} from "../../api/modules/knowledgeBases";
import { getApiUrl } from "../../api/config";
import { UNAUTHORIZED_EVENT } from "../../api/request";
import {
  isUploadedAvatarUrl,
  KNOWLEDGE_AVATAR_PRESETS,
  ResourceAvatarPicker,
  avatarPickerStyles,
} from "../../components/AvatarPicker";
import {
  OctopCardChip,
  OctopCardGrid,
  OctopCardMoreBtn,
} from "../../components/OctopCard";
import { OctopEmptyMascot } from "../../components/EmptyState";
import TabLabel from "../../components/TabLabel";
import DocumentPreviewCore from "../../components/DocumentPreviewCore";
import DocumentPreviewLoading from "../../components/DocumentPreviewLoading";
import Markdown from "../../components/Markdown";
import StreamSetupGuide from "../../components/StreamSetupGuide/StreamSetupGuide";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../components/ResourceVisibilityFields";
import { TextAssistBar } from "../../components/TextAssistBar";
import type { ResourceVisibilityMode } from "../../api/modules/userGroups";
import { useCardTableView } from "../../hooks/useCardTableView";
import { useHorizontalResize } from "../../hooks/useHorizontalResize";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useListPanelCollapsed } from "../../hooks/useListPanelCollapsed";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import PageShell from "../../layouts/PageShell";
import AgentSelector from "../../components/AgentSelector";
import { useAgent } from "../../context/AgentContext";
import { ownedExperts } from "../../utils/sharedExpert";
import type { AtomItem } from "../../api/modules/memoryDashboard";
import MemoryAtlas from "../Agent/Memory/MemoryAtlas";
import { AtomDetailDrawer } from "../Agent/Memory/MemoryTree";
import { apiErrorMessage, isNotFoundApiError } from "../../utils/apiError";
import { saveBlobAsFile } from "../../utils/saveBlobAsFile";
import { createDetailRequestGate } from "../../utils/detailRequestGate";
import { getDocKind, type DocKind } from "../../utils/docKind";
import { isImeComposing } from "../../utils/ime";
import { formatSizeGb } from "../../utils/embeddingDownload";
import { formatServerDateTime } from "../../utils/formatMessageTime";
import { stripFrontmatter } from "../../utils/markdown";
import {
  extractMarkdownOutline,
  stripMdInlineMarks,
  type MdOutlineItem,
} from "./mdOutline";
import { setPendingAttachKnowledgeBaseId } from "../Chat/utils/pendingAttachKnowledgeBase";
import {
  GRID_COUNT_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  SPINNING_CLASS,
  TOOLBAR_BTN_PRIMARY_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "../Agent/Skills/skillStyles";
import { KnowledgeBaseAvatar } from "./knowledgeIcons";
import {
  buildKnowledgeFileTree,
  canMoveKnowledgeEntryTo,
  isDirectKnowledgeChild,
  joinKnowledgePath,
  KNOWLEDGE_DOC_TREE_ROOT,
  knowledgeBasename,
  knowledgeBreadcrumb,
  knowledgeDocumentPath,
  knowledgeFileNameParts,
  normalizeKnowledgePath,
  type KnowledgeFileTreeNode,
} from "./knowledgeFolder";
import { resolveKnowledgeDeepLink } from "./knowledgeDeepLink";
import { knowledgeCitationDirectory } from "../../utils/knowledgeCitationDisplay";
import {
  applyStatusRowsToItems,
  buildKnowledgeScopeKey,
  compareKnowledgeEntries,
  computeMutationInvalidation,
  createEmptyFolderPageState,
  extractTreeFoldersFromAllPage,
  invalidateFolderCache,
  isAbortError,
  isCursorInvalidApiError,
  isForbiddenApiError,
  KB_EXCERPT_BATCH_SIZE,
  KB_PAGE_SIZE,
  KB_STATUS_POLL_BATCH_SIZE,
  mergePageItems,
  pollBackoffDelayMs,
  removeDocumentFromItems,
  resolveBrowsingMode,
  selectPollBatch,
  shouldAcceptExcerptResponse,
  upsertDocumentInItems,
  type ExcerptCacheEntry,
  type FolderPageState,
  type KnowledgeBrowsingMode,
  type KnowledgeCapabilityStatus,
  type TreeFolderPageState,
} from "./knowledgeBrowserState";
import { KnowledgeDocumentsView } from "./KnowledgeDocumentsView";
import { KnowledgeMoveModal } from "./KnowledgeMoveModal";
import {
  isKnowledgeDocumentLimitReached,
  knowledgeDocumentCap,
} from "./knowledgeLimits";
import {
  canDownloadKnowledgeOriginal,
  canPreviewKnowledgeDocument,
  canRichPreviewKnowledgeDocument,
  isEditableKnowledgeDocument,
  isKnowledgeMarkdownDocument,
} from "../../utils/knowledgeDocPreview";
import TextDocumentEditorModal, {
  type TextDocumentFormat,
} from "./TextDocumentEditorModal";
import { KnowledgeAdvancedSettingsForm } from "./KnowledgeAdvancedSettingsForm";
import {
  defaultKnowledgeBaseConfig,
  KnowledgeBaseConfigFields,
  normalizeKnowledgeBaseConfig,
  validateKnowledgeBaseConfigClient,
} from "./KnowledgeBaseConfigFields";
import { KnowledgeBaseCard } from "./KnowledgeBaseCard";
import KnowledgeGraphModal from "./KnowledgeGraphModal";
import { KnowledgeSettingsDrawer } from "./KnowledgeSettingsDrawer";
import "./knowledgeBases.css";

const MD_FIND_FLASH_CLASSES = [
  "outline-solid",
  "outline-2",
  "outline-ring",
  "outline-offset-2",
  "rounded-[2px]",
  "transition-[outline-color]",
  "duration-200",
] as const;

const DOC_TREE_NODE_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-1.5";
const DOC_TREE_FOLDER_ICON_CLASS = "shrink-0 text-[#d97706]";
const DOC_TREE_NAME_CLASS = "overflow-hidden text-ellipsis whitespace-nowrap";
const EMPTY_LAYOUT_CLASS = "flex h-full min-h-0 flex-col overflow-auto";
const CENTERED_CLASS = "flex min-h-[180px] items-center justify-center";
const PATH_BREADCRUMB_LABEL_CLASS =
  "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";
const TABLE_FILENAME_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-2";
const TABLE_ACTIONS_CLASS = "inline-flex items-center gap-1.5";
const PREVIEW_MODAL_EXPAND_BTN_CLASS =
  "inline-flex size-[26px] flex-none cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted-foreground transition-[background-color,color] duration-150 ease-in-out hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1";
const MD_PREVIEW_META_CLASS = "text-xs text-muted-foreground tabular-nums";
const MD_OUTLINE_ITEM_CLASS =
  "block w-full cursor-pointer overflow-hidden rounded-sm border-0 bg-transparent py-1 pr-1.5 pl-2.5 text-left text-xs leading-[1.5] text-ellipsis whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2";
const MD_OUTLINE_ITEM_ACTIVE_CLASS = "bg-muted font-semibold text-foreground";
const MD_PREVIEW_EMPTY_CLASS = "block pt-2 text-[13px] text-muted-foreground";
const DRAWER_FOOTER_CLASS = "flex justify-end gap-2";
const FORM_OPTIONS_CLASS =
  "mt-1 flex flex-col gap-0 overflow-hidden rounded-md border border-border";
const FORM_OPTION_ROW_CLASS =
  "flex items-start justify-between gap-3 bg-background px-3.5 py-3 [&+&]:border-t [&+&]:border-border";
const FORM_OPTION_COPY_CLASS = "flex min-w-0 flex-1 flex-col gap-1";
const SWITCH_LABEL_CLASS = "inline-flex items-center gap-1.5";
const FORM_OPTION_HINT_CLASS = "text-xs leading-[1.5] text-muted-foreground";
const SETTINGS_FIELD_LABEL_CLASS = "text-[13px] text-muted-foreground";
const FEATURE_BACKEND_CLASS = "mb-3 flex flex-wrap gap-x-4 gap-y-2";
const FEATURE_FIELDS_CLASS = "flex flex-col gap-3";
const ONNX_MODEL_LIST_CLASS = "flex flex-col gap-2";
const ONNX_MODEL_ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md border border-border bg-background px-3 py-2.5 text-left text-inherit transition-[border-color,background-color,box-shadow] duration-150 ease-in-out hover:border-[color-mix(in_srgb,var(--primary)_40%,var(--border))]";
const ONNX_MODEL_ITEM_ACTIVE_CLASS =
  "border-primary bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_25%,transparent)]";
const ONNX_MODEL_INFO_CLASS = "flex min-w-0 flex-1 flex-col gap-1";
const ONNX_MODEL_NAME_CLASS =
  "overflow-hidden text-[13px] font-semibold text-ellipsis whitespace-nowrap text-foreground";
const ONNX_MODEL_META_CLASS = "text-xs leading-[1.4] text-muted-foreground";
const SETTINGS_HINT_CLASS =
  "mt-1 block text-xs leading-[1.5] text-muted-foreground";
const OCR_SETTINGS_CLASS =
  "mt-4 flex flex-col gap-3 border-t border-border pt-4";

type BaseFormValues = {
  name: string;
  description?: string;
  icon_name?: string;
  icon_url?: string;
  max_documents?: number;
};

type DocsViewMode = "card" | "table";
type BaseView = "docs" | "graph";
const DOCS_VIEW_STORAGE_KEY = "octop:knowledge-bases-docs-view";
const CATALOG_VIEW_STORAGE_KEY = "octop:knowledge-bases-view";

const BASE_DOCUMENT_TYPES =
  ".md,.markdown,.txt,.rst,.html,.htm,.json,.jsonl,.yaml,.yml,.csv,.tsv,.pdf,.doc,.wps,.docx,.pptx,.xls,.xlsx,.xlsm";
const OCR_DOCUMENT_TYPES = ".png,.jpg,.jpeg,.webp";

function loadStoredView(key: string): DocsViewMode {
  const stored = localStorage.getItem(key);
  return stored === "table" ? "table" : "card";
}

function fileExtensionLabel(filename: string): string {
  const ext = filename.includes(".")
    ? filename.slice(filename.lastIndexOf(".") + 1)
    : "";
  return ext.trim().toUpperCase().slice(0, 5);
}

/** Match ``<input accept>`` extension tokens (e.g. ``.pdf,.docx``). */
function fileMatchesAccept(file: File, acceptCsv: string): boolean {
  const tokens = acceptCsv
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const name = file.name.toLowerCase();
  return tokens.some((token) =>
    token.startsWith(".") ? name.endsWith(token) : false,
  );
}

function canManageKnowledgeBase(
  base: Pick<KnowledgeBase, "owner_user_id">,
  user: OctopUser | null,
): boolean {
  return Boolean(
    user && (user.role === "admin" || base.owner_user_id === user.id),
  );
}

function isKnowledgeOwner(
  base: Pick<KnowledgeBase, "owner_user_id">,
  user: OctopUser | null,
): boolean {
  return Boolean(user && base.owner_user_id === user.id);
}

function formatKnowledgeOwner(
  base: Pick<
    KnowledgeBase,
    "owner_display_name" | "owner_username" | "owner_user_id"
  >,
): string {
  const displayName = base.owner_display_name?.trim() || "";
  const username = base.owner_username?.trim() || "";
  return displayName || username || String(base.owner_user_id);
}

type DocTreeNode = TreeDataNode & {
  path: string;
  isDir: boolean;
  isLoadMore?: boolean;
};

function treeLoadMoreKey(folder: string): string {
  return `__kb_tree_load_more__:${folder}`;
}

function ReadinessRow({
  label,
  ok,
  okText,
  failText,
}: {
  label: string;
  ok: boolean;
  okText: string;
  failText: string;
}) {
  return (
    <div className="flex items-center gap-1.5 text-xs leading-[1.6]">
      <span className="min-w-[72px] flex-none text-muted-foreground">
        {label}
      </span>
      {ok ? (
        <Check size={13} color="var(--success)" />
      ) : (
        <X size={13} color="var(--warning)" />
      )}
      <Typography.Text type={ok ? "success" : "warning"}>
        {ok ? okText : failText}
      </Typography.Text>
    </div>
  );
}

function MissingProviderNotice({
  stale,
  storedId,
  draftId,
  model,
  hintKey,
}: {
  stale?: string;
  storedId?: string;
  draftId?: string;
  model: string;
  hintKey:
    | "providerMissingEmbedding"
    | "providerMissingOcr"
    | "providerMissingRerank"
    | "providerMissingGraph";
}) {
  const { t } = useTranslation();
  if (stale !== "provider_not_found" || !storedId || draftId !== storedId) {
    return null;
  }
  return (
    <Alert
      type="error"
      showIcon
      style={{ marginBottom: 12 }}
      message={t(`knowledgeBases.${hintKey}`, { model: model || "—" })}
    />
  );
}

function withMissingProviderOption(
  options: { value: string; label: string }[],
  stale: string | undefined,
  storedId: string | undefined,
  draftId: string | undefined,
  missingLabel: string,
) {
  if (stale !== "provider_not_found" || !storedId || draftId !== storedId) {
    return options;
  }
  if (options.some((option) => option.value === storedId)) return options;
  return [{ value: storedId, label: missingLabel }, ...options];
}

function KnowledgeMemoryTab() {
  const { t } = useTranslation();
  const { activeAgentId, agents } = useAgent();
  const ownedAgents = useMemo(() => ownedExperts(agents), [agents]);
  const activeAgent = ownedAgents.find((a) => a.agent_id === activeAgentId);
  const agentId = activeAgent?.agent_id ?? null;
  const [selectedAtom, setSelectedAtom] = useState<AtomItem | null>(null);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        height: "100%",
        minHeight: 0,
      }}
    >
      <div>
        <AgentSelector showTeams={false} />
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {agentId ? (
          <MemoryAtlas
            agentId={agentId}
            version={0}
            onOpen={setSelectedAtom}
            query=""
            type=""
          />
        ) : (
          <Empty description={t("memory.noAgentSelected")} />
        )}
      </div>
      {agentId && selectedAtom && (
        <AtomDetailDrawer
          open
          atom={selectedAtom}
          agentId={agentId}
          onClose={() => setSelectedAtom(null)}
          readOnly
        />
      )}
    </div>
  );
}

export default function KnowledgeBasesPage() {
  const [pageTab, setPageTab] = useState<"mine" | "memory">("mine");
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const tRef = useRef(t);
  tRef.current = t;
  const messageRef = useRef(message);
  messageRef.current = message;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkConsumedRef = useRef<string | null>(null);
  const isMobile = useIsMobile();
  const timeZone = useServerTimezone();
  const user = useCurrentUser();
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
  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [selected, setSelected] = useState<KnowledgeBase | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selected?.id ?? null;
  /** Paginated direct-child cache per folder path ("" is root) for v2 mode. */
  const [folderPages, setFolderPages] = useState<
    Record<string, FolderPageState>
  >({});
  const folderPagesRef = useRef<Record<string, FolderPageState>>({});
  folderPagesRef.current = folderPages;
  /** Lazy folder-only cache for sidebar tree nodes expanded before visiting content. */
  const [treeFolderPages, setTreeFolderPages] = useState<
    Record<string, TreeFolderPageState>
  >({});
  const treeFolderPagesRef = useRef<Record<string, TreeFolderPageState>>({});
  treeFolderPagesRef.current = treeFolderPages;
  /** Full-base document cache used strictly when server capability confirms legacy mode. */
  const [legacyDocuments, setLegacyDocuments] = useState<KnowledgeDocument[]>(
    [],
  );
  const legacyDocumentsRef = useRef<KnowledgeDocument[]>([]);
  legacyDocumentsRef.current = legacyDocuments;
  const legacyLoadedRef = useRef(false);
  /** Visible-card excerpt cache (v2 only). */
  const [excerptsById, setExcerptsById] = useState<Record<string, string>>({});
  const [excerptLoadingIds, setExcerptLoadingIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [excerptSyncTick, setExcerptSyncTick] = useState(0);
  const [pollSyncTick, setPollSyncTick] = useState(0);
  const [currentFolder, setCurrentFolder] = useState("");
  const currentFolderRef = useRef("");
  currentFolderRef.current = currentFolder;
  const [docTreeExpanded, setDocTreeExpanded] = useState<string[]>([
    KNOWLEDGE_DOC_TREE_ROOT,
  ]);
  const docTreeScrollRef = useRef<HTMLDivElement | null>(null);
  const [docTreeHeight, setDocTreeHeight] = useState(480);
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
  const [moving, setMoving] = useState(false);
  const [capability, setCapability] = useState<KnowledgeCapability | null>(
    null,
  );
  const [capabilityStatus, setCapabilityStatus] =
    useState<KnowledgeCapabilityStatus>("idle");
  const capabilityRef = useRef<KnowledgeCapability | null>(null);
  capabilityRef.current = capability;
  const capabilityStatusRef = useRef<KnowledgeCapabilityStatus>("idle");
  capabilityStatusRef.current = capabilityStatus;
  const browsingMode: KnowledgeBrowsingMode = resolveBrowsingMode(
    capability,
    capabilityStatus,
  );
  const browsingModeRef = useRef<KnowledgeBrowsingMode>(browsingMode);
  browsingModeRef.current = browsingMode;
  const scopeKey = useMemo(() => {
    let apiInstance = window.location.origin || "same-origin";
    try {
      apiInstance = `${window.location.origin}${getApiUrl("")}`;
    } catch {
      /* Vite BASE_URL define is absent in unit tests; fall back to origin. */
    }
    return buildKnowledgeScopeKey(user?.id, apiInstance);
  }, [user?.id]);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const [previewNavItems, setPreviewNavItems] = useState<
    KnowledgeDocumentNavigationItem[]
  >([]);
  const previewNavLoadedBaseRef = useRef<string | null>(null);
  const previewNavAbortRef = useRef<AbortController | null>(null);
  const previewSwitchSeqRef = useRef(0);
  const previewBaseIdRef = useRef<string | null>(null);
  const [catalog, setCatalog] = useState<KnowledgeOnnxModel[]>([]);
  const [onnxDownloading, setOnnxDownloading] = useState(false);
  const [downloadProgressOpen, setDownloadProgressOpen] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadProgressLabel, setDownloadProgressLabel] = useState("");
  const [downloadProgressModel, setDownloadProgressModel] = useState("");
  const onnxDownloadTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [remoteProviders, setRemoteProviders] = useState<
    {
      provider_id: string;
      provider_name: string;
      provider_display_name?: string | null;
      models: { id: string; name: string }[];
    }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [inBase, setInBase] = useState(false);
  const [baseView, setBaseView] = useState<BaseView>("docs");
  const [graphActionsHost, setGraphActionsHost] =
    useState<HTMLDivElement | null>(null);
  const [baseQuery, setBaseQuery] = useState("");
  const [baseDrawerOpen, setBaseDrawerOpen] = useState(false);
  const [editingBaseId, setEditingBaseId] = useState<string | null>(null);
  const [featureModalOpen, setFeatureModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("general");
  const [advancedSettingsSaving, setAdvancedSettingsSaving] = useState(false);
  const advancedSettingsFormId = useId();
  const [onnxProbe, setOnnxProbe] = useState<{
    ok: boolean;
    latency_ms?: number | null;
    dim?: number | null;
    error?: string | null;
  } | null>(null);
  const [onnxProbing, setOnnxProbing] = useState(false);
  const [featureEnabledDraft, setFeatureEnabledDraft] = useState(false);
  const [featureSaving, setFeatureSaving] = useState(false);
  const [featureModel, setFeatureModel] = useState<string>();
  const [featureBackend, setFeatureBackend] = useState<"onnx" | "remote">(
    "onnx",
  );
  const [featureProviderId, setFeatureProviderId] = useState<string>();
  const [featureOptionsLoading, setFeatureOptionsLoading] = useState(false);
  const [ocrEnabledDraft, setOcrEnabledDraft] = useState(false);
  const [ocrBackend, setOcrBackend] = useState<"onnx" | "remote">("onnx");
  const [ocrModel, setOcrModel] = useState<string>();
  const [ocrProviderId, setOcrProviderId] = useState<string>();
  const [graphEnabledDraft, setGraphEnabledDraft] = useState(false);
  const [graphProviderId, setGraphProviderId] = useState<string>();
  const [graphModel, setGraphModel] = useState<string>();
  const [graphProviders, setGraphProviders] = useState<
    KnowledgeGraphOptions["remote"]
  >([]);
  const [ocrRemoteProviders, setOcrRemoteProviders] = useState<
    {
      provider_id: string;
      provider_name: string;
      provider_display_name?: string | null;
      models: { id: string; name: string }[];
    }[]
  >([]);
  const [rerankEnabledDraft, setRerankEnabledDraft] = useState(false);
  const [rerankProviderId, setRerankProviderId] = useState<string>();
  const [rerankModel, setRerankModel] = useState<string>();
  const [rerankProviders, setRerankProviders] = useState<
    KnowledgeRerankOptions["providers"]
  >([]);
  const [onnxExpanded, setOnnxExpanded] = useState(false);
  const [onnxExpanding, setOnnxExpanding] = useState(false);
  const onnxExpandedRef = useRef(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFilename, setPreviewFilename] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [previewKind, setPreviewKind] = useState<DocKind | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [previewHasOriginal, setPreviewHasOriginal] = useState(false);
  const [previewAsMarkdown, setPreviewAsMarkdown] = useState(false);
  const [previewMode, setPreviewMode] = useState<"file" | "chunks">("file");
  const [previewFileAvailable, setPreviewFileAvailable] = useState(true);
  const [chunkData, setChunkData] = useState<KnowledgeDocumentChunks | null>(
    null,
  );
  const [chunkLoading, setChunkLoading] = useState(false);
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [previewMaximized, setPreviewMaximized] = useState(false);
  const [mdOutlineOpen, setMdOutlineOpen] = useState(true);
  const [mdActiveOutlineIndex, setMdActiveOutlineIndex] = useState(0);
  const [mdFindOpen, setMdFindOpen] = useState(false);
  const [mdFindQuery, setMdFindQuery] = useState("");
  const [mdFindIndex, setMdFindIndex] = useState(0);
  const [mdFindHitCount, setMdFindHitCount] = useState(0);
  const mdBodyRef = useRef<HTMLDivElement | null>(null);
  const mdFindInputRef = useRef<InputRef | null>(null);
  const mdFindHitsRef = useRef<{ node: Text; start: number }[]>([]);
  const previewTextAbortRef = useRef<AbortController | null>(null);
  const chunkRequestRef = useRef(0);
  const isRichPreview = Boolean(previewKind || previewAsMarkdown);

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

  const previewableDocs = useMemo(() => {
    if (browsingMode === "v2") {
      return previewNavItems.filter((item) =>
        canPreviewKnowledgeDocument(item),
      );
    }
    return legacyDocuments.filter(
      (document) => !document.is_dir && canPreviewKnowledgeDocument(document),
    );
  }, [browsingMode, legacyDocuments, previewNavItems]);
  const previewNavIndex = useMemo(
    () =>
      previewDocId
        ? previewableDocs.findIndex((document) => document.id === previewDocId)
        : -1,
    [previewDocId, previewableDocs],
  );

  const mdOutlineItems = useMemo(
    () =>
      previewAsMarkdown && previewText.trim()
        ? extractMarkdownOutline(stripFrontmatter(previewText))
        : [],
    [previewAsMarkdown, previewText],
  );

  type MdFindHit = { node: Text; start: number };

  const collectMdFindHits = useCallback((host: HTMLElement, q: string) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [] as MdFindHit[];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    const hits: MdFindHit[] = [];
    let node = walker.nextNode();
    while (node) {
      const text = node.textContent ?? "";
      const lower = text.toLowerCase();
      let from = 0;
      while (from < lower.length) {
        const at = lower.indexOf(needle, from);
        if (at < 0) break;
        hits.push({ node: node as Text, start: at });
        from = at + Math.max(1, needle.length);
      }
      node = walker.nextNode();
    }
    return hits;
  }, []);

  // Count + jump both use the rendered DOM so the counter stays honest.
  useEffect(() => {
    if (!mdFindOpen || !previewAsMarkdown || previewLoading) {
      mdFindHitsRef.current = [];
      setMdFindHitCount(0);
      return;
    }
    const q = mdFindQuery.trim();
    if (!q) {
      mdFindHitsRef.current = [];
      setMdFindHitCount(0);
      setMdFindIndex(0);
      return;
    }
    let cancelled = false;
    const sync = () => {
      if (cancelled) return;
      const host = mdBodyRef.current;
      if (!host) {
        mdFindHitsRef.current = [];
        setMdFindHitCount(0);
        return;
      }
      const hits = collectMdFindHits(host, q);
      mdFindHitsRef.current = hits;
      setMdFindHitCount(hits.length);
      setMdFindIndex((prev) =>
        hits.length === 0 ? 0 : Math.min(prev, hits.length - 1),
      );
    };
    const raf = window.requestAnimationFrame(sync);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [
    mdFindOpen,
    mdFindQuery,
    previewAsMarkdown,
    previewText,
    previewLoading,
    collectMdFindHits,
  ]);

  const scrollToMdHeading = useCallback((item: MdOutlineItem) => {
    const host = mdBodyRef.current;
    if (!host) return;
    const headings = Array.from(host.querySelectorAll("h1,h2,h3,h4,h5,h6")).map(
      (heading) => ({
        el: heading,
        text: stripMdInlineMarks(heading.textContent ?? ""),
      }),
    );
    const byOccurrence = headings.filter((h) => h.text === item.title);
    const target =
      byOccurrence[item.occurrence] ??
      byOccurrence[0] ??
      // Titles containing escaped code spans can differ from the rendered
      // heading text — fall back to a prefix match.
      headings.find((h) => h.text.startsWith(item.title.slice(0, 8)));
    target?.el.scrollIntoView({ behavior: "auto", block: "start" });
  }, []);

  // Markdown outline scroll-spy: highlight the last heading above the fold.
  useEffect(() => {
    if (!previewAsMarkdown || mdOutlineItems.length === 0) {
      setMdActiveOutlineIndex(0);
      return;
    }
    const host = mdBodyRef.current;
    if (!host) return;
    const update = () => {
      const headings = Array.from(
        host.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"),
      );
      if (headings.length === 0) return;
      const top = host.scrollTop + 12;
      let active = 0;
      for (let i = 0; i < headings.length; i += 1) {
        if (headings[i].offsetTop <= top) active = i;
        else break;
      }
      setMdActiveOutlineIndex(Math.min(active, mdOutlineItems.length - 1));
    };
    update();
    host.addEventListener("scroll", update, { passive: true });
    return () => host.removeEventListener("scroll", update);
  }, [previewAsMarkdown, previewText, mdOutlineItems.length]);

  const jumpMdFind = useCallback(
    (direction: 1 | -1) => {
      const host = mdBodyRef.current;
      const q = mdFindQuery.trim();
      if (!host || !q) return;
      const hits = collectMdFindHits(host, q);
      mdFindHitsRef.current = hits;
      setMdFindHitCount(hits.length);
      if (hits.length === 0) {
        setMdFindIndex(0);
        return;
      }
      const next =
        (((mdFindIndex + direction) % hits.length) + hits.length) % hits.length;
      setMdFindIndex(next);
      const hit = hits[next];
      const el = hit.node.parentElement;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      try {
        const range = document.createRange();
        const end = Math.min(
          hit.start + q.length,
          hit.node.textContent?.length ?? hit.start,
        );
        range.setStart(hit.node, hit.start);
        range.setEnd(hit.node, end);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      } catch {
        /* ignore selection failures in odd text nodes */
      }
      el.classList.add(...MD_FIND_FLASH_CLASSES);
      window.setTimeout(
        () => el.classList.remove(...MD_FIND_FLASH_CLASSES),
        900,
      );
    },
    [mdFindIndex, mdFindQuery, collectMdFindHits],
  );

  const closePreview = useCallback(() => {
    previewTextAbortRef.current?.abort();
    previewTextAbortRef.current = null;
    setPreviewOpen(false);
    setPreviewKind(null);
    setPreviewDocId(null);
    setPreviewHasOriginal(false);
    setPreviewAsMarkdown(false);
    setPreviewMode("file");
    setPreviewFileAvailable(true);
    chunkRequestRef.current += 1;
    setChunkData(null);
    setChunkLoading(false);
    setChunkError(null);
    setPreviewMaximized(false);
    setMdOutlineOpen(true);
    setMdFindOpen(false);
    setMdFindQuery("");
    setMdFindIndex(0);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, []);

  const requestClosePreview = useCallback(() => {
    // Esc / mask: exit CSS maximized first, then close (native FS Esc is
    // handled by the browser before the dialog sees it).
    if (previewMaximized && !document.fullscreenElement) {
      setPreviewMaximized(false);
      return;
    }
    closePreview();
  }, [closePreview, previewMaximized]);

  /**
   * Native fullscreen on the document content area (viewer toolbar + PDF /
   * bookmarks) — no dialog chrome around it; the browser's own "press Esc to
   * exit" hint covers leaving. Falls back to the CSS maximized dialog when
   * the Fullscreen API is unavailable or rejected (e.g. embedded contexts).
   */
  const togglePreviewFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (previewMaximized) {
      // CSS-fallback maximized — restore the regular dialog.
      setPreviewMaximized(false);
      return;
    }
    const fsEl = (document.querySelector<HTMLElement>(
      "[data-preview-fullscreen-root]",
    ) ?? document.querySelector<HTMLElement>(".octop-modal-content")) as
      | (HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        })
      | null;
    const request =
      fsEl?.requestFullscreen?.bind(fsEl) ?? fsEl?.webkitRequestFullscreen;
    if (!fsEl || !request) {
      setPreviewMaximized(true);
      return;
    }
    void Promise.resolve(request.call(fsEl)).then(
      () => {
        // fullscreenchange flips previewMaximized on success.
      },
      () => setPreviewMaximized(true),
    );
  }, [previewMaximized]);

  // Keep the button state in sync when the browser exits fullscreen (Esc).
  useEffect(() => {
    if (!previewOpen) return;
    const sync = () => setPreviewMaximized(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [previewOpen]);

  // Cmd/Ctrl+F opens the markdown find bar while the preview is open.
  useEffect(() => {
    if (!previewOpen || !previewAsMarkdown) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "f"
      ) {
        return;
      }
      event.preventDefault();
      setMdFindOpen(true);
      window.setTimeout(() => mdFindInputRef.current?.focus(), 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen, previewAsMarkdown]);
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
  const deepLinkResolvingRef = useRef(false);
  const baseGenerationRef = useRef(0);
  const scopeGenerationRef = useRef(0);
  const capabilityPromiseRef = useRef<Promise<KnowledgeBrowsingMode> | null>(
    null,
  );
  const baseDetailAbortRef = useRef<AbortController | null>(null);
  const activeFolderContentAbortRef = useRef<{
    folder: string;
    controller: AbortController;
  } | null>(null);
  const allBaseControllersRef = useRef(new Set<AbortController>());
  const inflightFolderRequestsRef = useRef(
    new Map<string, Promise<KnowledgeDocument[]>>(),
  );
  const visibleRangeRef = useRef<{ startIndex: number; endIndex: number }>({
    startIndex: 0,
    endIndex: 0,
  });
  const excerptCacheRef = useRef(new Map<string, ExcerptCacheEntry>());
  const excerptInflightRef = useRef(new Map<string, string>());
  const docEpochRef = useRef(new Map<string, number>());
  const trackedPendingIdsRef = useRef(new Set<string>());
  const calibratedAfterReindexIdsRef = useRef(new Set<string>());
  const pollTimerRef = useRef<number | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollInFlightRef = useRef(false);
  const pollRotationCursorRef = useRef(0);
  const pollFailureCountRef = useRef(0);
  const inBaseRef = useRef(inBase);
  inBaseRef.current = inBase;
  const baseViewRef = useRef<BaseView>(baseView);
  baseViewRef.current = baseView;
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

  useEffect(() => {
    if (isMobile || docTreeCollapsed || !inBase || baseView !== "docs") return;
    const el = docTreeScrollRef.current;
    if (!el) return;
    const update = () => {
      const next = Math.max(200, Math.floor(el.clientHeight) - 16);
      setDocTreeHeight((prev) => (prev === next ? prev : next));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [baseView, docTreeCollapsed, inBase, isMobile]);

  const canManageSelected = Boolean(
    selected && canManageKnowledgeBase(selected, user),
  );
  const canWriteSelected = canManageSelected;
  const usable = Boolean(capability?.usable);
  const supportedDocumentTypes = capability?.ocr?.usable
    ? `${BASE_DOCUMENT_TYPES},${OCR_DOCUMENT_TYPES}`
    : BASE_DOCUMENT_TYPES;
  const limits = capability?.limits ?? DEFAULT_KNOWLEDGE_LIMITS;
  const ownedBaseCount = user
    ? bases.filter((base) => base.owner_user_id === user.id).length
    : 0;
  const atBaseLimit = ownedBaseCount >= limits.max_bases_per_owner;
  const fileCount =
    selected?.doc_count ??
    (browsingMode === "legacy"
      ? legacyDocuments.filter((document) => !document.is_dir).length
      : 0);
  const documentCap = knowledgeDocumentCap(
    selected?.max_documents,
    limits.max_docs_per_kb,
  );
  const isAtDocumentLimit = isKnowledgeDocumentLimitReached(
    fileCount,
    documentCap,
  );
  const currentFolderPage = folderPages[currentFolder];
  const folderEntries = useMemo(() => {
    if (browsingMode === "legacy") {
      return legacyDocuments
        .filter((document) =>
          isDirectKnowledgeChild(
            document.path || document.filename,
            currentFolder,
          ),
        )
        .sort(compareKnowledgeEntries);
    }
    return currentFolderPage?.items ?? [];
  }, [browsingMode, currentFolder, currentFolderPage?.items, legacyDocuments]);
  const folderEntriesRef = useRef<KnowledgeDocument[]>(folderEntries);
  folderEntriesRef.current = folderEntries;
  const currentFolderLoading =
    browsingMode === "legacy"
      ? detailLoading && !legacyLoadedRef.current
      : Boolean(currentFolderPage?.loading && !currentFolderPage.loaded);
  const currentFolderHasMore =
    browsingMode === "v2" && Boolean(currentFolderPage?.hasMore);
  const currentFolderLoadingMore =
    browsingMode === "v2" && Boolean(currentFolderPage?.loadingMore);
  const folderCrumbs = knowledgeBreadcrumb(
    currentFolder,
    selected?.name || t("knowledgeBases.documents"),
  );
  const graphAvailable = Boolean(capability?.graph?.enabled);
  const baseNeedle = baseQuery.trim().toLowerCase();
  const visibleBases = useMemo(() => {
    if (!baseNeedle) return bases;
    return bases.filter((base) =>
      [base.name, base.description, base.id, formatKnowledgeOwner(base)].some(
        (part) => (part ?? "").toLowerCase().includes(baseNeedle),
      ),
    );
  }, [baseNeedle, bases]);

  /** Bases the user can write to, in list order: the places an entry can move to. */
  const moveBases = useMemo(
    () => bases.filter((base) => canManageKnowledgeBase(base, user)),
    [bases, user],
  );

  const currentBaseCachedFolders = useMemo(() => {
    const map: Record<
      string,
      {
        folders: KnowledgeDocument[];
        hasMore: boolean;
        nextAfterId: string | null;
      }
    > = {};
    for (const [folder, page] of Object.entries(folderPages)) {
      const extracted = extractTreeFoldersFromAllPage(page);
      if (extracted) map[folder] = extracted;
    }
    for (const [folder, slice] of Object.entries(treeFolderPages)) {
      if (slice.loaded) {
        map[folder] = {
          folders: slice.folders,
          hasMore: slice.hasMore,
          nextAfterId: slice.nextAfterId,
        };
      }
    }
    return map;
  }, [folderPages, treeFolderPages]);

  const getDocEpoch = useCallback(
    (docId: string) => docEpochRef.current.get(docId) ?? 0,
    [],
  );

  const invalidateExcerpts = useCallback((docIds: Iterable<string> | "all") => {
    if (docIds === "all") {
      for (const id of new Set([
        ...excerptCacheRef.current.keys(),
        ...docEpochRef.current.keys(),
        ...folderEntriesRef.current.map((d) => d.id),
      ])) {
        docEpochRef.current.set(id, (docEpochRef.current.get(id) ?? 0) + 1);
      }
      excerptCacheRef.current.clear();
      excerptInflightRef.current.clear();
      setExcerptsById({});
      setExcerptLoadingIds(new Set());
      setExcerptSyncTick((tick) => tick + 1);
      return;
    }
    const ids = [...docIds];
    if (ids.length === 0) return;
    for (const id of ids) {
      docEpochRef.current.set(id, (docEpochRef.current.get(id) ?? 0) + 1);
      excerptCacheRef.current.delete(id);
      excerptInflightRef.current.delete(id);
    }
    setExcerptsById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;

    });
    setExcerptLoadingIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ids) {
        if (next.delete(id)) changed = true;
      }
      return changed ? next : prev;
    });
    setExcerptSyncTick((tick) => tick + 1);
  }, []);

  const stopStatusPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    pollInFlightRef.current = false;
  }, []);

  const invalidatePreviewNavigation = useCallback(() => {
    previewNavAbortRef.current?.abort();
    previewNavAbortRef.current = null;
    previewNavLoadedBaseRef.current = null;
    setPreviewNavItems([]);
  }, []);

  const clearBaseCaches = useCallback(() => {
    baseGenerationRef.current += 1;
    detailRequestGate.current.begin();
    stopStatusPolling();
    baseDetailAbortRef.current?.abort();
    baseDetailAbortRef.current = null;
    activeFolderContentAbortRef.current?.controller.abort();
    activeFolderContentAbortRef.current = null;
    for (const controller of allBaseControllersRef.current) {
      controller.abort();
    }
    allBaseControllersRef.current.clear();
    inflightFolderRequestsRef.current.clear();
    invalidatePreviewNavigation();
    excerptCacheRef.current.clear();
    excerptInflightRef.current.clear();
    docEpochRef.current.clear();
    trackedPendingIdsRef.current.clear();
    calibratedAfterReindexIdsRef.current.clear();
    pollRotationCursorRef.current = 0;
    pollFailureCountRef.current = 0;
    visibleRangeRef.current = { startIndex: 0, endIndex: 0 };
    legacyLoadedRef.current = false;
    setFolderPages({});
    setTreeFolderPages({});
    setLegacyDocuments([]);
    setExcerptsById({});
    setExcerptLoadingIds(new Set());
    setDetailLoading(false);
  }, [invalidatePreviewNavigation, stopStatusPolling]);

  const handleBaseForbidden = useCallback(
    (kbId: string) => {
      if (selectedIdRef.current === kbId) {
        clearBaseCaches();
      }
    },
    [clearBaseCaches],
  );

  const loadBases = useCallback(async () => {
    try {
      const rows = await knowledgeBasesApi.list();
      setBases(rows);
      setSelected((current) => {
        if (!current) return null;
        const fresh = rows.find((row) => row.id === current.id);
        return fresh ?? null;
      });
    } catch (error) {
      messageRef.current.error(
        apiErrorMessage(
          error,
          tRef.current("knowledgeBases.loadFailed"),
          tRef.current,
        ),
      );
    }
  }, []);

  const loadCapability =
    useCallback(async (): Promise<KnowledgeBrowsingMode> => {
      const targetScope = scopeKeyRef.current;
      const scopeGen = scopeGenerationRef.current;
      setCapabilityStatus("loading");
      capabilityStatusRef.current = "loading";
      const task = (async (): Promise<KnowledgeBrowsingMode> => {
        try {
          const nextCapability = await knowledgeBasesApi.getCapability();
          if (
            scopeKeyRef.current !== targetScope ||
            scopeGenerationRef.current !== scopeGen
          ) {
            return browsingModeRef.current;
          }
          setCapability(nextCapability);
          capabilityRef.current = nextCapability;
          setCapabilityStatus("ready");
          capabilityStatusRef.current = "ready";
          setFeatureModel(nextCapability.selected_model || undefined);
          setFeatureBackend(nextCapability.backend);
          setFeatureProviderId(nextCapability.provider_id || undefined);
          setFeatureEnabledDraft(Boolean(nextCapability.feature_enabled));
          setOcrEnabledDraft(Boolean(nextCapability.ocr?.enabled));
          setOcrBackend(nextCapability.ocr?.backend ?? "onnx");
          setOcrModel(nextCapability.ocr?.model || "rapidocr");
          setOcrProviderId(nextCapability.ocr?.provider_id || undefined);
          setRerankEnabledDraft(Boolean(nextCapability.rerank?.enabled));
          setRerankProviderId(nextCapability.rerank?.provider_id || undefined);
          setRerankModel(nextCapability.rerank?.model || undefined);
          const mode = resolveBrowsingMode(nextCapability, "ready");
          browsingModeRef.current = mode;
          return mode;
        } catch (error) {
          if (
            scopeKeyRef.current !== targetScope ||
            scopeGenerationRef.current !== scopeGen
          ) {
            return browsingModeRef.current;
          }
          setCapability(null);
          capabilityRef.current = null;
          setCapabilityStatus("error");
          capabilityStatusRef.current = "error";
          browsingModeRef.current = "failed";
          if (isForbiddenApiError(error)) {
            clearBaseCaches();
          }
          messageRef.current.error(
            apiErrorMessage(
              error,
              tRef.current("knowledgeBases.loadFailed"),
              tRef.current,
            ),
          );
          return "failed";
        }
      })();
      capabilityPromiseRef.current = task;
      return task;
    }, [clearBaseCaches]);

  const ensureBrowsingMode =
    useCallback(async (): Promise<KnowledgeBrowsingMode> => {
      if (
        capabilityStatusRef.current === "ready" ||
        capabilityStatusRef.current === "error"
      ) {
        return browsingModeRef.current;
      }
      if (capabilityPromiseRef.current) {
        return capabilityPromiseRef.current;
      }
      return loadCapability();
    }, [loadCapability]);

  // Clear capability and caches whenever the authenticated user or API instance changes,
  // or when the session becomes unauthorized (logout / 401).
  const prevScopeKeyRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    scopeGenerationRef.current += 1;
    capabilityPromiseRef.current = null;
    clearBaseCaches();
    setSelected(null);
    setInBase(false);
    setBaseView("docs");
    setCurrentFolder("");
    setCapability(null);
    capabilityRef.current = null;
    setCapabilityStatus("idle");
    capabilityStatusRef.current = "idle";
    browsingModeRef.current = "unknown";
    if (user) {
      setLoading(true);
      void Promise.all([loadBases(), loadCapability()]).finally(() =>
        setLoading(false),
      );
    } else {
      setBases([]);
    }
  }, [clearBaseCaches, loadBases, loadCapability, scopeKey, user]);

  useEffect(() => {
    const onUnauthorized = () => {
      scopeGenerationRef.current += 1;
      capabilityPromiseRef.current = null;
      clearBaseCaches();
      setCapability(null);
      capabilityRef.current = null;
      setCapabilityStatus("error");
      capabilityStatusRef.current = "error";
      browsingModeRef.current = "failed";
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [clearBaseCaches]);

  useEffect(() => () => clearBaseCaches(), [clearBaseCaches]);

  const loadEmbeddingOptions = useCallback(
    async (allOnnx = false) => {
      if (allOnnx) {
        setOnnxExpanding(true);
      } else {
        setFeatureOptionsLoading(true);
      }
      try {
        const options = await knowledgeBasesApi.getEmbeddingOptions({
          allOnnx,
        });
        setCatalog(options.onnx);
        setRemoteProviders(options.remote);
        if (allOnnx) {
          onnxExpandedRef.current = true;
          setOnnxExpanded(true);
        }
        return options;
      } catch (error) {
        message.error(
          apiErrorMessage(error, t("knowledgeBases.loadFailed"), t),
        );
        return undefined;
      } finally {
        setFeatureOptionsLoading(false);
        setOnnxExpanding(false);
      }
    },
    [t],
  );

  const loadOcrOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getOcrOptions();
      setOcrRemoteProviders(options.remote);
      return options;
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
      return undefined;
    }
  }, [t]);

  const loadRerankOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getRerankOptions();
      setRerankProviders(options.providers);
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [t]);

  const loadGraphOptions = useCallback(async () => {
    try {
      const options = await knowledgeBasesApi.getGraphOptions();
      setGraphProviders(options.remote);
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [message, t]);

  const stopOnnxDownloadWatch = useCallback(() => {
    if (onnxDownloadTimer.current) {
      clearInterval(onnxDownloadTimer.current);
      onnxDownloadTimer.current = null;
    }
  }, []);

  const applyOnnxDownloadProgress = useCallback(
    (modelId: string, status: string, progress: number) => {
      const pct = Math.max(0, Math.min(100, Math.round((progress || 0) * 100)));
      setDownloadProgress(pct);
      if (status === "loading") {
        setDownloadProgressLabel(
          t("models.onnxDownloadLoading", { model: modelId }),
        );
      } else if (status === "downloading") {
        setDownloadProgressLabel(
          t("models.onnxDownloading", { model: modelId }),
        );
      } else {
        setDownloadProgressLabel(t("models.localDownloadPreparing"));
      }
    },
    [t],
  );

  const finishOnnxDownload = useCallback(
    async (modelId: string, status: string, error?: string | null) => {
      stopOnnxDownloadWatch();
      setOnnxDownloading(false);
      setDownloadProgressOpen(false);
      await loadEmbeddingOptions(onnxExpandedRef.current);
      if (status === "done") {
        try {
          await knowledgeBasesApi.activateOnnx(modelId);
          message.success(t("knowledgeBases.onnxServiceEnabled"));
        } catch (activateError) {
          message.success(t("models.onnxDownloadDone", { model: modelId }));
          message.warning(
            apiErrorMessage(
              activateError,
              t("knowledgeBases.featureSaveFailed"),
              t,
            ),
          );
        }
        return;
      }
      message.error(error || t("models.onnxDownloadFailed"));
    },
    [loadEmbeddingOptions, stopOnnxDownloadWatch, t],
  );

  const watchOnnxDownloadStatus = useCallback(
    (modelId: string) => {
      stopOnnxDownloadWatch();
      let inFlight = false;
      let stopped = false;
      const tick = async () => {
        if (inFlight || stopped) return;
        inFlight = true;
        try {
          const state = await knowledgeBasesApi.getOnnxDownloadStatus();
          applyOnnxDownloadProgress(
            state.model_name || modelId,
            state.status,
            state.progress,
          );
          if (state.status === "done" || state.status === "failed") {
            stopped = true;
            stopOnnxDownloadWatch();
            await finishOnnxDownload(
              state.model_name || modelId,
              state.status,
              state.error,
            );
          }
        } catch (error) {
          stopped = true;
          stopOnnxDownloadWatch();
          await finishOnnxDownload(
            modelId,
            "failed",
            error instanceof Error ? error.message : String(error),
          );
        } finally {
          inFlight = false;
        }
      };
      onnxDownloadTimer.current = setInterval(() => {
        void tick();
      }, 500);
      void tick();
    },
    [applyOnnxDownloadProgress, finishOnnxDownload, stopOnnxDownloadWatch],
  );

  useEffect(() => () => stopOnnxDownloadWatch(), [stopOnnxDownloadWatch]);

  const refreshBaseDetail = useCallback(
    async (id: string, options?: { silent?: boolean }) => {
      const baseGen = baseGenerationRef.current;
      baseDetailAbortRef.current?.abort();
      const controller = new AbortController();
      baseDetailAbortRef.current = controller;
      allBaseControllersRef.current.add(controller);
      try {
        const base = await knowledgeBasesApi.get(id, {
          signal: controller.signal,
        });
        if (
          baseGenerationRef.current !== baseGen ||
          selectedIdRef.current !== id
        ) {
          return null;
        }
        setSelected(base);
        setBases((prev) =>
          prev.map((row) => (row.id === base.id ? base : row)),
        );
        return base;
      } catch (error) {
        if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
          return null;
        }
        if (isForbiddenApiError(error)) {
          handleBaseForbidden(id);
          if (!options?.silent) {
            messageRef.current.error(
              apiErrorMessage(
                error,
                tRef.current("knowledgeBases.loadFailed"),
                tRef.current,
              ),
            );
          }
          return null;
        }
        if (isNotFoundApiError(error)) {
          clearBaseCaches();
          setSelected(null);
          setInBase(false);
          return null;
        }
        if (!options?.silent) {
          messageRef.current.error(
            apiErrorMessage(
              error,
              tRef.current("knowledgeBases.loadFailed"),
              tRef.current,
            ),
          );
        }
        return null;
      } finally {
        allBaseControllersRef.current.delete(controller);
        if (baseDetailAbortRef.current === controller) {
          baseDetailAbortRef.current = null;
        }
      }
    },
    [clearBaseCaches, handleBaseForbidden],
  );

  const loadLegacyDocuments = useCallback(
    async (id: string, options?: { silent?: boolean }) => {
      const mode = await ensureBrowsingMode();
      if (mode !== "legacy") return [];
      const baseGen = baseGenerationRef.current;
      const dedupeKey = `${scopeKeyRef.current}\u0000${id}\u0000legacy`;
      const existing = inflightFolderRequestsRef.current.get(dedupeKey);
      if (existing) return existing;

      if (!options?.silent && !legacyLoadedRef.current) {
        setDetailLoading(true);
      }
      const controller = new AbortController();
      allBaseControllersRef.current.add(controller);
      const task = (async () => {
        try {
          const rows = await knowledgeBasesApi.listDocuments(id, undefined, {
            signal: controller.signal,
          });
          if (
            baseGenerationRef.current !== baseGen ||
            selectedIdRef.current !== id
          ) {
            return [];
          }
          legacyLoadedRef.current = true;
          setLegacyDocuments(rows);
          setPollSyncTick((tick) => tick + 1);
          return rows;
        } catch (error) {
          if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
            return [];
          }
          if (isForbiddenApiError(error)) {
            handleBaseForbidden(id);
          } else if (isNotFoundApiError(error)) {
            clearBaseCaches();
            setSelected(null);
            setInBase(false);
            return [];
          }
          if (!options?.silent) {
            messageRef.current.error(
              apiErrorMessage(
                error,
                tRef.current("knowledgeBases.loadFailed"),
                tRef.current,
              ),
            );
          }
          throw error;
        } finally {
          allBaseControllersRef.current.delete(controller);
          inflightFolderRequestsRef.current.delete(dedupeKey);
          if (
            !options?.silent &&
            baseGenerationRef.current === baseGen &&
            selectedIdRef.current === id
          ) {
            setDetailLoading(false);
          }
        }
      })();
      inflightFolderRequestsRef.current.set(dedupeKey, task);
      return task;
    },
    [clearBaseCaches, ensureBrowsingMode, handleBaseForbidden],
  );

  const loadFolderPage = useCallback(
    async (
      id: string,
      folder: string,
      options?: {
        afterId?: string | null;
        cursorRetried?: boolean;
        silent?: boolean;
      },
    ): Promise<KnowledgeDocument[]> => {
      const mode = await ensureBrowsingMode();
      if (mode === "legacy") {
        return loadLegacyDocuments(id, { silent: options?.silent });
      }
      if (mode !== "v2") {
        return [];
      }

      const normalizedFolder = normalizeKnowledgePath(folder);
      const afterId = options?.afterId ?? null;
      const baseGen = baseGenerationRef.current;
      const dedupeKey = `${
        scopeKeyRef.current
      }\u0000${id}\u0000${normalizedFolder}\u0000all\u0000${
        afterId ?? ""
      }\u0000${KB_PAGE_SIZE}`;
      const existing = inflightFolderRequestsRef.current.get(dedupeKey);
      if (existing) return existing;

      // Cancel stale folder-switch content request for a different folder.
      if (
        !afterId &&
        activeFolderContentAbortRef.current &&
        activeFolderContentAbortRef.current.folder !== normalizedFolder
      ) {
        activeFolderContentAbortRef.current.controller.abort();
        activeFolderContentAbortRef.current = null;
      }

      const controller = new AbortController();
      allBaseControllersRef.current.add(controller);
      if (!afterId) {
        activeFolderContentAbortRef.current = {
          folder: normalizedFolder,
          controller,
        };
      }

      setFolderPages((prev) => {
        const current = prev[normalizedFolder] ?? createEmptyFolderPageState();
        return {
          ...prev,
          [normalizedFolder]: {
            ...current,
            loading: !afterId ? true : current.loading,
            loadingMore: Boolean(afterId),
            error: null,
          },
        };
      });

      const task = (async () => {
        try {
          const rows = await knowledgeBasesApi.listDocuments(
            id,
            normalizedFolder,
            {
              limit: KB_PAGE_SIZE,
              afterId: afterId ?? undefined,
              kind: "all",
              includeExcerpt: false,
              signal: controller.signal,
            },
          );
          if (
            baseGenerationRef.current !== baseGen ||
            selectedIdRef.current !== id
          ) {
            return [];
          }
          const hasMore = rows.length === KB_PAGE_SIZE;
          const nextAfterId =
            hasMore && rows.length > 0 ? rows[rows.length - 1].id : null;
          setFolderPages((prev) => {
            const current =
              prev[normalizedFolder] ?? createEmptyFolderPageState();
            const merged = afterId ? mergePageItems(current.items, rows) : rows;
            return {
              ...prev,
              [normalizedFolder]: {
                ...current,
                items: merged,
                hasMore,
                nextAfterId,
                loading: false,
                loadingMore: false,
                loaded: true,
                stale: false,
                reindexPendingCalibration: afterId
                  ? current.reindexPendingCalibration
                  : false,
                error: null,
              },
            };
          });
          setExcerptSyncTick((tick) => tick + 1);
          setPollSyncTick((tick) => tick + 1);
          return rows;
        } catch (error) {
          if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
            return [];
          }
          if (
            afterId &&
            isCursorInvalidApiError(error) &&
            !options?.cursorRetried
          ) {
            setFolderPages((prev) => ({
              ...prev,
              [normalizedFolder]: createEmptyFolderPageState(),
            }));
            return loadFolderPage(id, normalizedFolder, {
              afterId: null,
              cursorRetried: true,
              silent: options?.silent,
            });
          }
          if (isForbiddenApiError(error)) {
            handleBaseForbidden(id);
            if (!options?.silent) {
              messageRef.current.error(
                apiErrorMessage(
                  error,
                  tRef.current("knowledgeBases.loadFailed"),
                  tRef.current,
                ),
              );
            }
            return [];
          }
          if (isNotFoundApiError(error)) {
            clearBaseCaches();
            setSelected(null);
            setInBase(false);
            return [];
          }
          setFolderPages((prev) => {
            const current =
              prev[normalizedFolder] ?? createEmptyFolderPageState();
            return {
              ...prev,
              [normalizedFolder]: {
                ...current,
                loading: false,
                loadingMore: false,
                error: apiErrorMessage(
                  error,
                  tRef.current("knowledgeBases.loadFailed"),
                  tRef.current,
                ),
              },
            };
          });
          if (!options?.silent) {
            messageRef.current.error(
              apiErrorMessage(
                error,
                tRef.current("knowledgeBases.loadFailed"),
                tRef.current,
              ),
            );
          }
          return [];
        } finally {
          allBaseControllersRef.current.delete(controller);
          inflightFolderRequestsRef.current.delete(dedupeKey);
          if (activeFolderContentAbortRef.current?.controller === controller) {
            activeFolderContentAbortRef.current = null;
          }
        }
      })();

      inflightFolderRequestsRef.current.set(dedupeKey, task);
      return task;
    },
    [
      clearBaseCaches,
      ensureBrowsingMode,
      handleBaseForbidden,
      loadLegacyDocuments,
    ],
  );

  const loadTreeFolderPage = useCallback(
    async (
      id: string,
      folder: string,
      options?: { afterId?: string | null; cursorRetried?: boolean },
    ): Promise<KnowledgeDocument[]> => {
      const mode = await ensureBrowsingMode();
      if (mode !== "v2") return [];
      const normalizedFolder = normalizeKnowledgePath(folder);
      const afterId = options?.afterId ?? null;
      const baseGen = baseGenerationRef.current;

      // Reuse already-loaded content page if it has all subfolders and we're fetching page 1.
      if (!afterId) {
        const fromAll = extractTreeFoldersFromAllPage(
          folderPagesRef.current[normalizedFolder],
        );
        if (fromAll) {
          setTreeFolderPages((prev) => ({
            ...prev,
            [normalizedFolder]: {
              folders: fromAll.folders,
              hasMore: fromAll.hasMore,
              nextAfterId: fromAll.nextAfterId,
              loading: false,
              loadingMore: false,
              loaded: true,
            },
          }));
          return fromAll.folders;
        }
      }

      const dedupeKey = `${
        scopeKeyRef.current
      }\u0000${id}\u0000${normalizedFolder}\u0000folders\u0000${
        afterId ?? ""
      }\u0000${KB_PAGE_SIZE}`;
      const existing = inflightFolderRequestsRef.current.get(dedupeKey);
      if (existing) return existing;

      const controller = new AbortController();
      allBaseControllersRef.current.add(controller);
      setTreeFolderPages((prev) => {
        const current = prev[normalizedFolder];
        return {
          ...prev,
          [normalizedFolder]: {
            folders: current?.folders ?? [],
            hasMore: current?.hasMore ?? false,
            nextAfterId: current?.nextAfterId ?? null,
            loading: !afterId,
            loadingMore: Boolean(afterId),
            loaded: current?.loaded ?? false,
          },
        };
      });

      const task = (async () => {
        try {
          const rows = await knowledgeBasesApi.listDocuments(
            id,
            normalizedFolder,
            {
              limit: KB_PAGE_SIZE,
              afterId: afterId ?? undefined,
              kind: "folders",
              includeExcerpt: false,
              signal: controller.signal,
            },
          );
          if (
            baseGenerationRef.current !== baseGen ||
            selectedIdRef.current !== id
          ) {
            return [];
          }
          const folders = rows.filter((row) => row.is_dir);
          const hasMore = rows.length === KB_PAGE_SIZE;
          const nextAfterId =
            hasMore && rows.length > 0 ? rows[rows.length - 1].id : null;
          setTreeFolderPages((prev) => {
            const current = prev[normalizedFolder];
            const merged =
              afterId && current
                ? mergePageItems(current.folders, folders)
                : folders;
            return {
              ...prev,
              [normalizedFolder]: {
                folders: merged,
                hasMore,
                nextAfterId,
                loading: false,
                loadingMore: false,
                loaded: true,
              },
            };
          });
          return folders;
        } catch (error) {
          if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
            return [];
          }
          if (
            afterId &&
            isCursorInvalidApiError(error) &&
            !options?.cursorRetried
          ) {
            setTreeFolderPages((prev) => {
              const next = { ...prev };
              delete next[normalizedFolder];
              return next;
            });
            return loadTreeFolderPage(id, normalizedFolder, {
              afterId: null,
              cursorRetried: true,
            });
          }
          if (isForbiddenApiError(error)) {
            handleBaseForbidden(id);
          }
          setTreeFolderPages((prev) => {
            const current = prev[normalizedFolder];
            if (!current) return prev;
            return {
              ...prev,
              [normalizedFolder]: {
                ...current,
                loading: false,
                loadingMore: false,
              },
            };
          });
          messageRef.current.error(
            apiErrorMessage(
              error,
              tRef.current("knowledgeBases.loadFailed"),
              tRef.current,
            ),
          );
          return [];
        } finally {
          allBaseControllersRef.current.delete(controller);
          inflightFolderRequestsRef.current.delete(dedupeKey);
        }
      })();

      inflightFolderRequestsRef.current.set(dedupeKey, task);
      return task;
    },
    [ensureBrowsingMode, handleBaseForbidden],
  );

  const docTreeData = useMemo<DocTreeNode[]>(() => {
    if (browsingMode === "legacy") {
      const toAntd = (node: KnowledgeFileTreeNode): DocTreeNode => ({
        key: node.path,
        path: node.path,
        isDir: true,
        isLeaf: !node.children?.length,
        title: (
          <span className={DOC_TREE_NODE_CLASS}>
            <Folder
              size={13}
              className={DOC_TREE_FOLDER_ICON_CLASS}
              aria-hidden
            />
            <span className={DOC_TREE_NAME_CLASS} title={node.name}>
              {node.name}
            </span>
          </span>
        ),
        children: node.children?.length ? node.children.map(toAntd) : undefined,
      });
      return [
        {
          key: KNOWLEDGE_DOC_TREE_ROOT,
          path: "",
          isDir: true,
          isLeaf: false,
          title: (
            <span className={DOC_TREE_NODE_CLASS}>
              <Folder
                size={13}
                className={DOC_TREE_FOLDER_ICON_CLASS}
                aria-hidden
              />
              <span className={DOC_TREE_NAME_CLASS}>
                {t("knowledgeBases.documents")}
              </span>
            </span>
          ),
          children: buildKnowledgeFileTree(legacyDocuments).map(toAntd),
        },
      ];
    }

    const resolveSlice = (folder: string) => {
      const explicit = treeFolderPages[folder];
      if (explicit?.loaded) return explicit;
      const fromAll = extractTreeFoldersFromAllPage(folderPages[folder]);
      if (fromAll) {
        return {
          folders: fromAll.folders,
          hasMore: fromAll.hasMore,
          nextAfterId: fromAll.nextAfterId,
          loading: false,
          loadingMore: false,
          loaded: true,
        };
      }
      return null;
    };

    const buildNodes = (folder: string): DocTreeNode[] | undefined => {
      const slice = resolveSlice(folder);
      if (!slice) return undefined;
      const nodes: DocTreeNode[] = slice.folders.map((row) => {
        const path = row.path || row.filename;
        const name = knowledgeBasename(path);
        const childSlice = resolveSlice(path);
        const children = buildNodes(path);
        const isLeaf = Boolean(
          childSlice && childSlice.folders.length === 0 && !childSlice.hasMore,
        );
        return {
          key: path,
          path,
          isDir: true,
          isLeaf,
          title: (
            <span className={DOC_TREE_NODE_CLASS}>
              <Folder
                size={13}
                className={DOC_TREE_FOLDER_ICON_CLASS}
                aria-hidden
              />
              <span className={DOC_TREE_NAME_CLASS} title={name}>
                {name}
              </span>
            </span>
          ),
          children,
        };
      });

      if (slice.hasMore && slice.nextAfterId) {
        const afterId = slice.nextAfterId;
        nodes.push({
          key: treeLoadMoreKey(folder),
          path: folder,
          isDir: false,
          isLeaf: true,
          selectable: false,
          isLoadMore: true,
          title: (
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent p-0 text-xs text-primary hover:not-disabled:underline disabled:cursor-not-allowed disabled:opacity-60"
              disabled={slice.loadingMore}
              onClick={(event) => {
                event.stopPropagation();
                const baseId = selectedIdRef.current;
                if (!baseId) return;
                void loadTreeFolderPage(baseId, folder, { afterId });
              }}
            >
              {slice.loadingMore
                ? t("knowledgeBases.loadingMore")
                : t("knowledgeBases.loadMore")}
            </button>
          ),
        });
      }

      return nodes;
    };

    const rootSlice = resolveSlice("");
    const rootChildren = buildNodes("");
    return [
      {
        key: KNOWLEDGE_DOC_TREE_ROOT,
        path: "",
        isDir: true,
        isLeaf: Boolean(
          rootSlice && rootSlice.folders.length === 0 && !rootSlice.hasMore,
        ),
        title: (
          <span className={DOC_TREE_NODE_CLASS}>
            <Folder
              size={13}
              className={DOC_TREE_FOLDER_ICON_CLASS}
              aria-hidden
            />
            <span className={DOC_TREE_NAME_CLASS}>
              {t("knowledgeBases.documents")}
            </span>
          </span>
        ),
        children: rootChildren,
      },
    ];
  }, [
    browsingMode,
    folderPages,
    legacyDocuments,
    loadTreeFolderPage,
    t,
    treeFolderPages,
  ]);

  const loadDetail = useCallback(
    async (
      id: string,
      options?: { silent?: boolean; folder?: string; includeDocs?: boolean },
    ) => {
      const includeDocs = options?.includeDocs !== false;
      const targetFolder = options?.folder ?? currentFolderRef.current;
      const detailTask = refreshBaseDetail(id, { silent: options?.silent });
      if (!includeDocs) {
        await detailTask;
        return;
      }
      const docsTask = loadFolderPage(id, targetFolder, {
        silent: options?.silent,
      });
      await Promise.all([detailTask, docsTask]);
    },
    [loadFolderPage, refreshBaseDetail],
  );

  // When entering docs view or navigating to an uncached/stale folder, load its first page.
  useEffect(() => {
    const baseId = selected?.id;
    if (!inBase || baseView !== "docs" || !baseId) return;
    if (deepLinkResolvingRef.current) return;
    if (browsingMode === "unknown" || browsingMode === "failed") return;
    if (browsingMode === "legacy") {
      if (!legacyLoadedRef.current) {
        void loadLegacyDocuments(baseId);
      }
      return;
    }
    const page = folderPagesRef.current[currentFolder];
    if (
      !page ||
      (!page.loaded && !page.loading) ||
      (page.stale && !page.loading && !page.reindexPendingCalibration)
    ) {
      void loadFolderPage(baseId, currentFolder);
    }
  }, [
    baseView,
    browsingMode,
    currentFolder,
    inBase,
    loadFolderPage,
    loadLegacyDocuments,
    selected?.id,
  ]);

  // When the user opens the sidebar folder tree in v2 mode, ensure the root
  // folder's subfolders are available (reusing content cache when already loaded
  // or waiting when root kind=all page 1 is already in flight).
  useEffect(() => {
    const baseId = selected?.id;
    if (
      isMobile ||
      docTreeCollapsed ||
      !inBase ||
      baseView !== "docs" ||
      !baseId ||
      browsingMode !== "v2"
    ) {
      return;
    }
    const rootPage = folderPages[""];
    if (
      treeFolderPagesRef.current[""]?.loaded ||
      treeFolderPagesRef.current[""]?.loading ||
      rootPage?.loading ||
      extractTreeFoldersFromAllPage(rootPage)
    ) {
      return;
    }
    void loadTreeFolderPage(baseId, "");
  }, [
    baseView,
    browsingMode,
    docTreeCollapsed,
    folderPages,
    inBase,
    isMobile,
    loadTreeFolderPage,
    selected?.id,
  ]);

  useEffect(() => {
    if (!graphAvailable && baseView === "graph") setBaseView("docs");
  }, [baseView, graphAvailable]);

  useEffect(() => {
    if (isMobile || docTreeCollapsed) return;
    setDocTreeExpanded((prev) => {
      const keys = new Set(prev);
      keys.add(KNOWLEDGE_DOC_TREE_ROOT);
      let acc = "";
      for (const part of currentFolder.split("/").filter(Boolean)) {
        acc = acc ? `${acc}/${part}` : part;
        keys.add(acc);
      }
      const next = [...keys];
      if (next.every((key) => prev.includes(key))) return prev;
      return next;
    });
  }, [currentFolder, docTreeCollapsed, isMobile]);

  useEffect(() => {
    void Promise.all([loadBases(), loadCapability()]).finally(() =>
      setLoading(false),
    );
  }, [loadBases, loadCapability]);

  // Visible-card-only excerpt batching (v2 mode, Card view only; never Table/Tree/Move/Folders).
  useEffect(() => {
    const baseId = selected?.id;
    if (
      !inBase ||
      baseView !== "docs" ||
      !showDocsCards ||
      browsingMode !== "v2" ||
      !baseId
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const entries = folderEntriesRef.current;
      if (entries.length === 0) return;
      const { startIndex, endIndex } = visibleRangeRef.current;
      const start = Math.max(0, Math.min(startIndex, entries.length - 1));
      const end = Math.max(start, Math.min(endIndex, entries.length - 1));
      const needed: KnowledgeDocument[] = [];
      for (let i = start; i <= end; i += 1) {
        const doc = entries[i];
        if (!doc || doc.is_dir || doc.status !== "ready") continue;
        const epoch = getDocEpoch(doc.id);
        const cached = excerptCacheRef.current.get(doc.id);
        if (
          cached &&
          cached.updatedAt === doc.updated_at &&
          cached.epoch === epoch
        ) {
          continue;
        }
        const versionKey = `${doc.updated_at}:${epoch}`;
        if (excerptInflightRef.current.get(doc.id) === versionKey) {
          continue;
        }
        needed.push(doc);
      }
      if (needed.length === 0) return;

      const baseGen = baseGenerationRef.current;
      for (
        let offset = 0;
        offset < needed.length;
        offset += KB_EXCERPT_BATCH_SIZE
      ) {
        const batch = needed.slice(offset, offset + KB_EXCERPT_BATCH_SIZE);
        const ids = batch.map((doc) => doc.id);
        const capturedEpochById = new Map<string, number>();
        const capturedDocById = new Map<string, KnowledgeDocument>();
        for (const doc of batch) {
          const epoch = getDocEpoch(doc.id);
          capturedEpochById.set(doc.id, epoch);
          capturedDocById.set(doc.id, doc);
          excerptInflightRef.current.set(doc.id, `${doc.updated_at}:${epoch}`);
        }
        setExcerptLoadingIds((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.add(id));
          return next;
        });

        const controller = new AbortController();
        allBaseControllersRef.current.add(controller);
        void knowledgeBasesApi
          .batchDocuments(
            baseId,
            { ids, view: "excerpt" },
            { signal: controller.signal },
          )
          .then((rows) => {
            if (
              baseGenerationRef.current !== baseGen ||
              selectedIdRef.current !== baseId
            ) {
              return;
            }
            const returnedById = new Map(rows.map((row) => [row.id, row]));
            const latestById = new Map<string, KnowledgeDocument>();
            for (const page of Object.values(folderPagesRef.current)) {
              for (const item of page.items) {
                latestById.set(item.id, item);
              }
            }
            const updates: Record<string, string> = {};
            for (const id of ids) {
              const latestDoc = latestById.get(id) ?? capturedDocById.get(id);
              const reqEpoch = capturedEpochById.get(id) ?? 0;
              const curEpoch = getDocEpoch(id);
              const row = returnedById.get(id);
              if (row) {
                if (
                  shouldAcceptExcerptResponse({
                    requestBaseGeneration: baseGen,
                    currentBaseGeneration: baseGenerationRef.current,
                    requestKbId: baseId,
                    currentKbId: selectedIdRef.current,
                    document: latestDoc,
                    responseRow: row,
                    requestDocEpoch: reqEpoch,
                    currentDocEpoch: curEpoch,
                  })
                ) {
                  const text = row.chunk_excerpt?.trim() || "";
                  excerptCacheRef.current.set(id, {
                    excerpt: text,
                    updatedAt: Math.max(
                      latestDoc?.updated_at ?? 0,
                      row.updated_at,
                    ),
                    epoch: curEpoch,
                  });
                  updates[id] = text;
                }
              } else if (
                latestDoc &&
                !latestDoc.is_dir &&
                latestDoc.status === "ready" &&
                reqEpoch === curEpoch
              ) {
                // Omitted from response means no excerpt yet; cache "" for this version
                // so scrolling does not spin-fetch an empty document repeatedly.
                excerptCacheRef.current.set(id, {
                  excerpt: "",
                  updatedAt: latestDoc.updated_at,
                  epoch: curEpoch,
                });
                updates[id] = "";
              }
            }
            if (Object.keys(updates).length > 0) {
              setExcerptsById((prev) => ({ ...prev, ...updates }));
            }
          })
          .catch((error) => {
            if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
              return;
            }
            if (isForbiddenApiError(error)) {
              handleBaseForbidden(baseId);
            }
          })
          .finally(() => {
            allBaseControllersRef.current.delete(controller);
            for (const id of ids) {
              const doc = capturedDocById.get(id);
              const epoch = capturedEpochById.get(id) ?? 0;
              if (
                doc &&
                excerptInflightRef.current.get(id) ===
                  `${doc.updated_at}:${epoch}`
              ) {
                excerptInflightRef.current.delete(id);
              }
            }
            if (baseGenerationRef.current === baseGen) {
              setExcerptLoadingIds((prev) => {
                const next = new Set(prev);
                ids.forEach((id) => next.delete(id));
                return next;
              });
            }
          });
      }
    }, 25);

    return () => window.clearTimeout(timer);
  }, [
    baseView,
    browsingMode,
    currentFolder,
    excerptSyncTick,
    folderEntries.length,
    getDocEpoch,
    handleBaseForbidden,
    inBase,
    selected?.id,
    showDocsCards,
  ]);

  const collectPollCandidateIds = useCallback(
    (includeAllVisibleForCalibration = false): string[] => {
      const ids: string[] = [];
      const seen = new Set<string>();
      const push = (id: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        ids.push(id);
      };

      const entries = folderEntriesRef.current;
      const page = folderPagesRef.current[currentFolderRef.current];
      const needsReindexCalibration = Boolean(page?.reindexPendingCalibration);

      if (entries.length > 0) {
        const { startIndex, endIndex } = visibleRangeRef.current;
        const start = Math.max(0, Math.min(startIndex, entries.length - 1));
        const end = Math.max(start, Math.min(endIndex, entries.length - 1));
        for (let i = start; i <= end; i += 1) {
          const doc = entries[i];
          if (!doc || doc.is_dir) continue;
          if (
            doc.status === "pending" ||
            doc.status === "processing" ||
            includeAllVisibleForCalibration ||
            (needsReindexCalibration &&
              !calibratedAfterReindexIdsRef.current.has(doc.id))
          ) {
            push(doc.id);
          }
        }
      }

      for (const trackedId of trackedPendingIdsRef.current) {
        push(trackedId);
      }

      return ids;
    },
    [],
  );

  const runStatusPollRef = useRef<
    (options?: { immediate?: boolean; calibrateVisible?: boolean }) => void
  >(() => {});

  const scheduleStatusPoll = useCallback((delayMs: number) => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (
      !inBaseRef.current ||
      baseViewRef.current !== "docs" ||
      !selectedIdRef.current ||
      document.visibilityState === "hidden"
    ) {
      return;
    }
    pollTimerRef.current = window.setTimeout(() => {
      pollTimerRef.current = null;
      runStatusPollRef.current({ immediate: true });
    }, delayMs);
  }, []);

  const runStatusPoll = useCallback(
    (options?: { immediate?: boolean; calibrateVisible?: boolean }) => {
      const baseId = selectedIdRef.current;
      if (
        !inBaseRef.current ||
        baseViewRef.current !== "docs" ||
        !baseId ||
        document.visibilityState === "hidden"
      ) {
        stopStatusPolling();
        return;
      }
      const mode = browsingModeRef.current;
      if (mode === "unknown" || mode === "failed") return;

      if (mode === "legacy") {
        const hasPending = legacyDocumentsRef.current.some(
          (doc) =>
            !doc.is_dir &&
            (doc.status === "pending" || doc.status === "processing"),
        );
        if (!hasPending && !options?.calibrateVisible) {
          stopStatusPolling();
          return;
        }
        if (pollInFlightRef.current) return;
        if (!options?.immediate) {
          if (pollTimerRef.current === null) {
            scheduleStatusPoll(pollBackoffDelayMs(pollFailureCountRef.current));
          }
          return;
        }
        pollInFlightRef.current = true;
        const baseGen = baseGenerationRef.current;
        void loadLegacyDocuments(baseId, { silent: true })
          .then(() => {
            if (baseGenerationRef.current !== baseGen) return;
            pollFailureCountRef.current = 0;
          })
          .catch((error) => {
            if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
              return;
            }
            if (isForbiddenApiError(error)) {
              handleBaseForbidden(baseId);
              return;
            }
            pollFailureCountRef.current += 1;
          })
          .finally(() => {
            pollInFlightRef.current = false;
            if (
              baseGenerationRef.current !== baseGen ||
              !inBaseRef.current ||
              baseViewRef.current !== "docs" ||
              selectedIdRef.current !== baseId ||
              document.visibilityState === "hidden"
            ) {
              return;
            }
            const stillPending = legacyDocumentsRef.current.some(
              (doc) =>
                !doc.is_dir &&
                (doc.status === "pending" || doc.status === "processing"),
            );
            if (stillPending) {
              scheduleStatusPoll(
                pollBackoffDelayMs(pollFailureCountRef.current),
              );
            }
          });
        return;
      }

      const candidateIds = collectPollCandidateIds(
        Boolean(options?.calibrateVisible),
      );
      if (candidateIds.length === 0) {
        if (pollTimerRef.current !== null) {
          window.clearTimeout(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        return;
      }
      if (pollInFlightRef.current) return;
      if (!options?.immediate) {
        if (pollTimerRef.current === null) {
          scheduleStatusPoll(pollBackoffDelayMs(pollFailureCountRef.current));
        }
        return;
      }

      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      const { batch, nextCursor } = selectPollBatch(
        candidateIds,
        pollRotationCursorRef.current,
        KB_STATUS_POLL_BATCH_SIZE,
      );
      pollRotationCursorRef.current = nextCursor;
      if (batch.length === 0) return;

      const baseGen = baseGenerationRef.current;
      const controller = new AbortController();
      pollAbortRef.current = controller;
      pollInFlightRef.current = true;

      void knowledgeBasesApi
        .batchDocuments(
          baseId,
          { ids: batch, view: "status" },
          { signal: controller.signal },
        )
        .then((rows) => {
          if (
            baseGenerationRef.current !== baseGen ||
            selectedIdRef.current !== baseId
          ) {
            return;
          }
          pollFailureCountRef.current = 0;
          batch.forEach((id) => calibratedAfterReindexIdsRef.current.add(id));
          const statusById = new Map(rows.map((row) => [row.id, row]));
          for (const id of batch) {
            const row = statusById.get(id);
            if (!row || row.status === "ready" || row.status === "failed") {
              trackedPendingIdsRef.current.delete(id);
            } else {
              trackedPendingIdsRef.current.add(id);
            }
          }

          const newlyReadyAll: string[] = [];
          setFolderPages((prev) => {
            let anyChanged = false;
            const next: Record<string, FolderPageState> = {};
            for (const [folder, page] of Object.entries(prev)) {
              const applied = applyStatusRowsToItems(page.items, statusById);
              if (applied.changed) {
                anyChanged = true;
                newlyReadyAll.push(...applied.newlyReadyIds);
                next[folder] = { ...page, items: applied.items };
              } else {
                next[folder] = page;
              }
            }
            return anyChanged ? next : prev;
          });
          if (newlyReadyAll.length > 0) {
            invalidateExcerpts(newlyReadyAll);
          }
        })
        .catch((error) => {
          if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
            return;
          }
          if (isForbiddenApiError(error)) {
            handleBaseForbidden(baseId);
            return;
          }
          pollFailureCountRef.current += 1;
        })
        .finally(() => {
          if (pollAbortRef.current === controller) {
            pollAbortRef.current = null;
          }
          pollInFlightRef.current = false;
          if (
            baseGenerationRef.current !== baseGen ||
            !inBaseRef.current ||
            baseViewRef.current !== "docs" ||
            selectedIdRef.current !== baseId ||
            document.visibilityState === "hidden"
          ) {
            return;
          }
          const remaining = collectPollCandidateIds(false);
          if (remaining.length > 0) {
            scheduleStatusPoll(pollBackoffDelayMs(pollFailureCountRef.current));
          }
        });
    },
    [
      collectPollCandidateIds,
      handleBaseForbidden,
      invalidateExcerpts,
      loadLegacyDocuments,
      scheduleStatusPoll,
      stopStatusPolling,
    ],
  );
  runStatusPollRef.current = runStatusPoll;

  useEffect(() => {
    if (!inBase || baseView !== "docs" || !selected?.id) {
      stopStatusPolling();
      return;
    }
    const page = folderPagesRef.current[currentFolder];
    const hasUncalibratedReindex =
      Boolean(page?.reindexPendingCalibration) &&
      collectPollCandidateIds(false).length > 0;
    runStatusPoll({ immediate: hasUncalibratedReindex });
  }, [
    baseView,
    browsingMode,
    collectPollCandidateIds,
    currentFolder,
    inBase,
    pollSyncTick,
    runStatusPoll,
    selected?.id,
    stopStatusPolling,
  ]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stopStatusPolling();
        return;
      }
      if (
        inBaseRef.current &&
        baseViewRef.current === "docs" &&
        selectedIdRef.current
      ) {
        pollFailureCountRef.current = 0;
        runStatusPollRef.current({ immediate: true, calibrateVisible: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [stopStatusPolling]);

  const markBaseReindexStarted = useCallback(
    (kbId: string) => {
      if (selectedIdRef.current !== kbId) return;
      if (browsingModeRef.current === "legacy") {
        void loadLegacyDocuments(kbId, { silent: true });
        return;
      }
      calibratedAfterReindexIdsRef.current.clear();
      invalidateExcerpts("all");
      setFolderPages((prev) => {
        const next: Record<string, FolderPageState> = {};
        for (const [folder, page] of Object.entries(prev)) {
          next[folder] = {
            ...page,
            stale: true,
            reindexPendingCalibration: true,
          };
        }
        return next;
      });
      // Immediately calibrate currently visible rows even if previously ready.
      window.setTimeout(() => {
        if (selectedIdRef.current === kbId) {
          runStatusPollRef.current({ immediate: true, calibrateVisible: true });
        }
      }, 0);
    },
    [invalidateExcerpts, loadLegacyDocuments],
  );

  const handleVisibleRangeChange = useCallback(
    (range: { startIndex: number; endIndex: number }) => {
      visibleRangeRef.current = range;
      setExcerptSyncTick((tick) => tick + 1);
      setPollSyncTick((tick) => tick + 1);
    },
    [],
  );

  const handleLoadMoreCurrentFolder = useCallback(() => {
    const baseId = selectedIdRef.current;
    if (!baseId || browsingModeRef.current !== "v2") return;
    const page = folderPagesRef.current[currentFolderRef.current];
    if (!page || !page.hasMore || page.loadingMore || !page.nextAfterId) return;
    void loadFolderPage(baseId, currentFolderRef.current, {
      afterId: page.nextAfterId,
    });
  }, [loadFolderPage]);

  const navigateToFolder = useCallback((nextFolder: string) => {
    const normalized = normalizeKnowledgePath(nextFolder);
    if (normalized === currentFolderRef.current) return;
    if (
      activeFolderContentAbortRef.current &&
      activeFolderContentAbortRef.current.folder !== normalized
    ) {
      activeFolderContentAbortRef.current.controller.abort();
      activeFolderContentAbortRef.current = null;
    }
    visibleRangeRef.current = { startIndex: 0, endIndex: 0 };
    setCurrentFolder(normalized);
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadBases(),
        loadCapability(),
        inBase && selected
          ? loadDetail(selected.id, { includeDocs: baseView === "docs" })
          : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const openBase = (
    base: KnowledgeBase,
    view: BaseView,
    options?: { skipInitialDocs?: boolean },
  ) => {
    setInBase(true);
    setBaseView(view);
    if (base.id !== selectedIdRef.current) {
      clearBaseCaches();
      setSelected(base);
      selectedIdRef.current = base.id;
      setCurrentFolder("");
      currentFolderRef.current = "";
      setDocTreeExpanded([KNOWLEDGE_DOC_TREE_ROOT]);
      void refreshBaseDetail(base.id);
      if (view === "docs" && !options?.skipInitialDocs) {
        void loadFolderPage(base.id, "");
      }
    }
  };

  const selectBase = (base: KnowledgeBase) => openBase(base, "docs");

  const openBaseGraph = (base: KnowledgeBase) => openBase(base, "graph");

  const leaveBase = () => {
    clearBaseCaches();
    setSelected(null);
    setInBase(false);
    setBaseView("docs");
    setCurrentFolder("");
  };

  const openCreate = () => {
    if (atBaseLimit) {
      message.warning(
        t("knowledgeBases.baseLimitReached", {
          count: limits.max_bases_per_owner,
        }),
      );
      return;
    }
    setPendingAvatarFile(null);
    baseForm.setFieldsValue({
      name: "",
      description: "",
      icon_name: "book-open",
      icon_url: "",
      max_documents: 100,
    });
    setDefaultOpenChecked(false);
    setBaseVisibility("owner");
    setBaseGroupIds([]);
    setBaseConfig(defaultKnowledgeBaseConfig());
    setEditingBaseId(null);
    setBaseDrawerOpen(true);
  };

  const openEdit = (base: KnowledgeBase) => {
    setPendingAvatarFile(null);
    baseForm.setFieldsValue({
      name: base.name,
      description: base.description,
      icon_name: base.icon_name || undefined,
      icon_url: base.icon_url || "",
      max_documents: base.max_documents,
    });
    setDefaultOpenChecked(base.default_open);
    setBaseVisibility(base.visibility ?? (base.shared ? "all" : "owner"));
    setBaseGroupIds(base.group_ids ?? []);
    setBaseConfig({
      ...defaultKnowledgeBaseConfig(),
      ...base.config,
      index: {
        ...defaultKnowledgeBaseConfig().index,
        ...base.config?.index,
      },
      query: {
        ...defaultKnowledgeBaseConfig().query,
        ...base.config?.query,
      },
    });
    setEditingBaseId(base.id);
    setBaseDrawerOpen(true);
  };

  const saveBase = async () => {
    const editingId = editingBaseId;
    let values: BaseFormValues;
    try {
      values = await baseForm.validateFields();
    } catch {
      return;
    }
    if (baseVisibility === "groups" && baseGroupIds.length === 0) {
      message.error(t("resourceVisibility.needGroup"));
      return;
    }
    const configError = validateKnowledgeBaseConfigClient(
      baseConfig,
      capability ?? undefined,
    );
    if (configError === "overlap") {
      message.error(t("knowledgeBases.chunkOverlapLimit"));
      return;
    }
    if (configError === "candidateK") {
      message.error(t("knowledgeBases.rerankCandidateKLimit"));
      return;
    }
    const avatarFile = pendingAvatarFile;
    const payload = {
      ...values,
      // Blob previews are local-only; upload runs after create/update.
      icon_url: avatarFile
        ? ""
        : values.icon_url?.startsWith("blob:")
        ? ""
        : values.icon_url?.trim() || "",
      default_open: defaultOpenChecked,
      shared: baseVisibility !== "owner",
      visibility: baseVisibility,
      group_ids: baseGroupIds,
      config: normalizeKnowledgeBaseConfig(baseConfig),
    };
    try {
      let next = editingId
        ? await knowledgeBasesApi.update(editingId, payload)
        : await knowledgeBasesApi.create(payload);
      // Close before follow-up refresh so a later load error cannot leave the drawer open.
      setBaseDrawerOpen(false);
      setEditingBaseId(null);
      setPendingAvatarFile(null);
      if (avatarFile) {
        try {
          const uploaded = await knowledgeBasesApi.uploadAvatar(
            next.id,
            avatarFile,
          );
          next = { ...next, icon_url: uploaded.icon_url };
        } catch {
          message.warning(t("knowledgeBases.avatarUploadLater"));
        }
      }
      message.success(
        t(editingId ? "knowledgeBases.updated" : "knowledgeBases.created"),
      );
      await loadBases();
      if (editingId) {
        if (selected?.id === next.id) {
          await refreshBaseDetail(next.id, { silent: true });
        }
      } else {
        openBase(next, "docs");
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.saveFailed"), t));
    }
  };

  const deleteBase = async (base: KnowledgeBase) => {
    const deletedId = base.id;
    const deletingSelected = deletedId === selected?.id;
    if (deletingSelected) {
      clearBaseCaches();
      setSelected(null);
      setInBase(false);
      setBaseView("docs");
    }
    try {
      await knowledgeBasesApi.delete(deletedId);
      const rows = await knowledgeBasesApi.list();
      setBases(rows);
      message.success(t("knowledgeBases.deleted"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.deleteFailed"), t),
      );
    }
  };

  const confirmDeleteBase = (base: KnowledgeBase) => {
    modal.confirm({
      title: t("knowledgeBases.deleteConfirm"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: () => deleteBase(base),
    });
  };

  const reindexBase = async (base: KnowledgeBase) => {
    try {
      const result = await knowledgeBasesApi.reindex(base.id);
      message.success(
        t("knowledgeBases.rebuildBaseSuccess", { count: result.enqueued }),
      );
      markBaseReindexStarted(base.id);
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.rebuildBaseFailed"), t),
      );
    }
  };

  const confirmReindexBase = (base: KnowledgeBase) => {
    modal.confirm({
      title: t("knowledgeBases.rebuildBaseConfirm"),
      okText: t("common.confirm"),
      cancelText: t("common.cancel"),
      onOk: () => reindexBase(base),
    });
  };

  const addBaseToChat = (base: KnowledgeBase) => {
    setPendingAttachKnowledgeBaseId(base.id);
    navigate("/chat", { state: { attachKnowledgeBaseId: base.id } });
  };

  const baseMenuItems = (base: KnowledgeBase): MenuProps["items"] => {
    const canManage = canManageKnowledgeBase(base, user);
    const items: MenuProps["items"] = [];
    if (usable) {
      items.push({
        key: "addToChat",
        icon: <MessageSquarePlus size={14} />,
        label: t("knowledgeBases.addToChat"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          addBaseToChat(base);
        },
      });
    }
    if (canManage) {
      if (items.length > 0) {
        items.push({ type: "divider" });
      }
      if (usable) {
        items.push({
          key: "rebuildBase",
          icon: <RefreshCw size={14} />,
          label: t("knowledgeBases.rebuildBase"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            confirmReindexBase(base);
          },
        });
      }
      items.push(
        {
          key: "edit",
          icon: <Pencil size={14} />,
          label: t("common.edit"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            openEdit(base);
          },
        },
        {
          key: "delete",
          icon: <Trash2 size={14} />,
          label: t("common.delete"),
          danger: true,
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            confirmDeleteBase(base);
          },
        },
      );
    }
    return items;
  };

  // A probe describes one model; drop it as soon as the draft points elsewhere.
  useEffect(() => {
    setOnnxProbe(null);
  }, [featureModel, featureBackend]);

  const runOnnxProbe = async () => {
    if (!featureModel) return;
    setOnnxProbing(true);
    try {
      setOnnxProbe(await knowledgeBasesApi.testOnnx(featureModel));
    } catch (error) {
      setOnnxProbe({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setOnnxProbing(false);
    }
  };

  const saveFeature = async (confirmed = false) => {
    if (!featureEnabledDraft) {
      setFeatureSaving(true);
      try {
        setCapability(await knowledgeBasesApi.setFeature({ enabled: false }));
        message.success(t("knowledgeBases.featureDisabled"));
      } catch (error) {
        message.error(
          apiErrorMessage(error, t("knowledgeBases.featureSaveFailed"), t),
        );
      } finally {
        setFeatureSaving(false);
      }
      return;
    }
    if (!featureModel || (featureBackend === "remote" && !featureProviderId)) {
      return;
    }
    if (
      ocrEnabledDraft &&
      ocrBackend === "remote" &&
      (!ocrProviderId || !ocrModel)
    ) {
      return;
    }
    if (rerankEnabledDraft && (!rerankProviderId || !rerankModel)) {
      return;
    }
    if (graphEnabledDraft && (!graphProviderId || !graphModel)) {
      return;
    }
    if (
      featureBackend === "onnx" &&
      !catalog.find((model) => model.id === featureModel)?.downloaded
    ) {
      message.warning(t("knowledgeBases.downloadNeedModel"));
      return;
    }
    if (
      !confirmed &&
      capability?.feature_enabled &&
      (capability.backend !== featureBackend ||
        capability.selected_model !== featureModel ||
        capability.provider_id !==
          (featureBackend === "remote" ? featureProviderId : "") ||
        capability.ocr?.enabled !== ocrEnabledDraft ||
        capability.ocr?.backend !== ocrBackend ||
        (ocrEnabledDraft &&
          ocrBackend === "remote" &&
          (capability.ocr?.model !== ocrModel ||
            capability.ocr?.provider_id !== ocrProviderId)))
    ) {
      modal.confirm({
        title: t("knowledgeBases.rebuildConfirmTitle"),
        content: t("knowledgeBases.rebuildConfirmDescription"),
        okText: t("common.confirm"),
        cancelText: t("common.cancel"),
        onOk: () => void saveFeature(true),
      });
      return;
    }
    setFeatureSaving(true);
    try {
      const next = await knowledgeBasesApi.setFeature({
        enabled: true,
        backend: featureBackend,
        model: featureModel,
        provider_id: featureBackend === "remote" ? featureProviderId : "",
        ocr_enabled: ocrEnabledDraft,
        ocr_backend: ocrBackend,
        ocr_model: ocrBackend === "remote" ? ocrModel : "rapidocr",
        ocr_provider_id: ocrBackend === "remote" ? ocrProviderId : "",
        rerank_enabled: rerankEnabledDraft,
        rerank_provider_id: rerankProviderId ?? "",
        rerank_model: rerankModel ?? "",
        graph_enabled: graphEnabledDraft,
        graph_provider_id: graphProviderId ?? "",
        graph_model: graphModel ?? "",
      });
      setCapability(next);
      capabilityRef.current = next;
      setCapabilityStatus("ready");
      capabilityStatusRef.current = "ready";
      browsingModeRef.current = resolveBrowsingMode(next, "ready");
      if (confirmed && selectedIdRef.current) {
        markBaseReindexStarted(selectedIdRef.current);
      }
      message.success(t("knowledgeBases.featureEnabled"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.featureSaveFailed"), t),
      );
    } finally {
      setFeatureSaving(false);
    }
  };

  const saveAdvancedSettings = async (settings: KnowledgeAdvancedSettings) => {
    setAdvancedSettingsSaving(true);
    try {
      const saved = await knowledgeBasesApi.setAdvancedSettings(settings);
      setCapability((current) =>
        current ? { ...current, ...saved } : current,
      );
      message.success(t("knowledgeBases.advancedSettingsSaved"));
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          t("knowledgeBases.advancedSettingsSaveFailed"),
          t,
        ),
      );
    } finally {
      setAdvancedSettingsSaving(false);
    }
  };

  const openSettings = () => {
    setSettingsTab("general");
    const selectedModel = capability?.selected_model || undefined;
    const selectedBackend = capability?.backend ?? "onnx";
    onnxExpandedRef.current = false;
    setOnnxExpanded(false);
    setFeatureEnabledDraft(Boolean(capability?.feature_enabled));
    setFeatureBackend(selectedBackend);
    setFeatureModel(selectedModel);
    setFeatureProviderId(capability?.provider_id || undefined);
    setOcrEnabledDraft(Boolean(capability?.ocr?.enabled));
    setOcrBackend(capability?.ocr?.backend ?? "onnx");
    setOcrModel(capability?.ocr?.model || "rapidocr");
    setOcrProviderId(capability?.ocr?.provider_id || undefined);
    setRerankEnabledDraft(Boolean(capability?.rerank?.enabled));
    setRerankProviderId(capability?.rerank?.provider_id || undefined);
    setRerankModel(capability?.rerank?.model || undefined);
    setGraphEnabledDraft(Boolean(capability?.graph?.enabled));
    setGraphProviderId(capability?.graph?.provider_id || undefined);
    setGraphModel(capability?.graph?.model || undefined);
    setFeatureModalOpen(true);
    void (async () => {
      const options = await loadEmbeddingOptions(false);
      const selectedInCatalog = Boolean(
        selectedModel &&
          options?.onnx.some((model) => model.id === selectedModel),
      );
      if (selectedBackend === "onnx" && selectedModel && !selectedInCatalog) {
        await loadEmbeddingOptions(true);
      }
    })();
    void loadOcrOptions();
    void loadRerankOptions();
    void loadGraphOptions();
    void knowledgeBasesApi.getOnnxDownloadStatus().then((state) => {
      if (state.status === "downloading" || state.status === "loading") {
        const modelId = state.model_name;
        setOnnxDownloading(true);
        setDownloadProgressModel(modelId);
        setDownloadProgressOpen(true);
        applyOnnxDownloadProgress(modelId, state.status, state.progress);
        watchOnnxDownloadStatus(modelId);
      }
    });
  };

  const startOnnxDownload = async (modelId: string) => {
    const selected = catalog.find((model) => model.id === modelId);
    const size = formatSizeGb(selected?.size_gb);
    modal.confirm({
      title: t("models.localDownloadConfirmTitle"),
      content: t("models.localDownloadConfirmOnnx", {
        name: modelId,
        size: size || t("knowledgeBases.sizeUnknown"),
      }),
      okText: t("knowledgeBases.downloadModel"),
      cancelText: t("common.cancel"),
      // Return void so antd closes this confirm immediately. An async onOk
      // stays open (OK button loading) until downloadOnnx settles, and
      // modal.confirm is pinned at z-index 2000, above the progress dialog.
      onOk: () => {
        setOnnxDownloading(true);
        setDownloadProgressModel(modelId);
        setDownloadProgress(0);
        setDownloadProgressLabel(t("models.localDownloadPreparing"));
        setDownloadProgressOpen(true);
        void knowledgeBasesApi.downloadOnnx(modelId).then(
          () => {
            watchOnnxDownloadStatus(modelId);
          },
          (error: unknown) => {
            setOnnxDownloading(false);
            setDownloadProgressOpen(false);
            message.error(
              apiErrorMessage(error, t("models.onnxDownloadFailed"), t),
            );
          },
        );
      },
    });
  };

  const dismissDownloadProgressToBackground = () => {
    setDownloadProgressOpen(false);
    message.info(t("models.localDownloadBackground"));
  };

  const upsertReturnedDocument = useCallback(
    (kbId: string, folder: string, row: KnowledgeDocument) => {
      if (selectedIdRef.current !== kbId) return;
      const normalizedFolder = normalizeKnowledgePath(folder);
      if (browsingModeRef.current === "legacy") {
        setLegacyDocuments((prev) => upsertDocumentInItems(prev, row));
      } else {
        setFolderPages((prev) => {
          const existing = prev[normalizedFolder];
          if (!existing || !existing.loaded) return prev;
          return {
            ...prev,
            [normalizedFolder]: {
              ...existing,
              items: upsertDocumentInItems(existing.items, row),
            },
          };
        });
      }
      if (
        !row.is_dir &&
        (row.status === "pending" || row.status === "processing")
      ) {
        trackedPendingIdsRef.current.add(row.id);
        setPollSyncTick((tick) => tick + 1);
      }
    },
    [],
  );

  const uploadDocuments = async (files: FileList | File[] | null) => {
    if (!selected || !files || !usable || isAtDocumentLimit) return;
    if (uploadInFlightRef.current) return;
    // Pin the initial base and folder for the entire batch even if the user navigates away.
    const baseId = selected.id;
    const targetFolder = currentFolderRef.current;
    const remaining =
      documentCap === null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, documentCap - fileCount);
    const incoming = Array.from(files);
    const matched = incoming.filter((file) =>
      fileMatchesAccept(file, supportedDocumentTypes),
    );
    const skippedType = incoming.length - matched.length;
    if (skippedType > 0) {
      message.warning(
        t("knowledgeBases.dropUploadUnsupported", { count: skippedType }),
      );
    }
    const chosen = matched.slice(0, remaining);
    if (chosen.length === 0) return;
    if (documentCap !== null && matched.length > remaining) {
      message.warning(
        t("knowledgeBases.documentLimitReached", {
          count: documentCap,
        }),
      );
    }
    const oversized = chosen.filter(
      (file) => file.size > limits.max_document_bytes,
    );
    if (oversized.length > 0) {
      message.error(
        t("knowledgeBases.documentTooLarge", {
          sizeMb: Math.round(limits.max_document_bytes / (1024 * 1024)),
        }),
      );
      if (uploadRef.current) uploadRef.current.value = "";
      return;
    }
    uploadInFlightRef.current = true;
    let uploadedCount = 0;
    try {
      for (const [index, file] of chosen.entries()) {
        setUploadState({
          baseId,
          filename: file.name,
          index: index + 1,
          total: chosen.length,
          percent: 0,
        });
        const created = await knowledgeBasesApi.uploadDocument(
          baseId,
          file,
          joinKnowledgePath(targetFolder, file.name),
          (percent) =>
            setUploadState((current) =>
              current &&
              current.baseId === baseId &&
              current.filename === file.name
                ? { ...current, percent }
                : current,
            ),
        );
        uploadedCount += 1;
        // Apply returned row directly and queue pending/processing for status polling.
        upsertReturnedDocument(baseId, targetFolder, created);
        if (selectedIdRef.current === baseId) {
          setSelected((current) =>
            current && current.id === baseId
              ? { ...current, doc_count: current.doc_count + 1 }
              : current,
          );
        }
      }
      message.success(t("knowledgeBases.uploaded"));
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.uploadFailed"), t),
      );
    } finally {
      uploadInFlightRef.current = false;
      setUploadState((current) =>
        current?.baseId === baseId ? null : current,
      );
      if (uploadRef.current) uploadRef.current.value = "";
      if (uploadedCount > 0) {
        invalidatePreviewNavigation();
        if (selectedIdRef.current === baseId) {
          // Calibrate affected directory and base count exactly once after the batch.
          await Promise.all([
            loadFolderPage(baseId, targetFolder, { silent: true }),
            refreshBaseDetail(baseId, { silent: true }),
            loadBases(),
          ]);
        } else {
          await loadBases();
        }
      }
    }
  };

  const uploadingThisBase = uploadState?.baseId === selected?.id;
  const uploadBusy = uploadState !== null;
  const canDropUpload =
    canWriteSelected && usable && !isAtDocumentLimit && !uploadBusy;

  const resetDragActive = () => {
    dragDepthRef.current = 0;
    setDragActive(false);
  };

  const handleDocsDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!canDropUpload) return;
    if (![...event.dataTransfer.types].includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDocsDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!canDropUpload && !dragActive) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDocsDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!canDropUpload) return;
    if (![...event.dataTransfer.types].includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDocsDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    resetDragActive();
    if (!canDropUpload) return;
    void uploadDocuments(event.dataTransfer.files);
  };

  const createFolder = async () => {
    if (!selected) return;
    const baseId = selected.id;
    const targetFolder = currentFolderRef.current;
    const name = folderName.trim();
    if (!name) return;
    try {
      const created = await knowledgeBasesApi.createFolder(
        baseId,
        joinKnowledgePath(targetFolder, name),
      );
      setFolderModalOpen(false);
      setFolderName("");
      upsertReturnedDocument(baseId, targetFolder, created);
      setFolderPages((prev) => invalidateFolderCache(prev, [targetFolder]));
      setTreeFolderPages((prev) => invalidateFolderCache(prev, [targetFolder]));
      if (selectedIdRef.current === baseId) {
        await loadFolderPage(baseId, targetFolder, { silent: true });
      }
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.createFolderFailed"), t),
      );
    }
  };

  const addWebPage = async (action: "preview" | "add" = "add") => {
    if (!selected || webAction) return;
    const baseId = selected.id;
    const targetFolder = currentFolderRef.current;
    const url = webUrl.trim();
    if (!url) return;
    setWebAction(action);
    try {
      if (action === "preview") {
        const preview = await knowledgeBasesApi.previewWebPage(baseId, url);
        if (selectedIdRef.current === baseId) setWebPreview(preview);
        return;
      }
      const created = await knowledgeBasesApi.addWebPage(baseId, {
        preview_hash: webPreview?.preview_hash,
        url,
        ...(targetFolder ? { path: targetFolder } : {}),
      });
      message.success(t("knowledgeBases.addWebPageSuccess"));
      setWebModalOpen(false);
      setWebUrl("");
      invalidatePreviewNavigation();
      upsertReturnedDocument(baseId, targetFolder, created);
      if (selectedIdRef.current === baseId) {
        setFolderPages((prev) => invalidateFolderCache(prev, [targetFolder]));
        await Promise.all([
          loadFolderPage(baseId, targetFolder, { silent: true }),
          refreshBaseDetail(baseId, { silent: true }),
          loadBases(),
        ]);
      } else {
        await loadBases();
      }
    } catch (error) {
      setWebPreview(null);
      message.error(
        apiErrorMessage(error, t("knowledgeBases.addWebPageFailed"), t),
      );
    } finally {
      setWebAction(null);
    }
  };

  const refetchWebPage = async (documentId: string) => {
    if (!selected || refreshingPage) return;
    const baseId = selected.id;
    const targetFolder = currentFolderRef.current;
    setRefreshingPage(documentId);
    const done = message.loading(t("knowledgeBases.refetchWebPagePending"), 0);
    try {
      const returned = await knowledgeBasesApi.refetchWebPage(
        baseId,
        documentId,
      );
      message.success(
        t(
          returned.changed
            ? "knowledgeBases.refetchWebPageSuccess"
            : "knowledgeBases.refetchWebPageUnchanged",
        ),
      );
      if (selectedIdRef.current === baseId) {
        if (returned.changed) {
          // Explicit same-second invalidation before polling / excerpt refresh.
          invalidateExcerpts([documentId]);
        }
        upsertReturnedDocument(baseId, targetFolder, returned);
      }
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.refetchWebPageFailed"), t),
      );
    } finally {
      done();
      setRefreshingPage(null);
    }
  };

  const openRenameFolder = (document: KnowledgeDocument) => {
    setRenameTarget(document);
    setRenameName(knowledgeBasename(document.path || document.filename));
    setRenameModalOpen(true);
  };

  const openRenameFile = (document: KnowledgeDocument) => {
    const current = knowledgeBasename(document.path || document.filename);
    setRenameTarget(document);
    setRenameName(knowledgeFileNameParts(current).stem);
    setRenameModalOpen(true);
  };

  const renameEntry = async () => {
    if (!selected || !renameTarget) return;
    const baseId = selected.id;
    const target = renameTarget;
    const trimmed = renameName.trim();
    if (!trimmed) return;
    const current = knowledgeBasename(target.path || target.filename);
    const next = target.is_dir
      ? trimmed
      : `${trimmed}${knowledgeFileNameParts(current).suffix}`;
    if (next === current) {
      setRenameModalOpen(false);
      return;
    }
    const renamingFile = !target.is_dir;
    try {
      await knowledgeBasesApi.renameDocument(baseId, target.id, next);
      setRenameModalOpen(false);
      setRenameTarget(null);
      setRenameName("");
      if (previewDocId === target.id) setPreviewFilename(next);
      invalidatePreviewNavigation();

      const oldPath = knowledgeDocumentPath(target);
      const inv = computeMutationInvalidation({
        oldPath,
        isDir: Boolean(target.is_dir),
        newName: next,
        sameBase: true,
      });
      setFolderPages((prev) =>
        invalidateFolderCache(prev, inv.sourceFolders, inv.sourceSubtrees),
      );
      setTreeFolderPages((prev) =>
        invalidateFolderCache(prev, inv.sourceFolders, inv.sourceSubtrees),
      );
      const activeFolder = currentFolderRef.current;
      let nextActiveFolder = activeFolder;
      if (target.is_dir && oldPath) {
        const parent = inv.sourceFolders[0] ?? "";
        const renamedPath = joinKnowledgePath(parent, next);
        if (activeFolder === oldPath) {
          nextActiveFolder = renamedPath;
          setCurrentFolder(renamedPath);
        } else if (activeFolder.startsWith(`${oldPath}/`)) {
          nextActiveFolder = `${renamedPath}${activeFolder.slice(
            oldPath.length,
          )}`;
          setCurrentFolder(nextActiveFolder);
        }
      }
      if (selectedIdRef.current === baseId) {
        await loadFolderPage(baseId, nextActiveFolder, { silent: true });
      }
      message.success(
        t(
          renamingFile
            ? "knowledgeBases.renameFileSuccess"
            : "knowledgeBases.renameFolderSuccess",
        ),
      );
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          t(
            renamingFile
              ? "knowledgeBases.renameFileFailed"
              : "knowledgeBases.renameFolderFailed",
          ),
          t,
        ),
      );
    }
  };

  const openMoveEntry = (document: KnowledgeDocument) => {
    setMoveTarget(document);
  };

  const moveEntry = async (destination: { kbId: string; path: string }) => {
    if (!selected || !moveTarget) return;
    const baseId = selected.id;
    const target = moveTarget;
    if (!moveBases.some((base) => base.id === destination.kbId)) {
      message.error(t("knowledgeBases.moveFailed"));
      return;
    }
    if (
      destination.kbId === baseId &&
      !canMoveKnowledgeEntryTo(target, destination.path)
    ) {
      message.error(t("knowledgeBases.moveFailed"));
      return;
    }
    setMoving(true);
    try {
      await knowledgeBasesApi.moveDocument(
        baseId,
        target.id,
        destination.path,
        destination.kbId,
      );
      setMoveTarget(null);
      invalidatePreviewNavigation();

      const oldPath = knowledgeDocumentPath(target);
      const sameBase = destination.kbId === baseId;
      const inv = computeMutationInvalidation({
        oldPath,
        isDir: Boolean(target.is_dir),
        targetFolder: destination.path,
        sameBase,
      });
      setFolderPages((prev) =>
        invalidateFolderCache(prev, inv.sourceFolders, inv.sourceSubtrees),
      );
      setTreeFolderPages((prev) =>
        invalidateFolderCache(prev, inv.sourceFolders, inv.sourceSubtrees),
      );

      let nextActiveFolder = currentFolderRef.current;
      if (
        target.is_dir &&
        oldPath &&
        (nextActiveFolder === oldPath ||
          nextActiveFolder.startsWith(`${oldPath}/`))
      ) {
        nextActiveFolder = inv.sourceFolders[0] ?? "";
        setCurrentFolder(nextActiveFolder);
      }

      if (!sameBase) {
        trackedPendingIdsRef.current.delete(target.id);
        invalidateExcerpts([target.id]);
      }

      const destBase = bases.find((base) => base.id === destination.kbId);
      if (selectedIdRef.current === baseId) {
        if (!sameBase) {
          await Promise.all([
            loadFolderPage(baseId, nextActiveFolder, { silent: true }),
            refreshBaseDetail(baseId, { silent: true }),
            loadBases(),
          ]);
        } else {
          await loadFolderPage(baseId, nextActiveFolder, { silent: true });
        }
      } else if (!sameBase) {
        await loadBases();
      }

      if (destBase && destBase.id !== baseId) {
        message.success(
          t("knowledgeBases.moveSuccessTo", { name: destBase.name }),
        );
      } else {
        message.success(t("knowledgeBases.moveSuccess"));
      }
    } catch (error) {
      if (isForbiddenApiError(error)) {
        handleBaseForbidden(baseId);
      }
      message.error(apiErrorMessage(error, t("knowledgeBases.moveFailed"), t));
    } finally {
      setMoving(false);
    }
  };

  const deleteDocument = async (document: KnowledgeDocument) => {
    if (!selected) return;
    const baseId = selected.id;
    try {
      await knowledgeBasesApi.deleteDocument(baseId, document.id);
      trackedPendingIdsRef.current.delete(document.id);
      invalidateExcerpts([document.id]);
      invalidatePreviewNavigation();

      const oldPath = knowledgeDocumentPath(document);
      const inv = computeMutationInvalidation({
        oldPath,
        isDir: Boolean(document.is_dir),
        sameBase: true,
      });
      if (browsingModeRef.current === "legacy") {
        setLegacyDocuments((prev) =>
          removeDocumentFromItems(prev, document.id),
        );
      } else {
        setFolderPages((prev) =>
          invalidateFolderCache(prev, inv.sourceFolders, inv.sourceSubtrees),
        );
        setTreeFolderPages((prev) =>
          invalidateFolderCache(prev, inv.sourceFolders, inv.sourceSubtrees),
        );
      }

      let nextActiveFolder = currentFolderRef.current;
      if (
        document.is_dir &&
        oldPath &&
        (nextActiveFolder === oldPath ||
          nextActiveFolder.startsWith(`${oldPath}/`))
      ) {
        nextActiveFolder = inv.sourceFolders[0] ?? "";
        setCurrentFolder(nextActiveFolder);
      }

      if (selectedIdRef.current === baseId) {
        await Promise.all([
          loadFolderPage(baseId, nextActiveFolder, { silent: true }),
          refreshBaseDetail(baseId, { silent: true }),
          loadBases(),
        ]);
      } else {
        await loadBases();
      }
    } catch (error) {
      if (isForbiddenApiError(error)) {
        handleBaseForbidden(baseId);
      }
      message.error(
        apiErrorMessage(error, t("knowledgeBases.deleteFailed"), t),
      );
    }
  };

  const rebuildDocument = async (documentId: string) => {
    if (!selected) return;
    const baseId = selected.id;
    const targetFolder = currentFolderRef.current;
    try {
      const updated = await knowledgeBasesApi.reindexDocument(
        baseId,
        documentId,
      );
      message.success(t("knowledgeBases.rebuildDocumentSuccess"));
      invalidateExcerpts([documentId]);
      upsertReturnedDocument(baseId, targetFolder, updated);
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.rebuildDocumentFailed"), t),
      );
    }
  };

  const loadDocumentChunks = async (kbId: string, documentId: string) => {
    const request = ++chunkRequestRef.current;
    setChunkLoading(true);
    setChunkError(null);
    try {
      const body = await knowledgeBasesApi.listDocumentChunks(kbId, documentId);
      if (chunkRequestRef.current !== request) return;
      setChunkData(body);
    } catch (error) {
      if (chunkRequestRef.current !== request) return;
      setChunkData(null);
      setChunkError(
        apiErrorMessage(error, t("knowledgeBases.chunksFailed"), t),
      );
    } finally {
      if (chunkRequestRef.current === request) setChunkLoading(false);
    }
  };

  const ensurePreviewNavigation = useCallback(
    async (kbId: string) => {
      if (browsingModeRef.current !== "v2") return;
      if (previewNavLoadedBaseRef.current === kbId) return;
      const baseGen = baseGenerationRef.current;
      previewNavAbortRef.current?.abort();
      const controller = new AbortController();
      previewNavAbortRef.current = controller;
      try {
        const items = await knowledgeBasesApi.listDocumentNavigation(kbId, {
          signal: controller.signal,
        });
        if (
          baseGenerationRef.current !== baseGen ||
          selectedIdRef.current !== kbId
        ) {
          return;
        }
        previewNavLoadedBaseRef.current = kbId;
        setPreviewNavItems(items);
      } catch (error) {
        if (isAbortError(error) || baseGenerationRef.current !== baseGen) {
          return;
        }
        if (isForbiddenApiError(error)) {
          handleBaseForbidden(kbId);
          return;
        }
        // Navigation failure must never block or close the current preview.
        setPreviewNavItems([]);
      } finally {
        if (previewNavAbortRef.current === controller) {
          previewNavAbortRef.current = null;
        }
      }
    },
    [handleBaseForbidden],
  );

  const findCachedDocumentById = useCallback(
    (docId: string): KnowledgeDocument | undefined => {
      if (browsingModeRef.current === "legacy") {
        return legacyDocumentsRef.current.find((row) => row.id === docId);
      }
      for (const page of Object.values(folderPagesRef.current)) {
        const hit = page.items.find((row) => row.id === docId);
        if (hit) return hit;
      }
      return undefined;
    },
    [],
  );

  const openDocumentPreview = async (
    document: KnowledgeDocument,
    mode: "file" | "chunks" = "file",
    explicitKbId?: string,
  ) => {
    const kbId = explicitKbId ?? selectedIdRef.current;
    if (!kbId || document.is_dir) return;
    const filePreview = canPreviewKnowledgeDocument(document);
    const chunkPreview = (document.chunk_count ?? 0) > 0;
    if (mode === "file" && !filePreview) return;
    if (!filePreview && !chunkPreview) return;
    const rich = canRichPreviewKnowledgeDocument(document);
    const kind = rich ? getDocKind(document.filename) : null;
    const asMarkdown = isKnowledgeMarkdownDocument(document);
    previewTextAbortRef.current?.abort();
    const abort = new AbortController();
    previewTextAbortRef.current = abort;
    previewBaseIdRef.current = kbId;
    setPreviewOpen(true);
    setPreviewFilename(document.filename);
    setPreviewKind(kind);
    setPreviewDocId(document.id);
    setPreviewHasOriginal(canDownloadKnowledgeOriginal(document));
    setPreviewAsMarkdown(asMarkdown);
    setPreviewText("");
    setMdOutlineOpen(true);
    setMdActiveOutlineIndex(0);
    setMdFindOpen(false);
    setMdFindQuery("");
    setMdFindIndex(0);
    setMdFindHitCount(0);
    setPreviewFileAvailable(filePreview);
    setPreviewMode(filePreview ? mode : "chunks");
    setChunkData(null);
    setChunkError(null);
    // Fetch whole-base lightweight navigation asynchronously ONLY after opening preview.
    void ensurePreviewNavigation(kbId);
    if (mode === "chunks" || !filePreview) {
      void loadDocumentChunks(kbId, document.id);
    }
    if (!filePreview) {
      setPreviewLoading(false);
      setPreviewText("");
      return;
    }
    if (kind) {
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    try {
      // Prefer raw UTF-8 for editable text so markdown preview matches the file.
      if (asMarkdown || isEditableKnowledgeDocument(document)) {
        const payload = await knowledgeBasesApi.getTextDocument(
          kbId,
          document.id,
        );
        if (abort.signal.aborted) return;
        setPreviewFilename(payload.filename);
        setPreviewText(
          payload.text.trim() ? payload.text : t("knowledgeBases.previewEmpty"),
        );
      } else {
        const preview = await knowledgeBasesApi.previewDocument(
          kbId,
          document.id,
        );
        if (abort.signal.aborted) return;
        setPreviewFilename(preview.filename);
        setPreviewText(
          preview.text.trim() ? preview.text : t("knowledgeBases.previewEmpty"),
        );
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      setPreviewOpen(false);
      message.error(
        apiErrorMessage(error, t("knowledgeBases.previewFailed"), t),
      );
    } finally {
      if (!abort.signal.aborted) setPreviewLoading(false);
    }
  };

  const openPreviewByNavIndex = async (targetIndex: number) => {
    const kbId = previewBaseIdRef.current ?? selectedIdRef.current;
    const targetNav = previewableDocs[targetIndex];
    if (!kbId || !targetNav) return;
    const seq = ++previewSwitchSeqRef.current;
    const cached = findCachedDocumentById(targetNav.id);
    if (cached) {
      void openDocumentPreview(cached, "file", kbId);
      return;
    }
    if (browsingModeRef.current !== "v2") return;
    const baseGen = baseGenerationRef.current;
    setPreviewLoading(true);
    try {
      const rows = await knowledgeBasesApi.batchDocuments(kbId, {
        ids: [targetNav.id],
        view: "metadata",
      });
      if (
        previewSwitchSeqRef.current !== seq ||
        baseGenerationRef.current !== baseGen
      ) {
        return;
      }
      const full = rows.find((row) => row.id === targetNav.id && !row.is_dir);
      if (!full) {
        setPreviewLoading(false);
        message.error(t("knowledgeBases.previewFailed"));
        return;
      }
      void openDocumentPreview(full, "file", kbId);
    } catch (error) {
      if (previewSwitchSeqRef.current !== seq) return;
      setPreviewLoading(false);
      if (isForbiddenApiError(error)) {
        handleBaseForbidden(kbId);
      }
      message.error(
        apiErrorMessage(error, t("knowledgeBases.previewFailed"), t),
      );
    }
  };

  const downloadDocumentOriginal = async (
    documentId: string,
    filename: string,
  ) => {
    if (!selected) return;
    try {
      const blob = await knowledgeBasesApi.fetchDocumentFile(
        selected.id,
        documentId,
        "attachment",
      );
      await saveBlobAsFile(blob, filename || "download");
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.downloadOriginalFailed"), t),
      );
    }
  };

  // Depend on selected.id (not the whole selected object). Silent status
  // updates preserve preview stability for slow Office parsers.
  const selectedId = selected?.id;
  const fetchPreviewBlob = useCallback(
    async (
      onProgress?: (loaded: number, total: number) => void,
      signal?: AbortSignal,
    ) => {
      if (!selectedId || !previewDocId) {
        throw new Error("missing knowledge document preview target");
      }
      return knowledgeBasesApi.fetchDocumentFile(
        selectedId,
        previewDocId,
        "inline",
        onProgress,
        signal,
      );
    },
    [selectedId, previewDocId],
  );

  useEffect(() => {
    const kb = searchParams.get("kb");
    const doc = searchParams.get("doc");
    if (!kb || !doc) return;
    const key = `${kb}:${doc}`;
    if (deepLinkConsumedRef.current === key) return;
    if (bases.length === 0) return;
    if (browsingMode === "unknown") return;

    const clearDeepLinkParams = () => {
      const next = new URLSearchParams(searchParams);
      next.delete("kb");
      next.delete("doc");
      setSearchParams(next, { replace: true });
    };

    const base = bases.find((row) => row.id === kb);
    if (!base) {
      deepLinkConsumedRef.current = key;
      message.error(t("chat.citationDeepLinkFailed"));
      clearDeepLinkParams();
      return;
    }

    if (browsingMode === "failed") {
      deepLinkConsumedRef.current = key;
      message.error(t("chat.citationDeepLinkFailed"));
      clearDeepLinkParams();
      return;
    }

    if (browsingMode === "v2") {
      deepLinkConsumedRef.current = key;
      deepLinkResolvingRef.current = true;
      if (selectedIdRef.current !== kb) {
        openBase(base, "docs", { skipInitialDocs: true });
      } else {
        setInBase(true);
        setBaseView("docs");
      }
      const baseGen = baseGenerationRef.current;
      const followV2DeepLink = async () => {
        try {
          const cached = findCachedDocumentById(doc);
          let target = cached && !cached.is_dir ? cached : undefined;
          if (!target) {
            const rows = await knowledgeBasesApi.batchDocuments(kb, {
              ids: [doc],
              view: "metadata",
            });
            if (baseGenerationRef.current !== baseGen) return;
            target = rows.find((row) => row.id === doc && !row.is_dir);
          }
          if (!target) {
            message.error(t("chat.citationDeepLinkFailed"));
            if (selectedIdRef.current === kb) {
              deepLinkResolvingRef.current = false;
              void loadFolderPage(kb, "");
            }
            return;
          }
          const folder = knowledgeCitationDirectory(
            target.path || target.filename,
          );
          deepLinkResolvingRef.current = false;
          setCurrentFolder(folder);
          currentFolderRef.current = folder;
          void loadFolderPage(kb, folder);
          void openDocumentPreview(target, "file", kb);
        } catch (error) {
          if (baseGenerationRef.current !== baseGen) return;
          if (isForbiddenApiError(error)) {
            handleBaseForbidden(kb);
          }
          message.error(t("chat.citationDeepLinkFailed"));
        } finally {
          deepLinkResolvingRef.current = false;
          clearDeepLinkParams();
        }
      };
      void followV2DeepLink();
      return;
    }

    // Legacy mode deep link: uses full-base document list.
    if (selected?.id !== kb) {
      selectBase(base);
      return;
    }

    if (detailLoading || !legacyLoadedRef.current) return;

    const resolved = resolveKnowledgeDeepLink({
      kb,
      doc,
      bases,
      documents: legacyDocuments,
    });
    if (!resolved) {
      deepLinkConsumedRef.current = key;
      message.error(t("chat.citationDeepLinkFailed"));
      clearDeepLinkParams();
      return;
    }

    deepLinkConsumedRef.current = key;
    setCurrentFolder(resolved.folder);
    const full = legacyDocuments.find((row) => row.id === resolved.document.id);
    if (full) {
      void openDocumentPreview(full, "file", kb);
    }
    clearDeepLinkParams();
    // openBase / openDocumentPreview are stable-enough for this one-shot deep link.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deep-link one-shot
  }, [
    bases,
    browsingMode,
    detailLoading,
    legacyDocuments,
    message,
    searchParams,
    selected?.id,
    setSearchParams,
    t,
  ]);

  const openCreateTextDocument = () => {
    setTextEditorMode("create");
    setTextEditorDocId(null);
    setTextEditorName("");
    setTextEditorFormat("md");
    setTextEditorContent("");
    setTextEditorLoading(false);
    setTextEditorOpen(true);
  };

  const openEditTextDocument = async (document: KnowledgeDocument) => {
    if (!selected) return;
    setTextEditorMode("edit");
    setTextEditorDocId(document.id);
    setTextEditorName(document.filename);
    setTextEditorFormat(
      document.filename.toLowerCase().endsWith(".txt") ||
        document.content_type === "text/plain"
        ? "txt"
        : "md",
    );
    setTextEditorContent("");
    setTextEditorOpen(true);
    setTextEditorLoading(true);
    try {
      const payload = await knowledgeBasesApi.getTextDocument(
        selected.id,
        document.id,
      );
      setTextEditorContent(payload.text);
      setTextEditorName(payload.filename);
      setTextEditorFormat(
        payload.content_type === "text/plain" ||
          payload.filename.toLowerCase().endsWith(".txt")
          ? "txt"
          : "md",
      );
    } catch (error) {
      setTextEditorOpen(false);
      message.error(
        apiErrorMessage(error, t("knowledgeBases.editDocumentFailed"), t),
      );
    } finally {
      setTextEditorLoading(false);
    }
  };

  const saveTextDocument = async (values: {
    name: string;
    format: TextDocumentFormat;
    content: string;
  }) => {
    if (!selected) return;
    const baseId = selected.id;
    const targetFolder = currentFolderRef.current;
    setTextEditorSaving(true);
    try {
      if (textEditorMode === "create") {
        const created = await knowledgeBasesApi.createTextDocument(baseId, {
          name: values.name,
          format: values.format,
          content: values.content,
          path: targetFolder || undefined,
        });
        message.success(t("knowledgeBases.createFileSuccess"));
        setTextEditorOpen(false);
        invalidatePreviewNavigation();
        upsertReturnedDocument(baseId, targetFolder, created);
        if (selectedIdRef.current === baseId) {
          setFolderPages((prev) => invalidateFolderCache(prev, [targetFolder]));
          await Promise.all([
            loadFolderPage(baseId, targetFolder, { silent: true }),
            refreshBaseDetail(baseId, { silent: true }),
            loadBases(),
          ]);
        } else {
          await loadBases();
        }
      } else if (textEditorDocId) {
        const updated = await knowledgeBasesApi.updateTextDocument(
          baseId,
          textEditorDocId,
          values.content,
        );
        message.success(t("knowledgeBases.editDocumentSuccess"));
        setTextEditorOpen(false);
        invalidateExcerpts([textEditorDocId]);
        upsertReturnedDocument(baseId, targetFolder, updated);
      }
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          textEditorMode === "create"
            ? t("knowledgeBases.createFileFailed")
            : t("knowledgeBases.editDocumentFailed"),
          t,
        ),
      );
    } finally {
      setTextEditorSaving(false);
    }
  };

  const documentMenuItems = (
    document: KnowledgeDocument,
  ): MenuProps["items"] => {
    const sourceItems: MenuProps["items"] = [];
    if (!document.is_dir && document.source_url?.startsWith("https://")) {
      const sourceUrl = document.source_url;
      sourceItems.push({
        key: "source",
        icon: <ExternalLink size={14} />,
        label: t("knowledgeBases.openSourcePage"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          window.open(sourceUrl, "_blank", "noopener,noreferrer");
        },
      });
    }
    if (!canWriteSelected) return sourceItems;
    const confirmDelete = () => {
      modal.confirm({
        title: document.is_dir
          ? t("knowledgeBases.deleteFolderConfirm")
          : t("knowledgeBases.deleteDocumentConfirm"),
        okText: t("common.delete"),
        cancelText: t("common.cancel"),
        okButtonProps: { danger: true },
        onOk: () => deleteDocument(document),
      });
    };
    const items: MenuProps["items"] = [
      {
        key: "rename",
        icon: <PencilLine size={14} />,
        label: document.is_dir
          ? t("knowledgeBases.renameFolder")
          : t("knowledgeBases.renameFile"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          if (document.is_dir) openRenameFolder(document);
          else openRenameFile(document);
        },
      },
    ];
    if (!document.is_dir) {
      items.push({
        key: "rebuild",
        icon: <RefreshCw size={14} />,
        label: t("knowledgeBases.rebuildDocument"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          modal.confirm({
            title: t("knowledgeBases.rebuildDocumentConfirm"),
            okText: t("common.confirm"),
            cancelText: t("common.cancel"),
            onOk: () => rebuildDocument(document.id),
          });
        },
      });
    }
    if (sourceItems.length) {
      items.push(
        {
          key: "refetch",
          disabled:
            !!refreshingPage || !["ready", "failed"].includes(document.status),
          icon: <Globe size={14} />,
          label: t("knowledgeBases.refetchWebPage"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            void refetchWebPage(document.id);
          },
        },
        ...sourceItems,
      );
    }
    items.push(
      {
        key: "move",
        icon: <FolderInput size={14} />,
        label: t("knowledgeBases.moveEntry"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          void openMoveEntry(document);
        },
      },
      { type: "divider" },
      {
        key: "delete",
        danger: true,
        icon: <Trash2 size={14} />,
        label: t("common.delete"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          confirmDelete();
        },
      },
    );
    return items;
  };

  const renderDocumentMenu = (document: KnowledgeDocument) => {
    const items = documentMenuItems(document);
    if (!items?.length) return null;
    return (
      <Dropdown menu={{ items }} trigger={["click"]} placement="bottomRight">
        <OctopCardMoreBtn
          aria-label={t("common.more")}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal size={15} />
        </OctopCardMoreBtn>
      </Dropdown>
    );
  };

  const renderDocumentQuickActions = (
    document: KnowledgeDocument,
    slot: "start" | "end" | "all" = "all",
  ) => {
    const canPreview = canPreviewKnowledgeDocument(document);
    const canDownload = canDownloadKnowledgeOriginal(document);
    const canEdit =
      canWriteSelected &&
      !document.is_dir &&
      isEditableKnowledgeDocument(document);
    if (document.is_dir) {
      if (slot === "end") return null;
      return (
        <OctopCardChip
          onClick={(event) => {
            event.stopPropagation();
            navigateToFolder(document.path || document.filename);
          }}
        >
          <Folder size={12} />
          {t("knowledgeBases.openFolder")}
        </OctopCardChip>
      );
    }
    const preview =
      slot === "end" ? null : (
        <Tooltip
          title={
            canPreview ? undefined : t("knowledgeBases.previewUnsupported")
          }
        >
          <span>
            <OctopCardChip
              disabled={!canPreview}
              onClick={(event) => {
                event.stopPropagation();
                if (canPreview) void openDocumentPreview(document);
              }}
            >
              <Eye size={12} />
              {t("knowledgeBases.previewDocument")}
            </OctopCardChip>
          </span>
        </Tooltip>
      );
    const download =
      slot === "end" || !canDownload ? null : (
        <OctopCardChip
          onClick={(event) => {
            event.stopPropagation();
            void downloadDocumentOriginal(document.id, document.filename);
          }}
        >
          <Download size={12} />
          {t("knowledgeBases.downloadOriginal")}
        </OctopCardChip>
      );
    const edit =
      slot === "start" || !canEdit ? null : (
        <OctopCardChip
          onClick={(event) => {
            event.stopPropagation();
            void openEditTextDocument(document);
          }}
        >
          <Pencil size={12} />
          {t("knowledgeBases.editDocument")}
        </OctopCardChip>
      );
    return (
      <>
        {preview}
        {download}
        {edit}
      </>
    );
  };

  const renderEntryName = (
    document: KnowledgeDocument,
    nameClass?: string,
    options?: { extension?: boolean; rename?: boolean },
  ) => {
    const showExtension = options?.extension !== false;
    const showRename = options?.rename !== false;
    const name = knowledgeBasename(document.path || document.filename);
    const ext =
      showExtension && !document.is_dir ? fileExtensionLabel(name) : "";
    return (
      <>
        <span className="group/filename inline-flex max-w-full min-w-0 flex-[0_1_auto] items-center gap-0.5">
          <span
            className={cn(
              "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap",
              nameClass,
            )}
            title={document.path || name}
          >
            {name}
          </span>
          {showRename && canWriteSelected && !document.is_dir ? (
            <Tooltip title={t("knowledgeBases.renameFile")}>
              <button
                type="button"
                className="m-0 inline-flex size-[18px] flex-none cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-muted hover:text-primary [@media(hover:hover)_and_(pointer:fine)]:hidden [@media(hover:hover)_and_(pointer:fine)]:group-hover/filename:inline-flex [@media(hover:hover)_and_(pointer:fine)]:group-focus-within/filename:inline-flex"
                data-kb-doc-actions=""
                aria-label={t("knowledgeBases.renameFile")}
                onClick={(event) => {
                  event.stopPropagation();
                  openRenameFile(document);
                }}
              >
                <PencilLine size={13} strokeWidth={2} aria-hidden />
              </button>
            </Tooltip>
          ) : null}
        </span>
        {ext ? (
          <span className="shrink-0 rounded bg-muted px-[5px] py-0 text-[10px] leading-4 font-semibold tracking-[0.02em] text-muted-foreground">
            {ext}
          </span>
        ) : null}
      </>
    );
  };

  const showEnableGuide = !loading && !usable;
  const showEmptyGuide = !loading && usable && bases.length === 0;
  const emptyLayoutClassName = EMPTY_LAYOUT_CLASS;
  const setupMascot = <OctopEmptyMascot />;

  const onCatalogViewChange = (value: string | number) => {
    const mode = value === "table" ? "table" : "card";
    setCatalogView(mode);
    localStorage.setItem(CATALOG_VIEW_STORAGE_KEY, mode);
  };

  const onDocsViewChange = (value: string | number) => {
    const mode = value === "table" ? "table" : "card";
    setDocsView(mode);
    localStorage.setItem(DOCS_VIEW_STORAGE_KEY, mode);
  };

  return (
    <PageShell.FillTabs
      title={t("knowledgeBases.title")}
      subtitle={t("knowledgeBases.subtitle")}
      actions={
        canConfigureKb ? (
          <Button icon={<Settings size={15} />} onClick={openSettings}>
            {t("knowledgeBases.settingsTitle")}
          </Button>
        ) : undefined
      }
    >
      {loading ? (
        <div className={emptyLayoutClassName}>
          <div className={CENTERED_CLASS}>
            <Spin />
          </div>
        </div>
      ) : (
        <Tabs
          className={cn(
            "md:[&_[data-slot=tabs-content]]:flex md:[&_[data-slot=tabs-content]]:flex-col md:[&_[data-slot=tabs-content]]:overflow-hidden md:[&_[data-slot=tabs-panel][data-state=active]]:flex md:[&_[data-slot=tabs-panel][data-state=active]]:h-full md:[&_[data-slot=tabs-panel][data-state=active]]:min-h-0 md:[&_[data-slot=tabs-panel][data-state=active]]:flex-auto md:[&_[data-slot=tabs-panel][data-state=active]]:flex-col md:[&_[data-slot=tabs-panel][data-state=active]]:overflow-hidden",
            inBase &&
              baseView === "graph" &&
              "[&_[data-slot=tabs-content]]:!overflow-visible [&_[data-slot=tabs-panel][data-state=active]]:!overflow-visible",
          )}
          activeKey={pageTab}
          onChange={(key) => setPageTab(key as "mine" | "memory")}
          items={[
            {
              key: "mine",
              label: <TabLabel>{t("knowledgeBases.myBases")}</TabLabel>,
              children: showEnableGuide ? (
                <div className={emptyLayoutClassName}>
                  <StreamSetupGuide
                    className="flex-1"
                    wide
                    plain
                    icon={setupMascot}
                    title={
                      canConfigureKb
                        ? t("knowledgeBases.enableGuideTitle")
                        : t("knowledgeBases.unavailableTitle")
                    }
                    description={
                      canConfigureKb
                        ? t("knowledgeBases.enableGuideDesc")
                        : t("knowledgeBases.unavailableDescriptionNonAdmin")
                    }
                    steps={
                      canConfigureKb
                        ? [
                            {
                              label: t("knowledgeBases.enableGuideStepOpen"),
                              detail: t(
                                "knowledgeBases.enableGuideStepOpenDetail",
                              ),
                            },
                            {
                              label: t("knowledgeBases.enableGuideStepToggle"),
                              detail: t(
                                "knowledgeBases.enableGuideStepToggleDetail",
                              ),
                            },
                            {
                              label: t("knowledgeBases.enableGuideStepModel"),
                              detail: t(
                                "knowledgeBases.enableGuideStepModelDetail",
                              ),
                            },
                          ]
                        : []
                    }
                    primaryAction={
                      canConfigureKb
                        ? {
                            label: t("knowledgeBases.settingsTitle"),
                            onClick: openSettings,
                            icon: <Settings size={14} />,
                          }
                        : undefined
                    }
                  />
                </div>
              ) : showEmptyGuide ? (
                <div className={emptyLayoutClassName}>
                  <StreamSetupGuide
                    className="flex-1"
                    wide
                    plain
                    icon={setupMascot}
                    title={t("knowledgeBases.emptyGuideTitle")}
                    description={t("knowledgeBases.emptyGuideDesc")}
                    steps={[
                      {
                        label: t("knowledgeBases.emptyGuideStepWhat"),
                        detail: t("knowledgeBases.emptyGuideStepWhatDetail"),
                      },
                      {
                        label: t("knowledgeBases.emptyGuideStepHow"),
                        detail: t("knowledgeBases.emptyGuideStepHowDetail"),
                      },
                      {
                        label: t("knowledgeBases.emptyGuideStepShare"),
                        detail: t("knowledgeBases.emptyGuideStepShareDetail"),
                      },
                    ]}
                    primaryAction={{
                      label: t("knowledgeBases.create"),
                      onClick: openCreate,
                      icon: <Plus size={14} />,
                      disabled: atBaseLimit,
                    }}
                  />
                </div>
              ) : inBase ? (
                <section
                  className={cn(
                    "flex h-full min-h-0 flex-auto flex-col",
                    baseView === "graph"
                      ? "overflow-visible"
                      : "overflow-hidden",
                  )}
                >
                  {detailLoading ? (
                    <div className="pointer-events-none absolute inset-0 z-[3] flex items-start justify-center bg-[color-mix(in_srgb,var(--card)_72%,transparent)] pt-12">
                      <Spin />
                    </div>
                  ) : null}
                  {selected ? (
                    <div
                      className={cn(
                        "relative flex h-full min-h-0 flex-1 flex-col",
                        baseView === "graph"
                          ? "overflow-visible"
                          : "overflow-hidden",
                        baseView === "docs" &&
                          dragActive &&
                          "rounded-lg outline-2 outline-dashed outline-ring -outline-offset-8",
                      )}
                      onDragEnter={
                        baseView === "docs" ? handleDocsDragEnter : undefined
                      }
                      onDragLeave={
                        baseView === "docs" ? handleDocsDragLeave : undefined
                      }
                      onDragOver={
                        baseView === "docs" ? handleDocsDragOver : undefined
                      }
                      onDrop={baseView === "docs" ? handleDocsDrop : undefined}
                    >
                      {baseView === "docs" && dragActive && canDropUpload ? (
                        <div
                          className="pointer-events-none absolute inset-2 z-[20] flex flex-col items-center justify-center gap-3 rounded-lg bg-[color-mix(in_srgb,var(--card)_82%,var(--primary)_18%)] text-[15px] font-semibold tracking-[0.01em] text-primary"
                          aria-hidden
                        >
                          <FileUp size={36} strokeWidth={1.75} />
                          <span>{t("knowledgeBases.dropToUpload")}</span>
                        </div>
                      ) : null}
                      <div className={cn(GRID_TOOLBAR_CLASS, "m-0 mb-2")}>
                        <div className="inline-flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                          <button
                            type="button"
                            className="m-0 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground"
                            onClick={leaveBase}
                            aria-label={t("knowledgeBases.backToList")}
                          >
                            <ChevronLeft size={18} />
                          </button>
                          <nav
                            className="m-0 flex min-w-0 flex-[0_1_auto] flex-nowrap items-center overflow-hidden font-mono text-xs"
                            aria-label={t("knowledgeBases.pathBreadcrumb")}
                          >
                            <Signpost
                              size={14}
                              className="mr-1.5 inline-flex shrink-0 items-center text-muted-foreground"
                              aria-hidden
                            />
                            {folderCrumbs.map((seg, index) => {
                              const isLast = index === folderCrumbs.length - 1;
                              return (
                                <span
                                  key={`${seg.path}:${index}`}
                                  className="inline-flex min-w-0 items-center"
                                >
                                  {index > 0 ? (
                                    <span
                                      className="px-0.5 py-0 text-muted-foreground select-none"
                                      aria-hidden
                                    >
                                      /
                                    </span>
                                  ) : null}
                                  {isLast ? (
                                    <span
                                      className="inline-flex max-w-[180px] min-w-0 items-center overflow-hidden px-1 py-0.5 text-foreground"
                                      title={seg.label}
                                    >
                                      <span
                                        className={PATH_BREADCRUMB_LABEL_CLASS}
                                      >
                                        {seg.label}
                                      </span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="inline-flex max-w-[160px] min-w-0 cursor-pointer items-center overflow-hidden rounded border-0 bg-transparent px-1 py-0.5 [font:inherit] text-muted-foreground hover:bg-accent hover:text-primary"
                                      onClick={() => {
                                        navigateToFolder(seg.path);
                                        if (baseView === "graph") {
                                          setBaseView("docs");
                                        }
                                      }}
                                      title={seg.label}
                                    >
                                      <span
                                        className={PATH_BREADCRUMB_LABEL_CLASS}
                                      >
                                        {seg.label}
                                      </span>
                                    </button>
                                  )}
                                </span>
                              );
                            })}
                          </nav>
                          {graphAvailable ? (
                            <Segmented
                              className="ml-2 flex-none"
                              size="small"
                              value={baseView}
                              onChange={(value) =>
                                setBaseView(
                                  value === "graph" ? "graph" : "docs",
                                )
                              }
                              options={[
                                {
                                  value: "docs",
                                  label: t("knowledgeBases.docsView"),
                                },
                                {
                                  value: "graph",
                                  label: t("knowledgeBases.graphView"),
                                },
                              ]}
                            />
                          ) : null}
                        </div>
                        <div className={GRID_TOOLBAR_RIGHT_CLASS}>
                          {baseView === "docs" ? (
                            <Segmented
                              size="small"
                              value={docsView}
                              onChange={onDocsViewChange}
                              options={[
                                {
                                  value: "card",
                                  label: (
                                    <span className={VIEW_MODE_LABEL_CLASS}>
                                      <LayoutGrid size={14} />
                                      {t("knowledgeBases.viewCard")}
                                    </span>
                                  ),
                                },
                                {
                                  value: "table",
                                  label: (
                                    <span className={VIEW_MODE_LABEL_CLASS}>
                                      <ListIcon size={14} />
                                      {t("knowledgeBases.viewTable")}
                                    </span>
                                  ),
                                },
                              ]}
                            />
                          ) : null}
                          {baseView === "graph" ? (
                            <div
                              ref={setGraphActionsHost}
                              className="flex min-w-0 items-center"
                            />
                          ) : null}
                          {baseView === "docs" ? (
                            <>
                              <input
                                ref={uploadRef}
                                className="hidden"
                                type="file"
                                multiple
                                accept={supportedDocumentTypes}
                                onChange={(event) =>
                                  void uploadDocuments(event.target.files)
                                }
                              />
                              {canWriteSelected ? (
                                <Button
                                  icon={<FolderPlus size={14} />}
                                  onClick={() => {
                                    setFolderName("");
                                    setFolderModalOpen(true);
                                  }}
                                >
                                  {t("knowledgeBases.createFolder")}
                                </Button>
                              ) : null}
                              {canWriteSelected ? (
                                <Button
                                  icon={<FilePlus size={14} />}
                                  disabled={isAtDocumentLimit}
                                  onClick={openCreateTextDocument}
                                >
                                  {t("knowledgeBases.createFile")}
                                </Button>
                              ) : null}
                              {canWriteSelected ? (
                                <Button
                                  icon={<Globe size={14} />}
                                  disabled={isAtDocumentLimit}
                                  onClick={() => {
                                    setWebPreview(null);
                                    setWebUrl("");
                                    setWebModalOpen(true);
                                  }}
                                >
                                  {t("knowledgeBases.addWebPage")}
                                </Button>
                              ) : null}
                              {canWriteSelected ? (
                                <Button
                                  type="primary"
                                  icon={<FileUp size={14} />}
                                  loading={uploadingThisBase}
                                  disabled={isAtDocumentLimit || uploadBusy}
                                  onClick={() => uploadRef.current?.click()}
                                >
                                  {t("knowledgeBases.upload")}
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </div>
                      {baseView === "graph" ? (
                        <div className="flex min-h-0 min-w-0 flex-auto flex-col overflow-visible">
                          <KnowledgeGraphModal
                            embedded
                            open
                            kbId={selected.id}
                            kbName={selected.name}
                            canWrite={canWriteSelected}
                            canBuild={Boolean(capability?.graph?.usable)}
                            actionsHost={graphActionsHost}
                            onClose={() => setBaseView("docs")}
                          />
                        </div>
                      ) : (
                        <>
                          <div className="m-0 mb-2 flex min-w-0 shrink-0 flex-nowrap items-center justify-between gap-x-4 gap-y-3">
                            <span
                              className={cn(
                                GRID_COUNT_CLASS,
                                "shrink-0 whitespace-nowrap",
                              )}
                            >
                              {documentCap === null
                                ? t("knowledgeBases.documentCount", {
                                    count: fileCount,
                                  })
                                : t("knowledgeBases.documentLimit", {
                                    count: fileCount,
                                    max: documentCap,
                                  })}
                            </span>
                            {canWriteSelected ? (
                              <Typography.Text
                                type="secondary"
                                className="m-0 ml-auto block min-w-0 flex-auto text-right text-xs leading-[1.5]"
                                ellipsis={{ tooltip: true }}
                              >
                                {t(
                                  capability?.ocr?.usable
                                    ? "knowledgeBases.uploadHintOcr"
                                    : "knowledgeBases.uploadHint",
                                  {
                                    sizeMb: Math.round(
                                      limits.max_document_bytes / (1024 * 1024),
                                    ),
                                  },
                                )}
                              </Typography.Text>
                            ) : null}
                          </div>
                          <div
                            className={cn(
                              "flex min-h-0 min-w-0 flex-1 overflow-hidden",
                              !isMobile &&
                                "rounded-lg border border-border bg-background",
                            )}
                          >
                            {!isMobile && !docTreeCollapsed ? (
                              <aside
                                className="flex min-h-0 shrink-0 flex-col overflow-hidden bg-[color-mix(in_srgb,var(--muted)_88%,var(--card))]"
                                style={{ width: docTreeWidth }}
                                aria-label={t("knowledgeBases.docTree")}
                              >
                                <div className="mt-3 box-border flex h-[38px] shrink-0 items-center gap-1.5 border-b border-border px-3 py-0 text-sm leading-[22px] font-semibold text-muted-foreground">
                                  {t("knowledgeBases.folderTreeTitle")}
                                </div>
                                <div
                                  ref={docTreeScrollRef}
                                  className="kb-doc-tree-scroll min-h-0 flex-1 overflow-auto px-2 pt-2 pb-3"
                                >
                                  <Tree
                                    blockNode
                                    height={docTreeHeight}
                                    treeData={docTreeData}
                                    loadData={(rawNode) => {
                                      const baseId = selectedIdRef.current;
                                      const node =
                                        rawNode as unknown as DocTreeNode;
                                      if (
                                        !baseId ||
                                        node.isLoadMore ||
                                        browsingModeRef.current !== "v2"
                                      ) {
                                        return Promise.resolve();
                                      }
                                      const folder = String(node.path ?? "");
                                      if (
                                        treeFolderPagesRef.current[folder]
                                          ?.loaded ||
                                        extractTreeFoldersFromAllPage(
                                          folderPagesRef.current[folder],
                                        )
                                      ) {
                                        return Promise.resolve();
                                      }
                                      return loadTreeFolderPage(
                                        baseId,
                                        folder,
                                      ).then(
                                        () => undefined,
                                        () => undefined,
                                      );
                                    }}
                                    selectedKeys={[
                                      currentFolder || KNOWLEDGE_DOC_TREE_ROOT,
                                    ]}
                                    expandedKeys={docTreeExpanded}
                                    onExpand={(keys) =>
                                      setDocTreeExpanded(keys.map(String))
                                    }
                                    onSelect={(_keys, info) => {
                                      if (!info.selected) return;
                                      const node = info.node as DocTreeNode;
                                      if (node.isLoadMore) return;
                                      navigateToFolder(node.path);
                                    }}
                                  />
                                </div>
                              </aside>
                            ) : null}
                            {!isMobile ? (
                              <div
                                data-split-divider=""
                                className={cn(
                                  "relative z-[2] m-0 shrink-0 self-stretch bg-transparent before:absolute before:top-2.5 before:bottom-2.5 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-[var(--border)] before:content-['']",
                                  docTreeCollapsed
                                    ? "w-0 before:hidden"
                                    : "w-3",
                                )}
                              >
                                {!docTreeCollapsed ? (
                                  <div
                                    className="absolute inset-0 z-[1] cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-[var(--border)] after:opacity-0 after:transition-[opacity,background-color] after:duration-150 after:content-[''] hover:after:bg-[var(--muted-foreground)] hover:after:opacity-100"
                                    role="separator"
                                    aria-orientation="vertical"
                                    aria-label={t(
                                      "knowledgeBases.resizeDocTree",
                                    )}
                                    onPointerDown={onDocTreeResizeStart}
                                  />
                                ) : null}
                                <Tooltip
                                  title={
                                    docTreeCollapsed
                                      ? t("knowledgeBases.showDocTree")
                                      : t("knowledgeBases.hideDocTree")
                                  }
                                >
                                  <button
                                    type="button"
                                    className={cn(
                                      "absolute top-1/2 z-[3] inline-flex h-11 w-[18px] max-w-none -translate-y-1/2 cursor-pointer items-center justify-center rounded-[8px] border border-border bg-card p-0 text-muted-foreground shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] hover:border-border hover:bg-muted hover:text-foreground",
                                      docTreeCollapsed
                                        ? "left-2 translate-x-0"
                                        : "left-1/2 -translate-x-1/2",
                                    )}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      toggleDocTree();
                                    }}
                                    onMouseDown={(event) =>
                                      event.stopPropagation()
                                    }
                                    aria-label={
                                      docTreeCollapsed
                                        ? t("knowledgeBases.showDocTree")
                                        : t("knowledgeBases.hideDocTree")
                                    }
                                  >
                                    {docTreeCollapsed ? (
                                      <ChevronRight size={14} strokeWidth={2} />
                                    ) : (
                                      <ChevronLeft size={14} strokeWidth={2} />
                                    )}
                                  </button>
                                </Tooltip>
                              </div>
                            ) : null}
                            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-background px-3.5 pt-3 pb-4">
                              {uploadingThisBase && uploadState ? (
                                <div
                                  className="m-0 mb-3 flex flex-col gap-0.5"
                                  aria-live="polite"
                                >
                                  <Typography.Text
                                    className="text-xs"
                                    ellipsis={{ tooltip: uploadState.filename }}
                                  >
                                    {uploadState.total > 1
                                      ? t("knowledgeBases.uploadingMany", {
                                          name: uploadState.filename,
                                          index: uploadState.index,
                                          total: uploadState.total,
                                        })
                                      : t("knowledgeBases.uploading", {
                                          name: uploadState.filename,
                                        })}
                                  </Typography.Text>
                                  <Progress
                                    percent={uploadState.percent}
                                    size="small"
                                    status="active"
                                  />
                                </div>
                              ) : null}
                              {isAtDocumentLimit ? (
                                <Alert
                                  className="m-0 mb-3"
                                  type="info"
                                  showIcon
                                  message={t(
                                    "knowledgeBases.documentLimitReached",
                                    {
                                      count:
                                        documentCap ?? limits.max_docs_per_kb,
                                    },
                                  )}
                                />
                              ) : null}
                              {currentFolderLoading ? (
                                <div className={CENTERED_CLASS}>
                                  <Spin />
                                </div>
                              ) : folderEntries.length === 0 ? (
                                !currentFolder && fileCount === 0 ? (
                                  <StreamSetupGuide
                                    className="flex-1"
                                    wide
                                    plain
                                    icon={<OctopEmptyMascot />}
                                    title={t(
                                      "knowledgeBases.emptyDocumentsTitle",
                                    )}
                                    description={
                                      canWriteSelected
                                        ? t("knowledgeBases.emptyDocumentsDesc")
                                        : t(
                                            "knowledgeBases.emptyDocumentsReadonlyDesc",
                                          )
                                    }
                                    steps={[
                                      {
                                        label: t(
                                          "knowledgeBases.emptyDocumentsStepUpload",
                                        ),
                                        detail: t(
                                          "knowledgeBases.emptyDocumentsStepUploadDetail",
                                        ),
                                      },
                                      {
                                        label: t(
                                          "knowledgeBases.emptyDocumentsStepWrite",
                                        ),
                                        detail: t(
                                          "knowledgeBases.emptyDocumentsStepWriteDetail",
                                        ),
                                      },
                                      {
                                        label: t(
                                          "knowledgeBases.emptyDocumentsStepUse",
                                        ),
                                        detail: t(
                                          "knowledgeBases.emptyDocumentsStepUseDetail",
                                        ),
                                      },
                                    ]}
                                    primaryAction={
                                      canWriteSelected
                                        ? {
                                            label: t("knowledgeBases.upload"),
                                            onClick: () =>
                                              uploadRef.current?.click(),
                                            icon: <FileUp size={14} />,
                                            loading: uploadingThisBase,
                                            disabled:
                                              isAtDocumentLimit || uploadBusy,
                                          }
                                        : undefined
                                    }
                                    secondaryAction={
                                      canWriteSelected
                                        ? {
                                            label: t(
                                              "knowledgeBases.createFile",
                                            ),
                                            onClick: openCreateTextDocument,
                                            icon: <FilePlus size={14} />,
                                            type: "default",
                                            disabled: isAtDocumentLimit,
                                          }
                                        : undefined
                                    }
                                  />
                                ) : (
                                  <Empty
                                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                                    description={t(
                                      "knowledgeBases.emptyDocuments",
                                    )}
                                  />
                                )
                              ) : (
                                <KnowledgeDocumentsView
                                  entries={folderEntries}
                                  legacyDocuments={
                                    browsingMode === "legacy"
                                      ? legacyDocuments
                                      : undefined
                                  }
                                  viewMode={showDocsCards ? "card" : "table"}
                                  isMobile={isMobile}
                                  hasMore={currentFolderHasMore}
                                  loadingMore={currentFolderLoadingMore}
                                  timeZone={timeZone}
                                  browsingMode={browsingMode}
                                  excerptsById={excerptsById}
                                  excerptLoadingIds={excerptLoadingIds}
                                  onLoadMore={handleLoadMoreCurrentFolder}
                                  onVisibleRangeChange={
                                    handleVisibleRangeChange
                                  }
                                  onOpenFolder={navigateToFolder}
                                  onOpenChunks={(document) =>
                                    void openDocumentPreview(document, "chunks")
                                  }
                                  renderEntryName={renderEntryName}
                                  renderDocumentQuickActions={
                                    renderDocumentQuickActions
                                  }
                                  renderDocumentMenu={renderDocumentMenu}

                                />
                              )}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  ) : null}
                </section>
              ) : (
                <div className="flex min-h-0 flex-auto flex-col overflow-auto">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-0 pt-1 pb-0">
                    <span className={GRID_COUNT_CLASS}>
                      {t("knowledgeBases.totalBases", {
                        count: visibleBases.length,
                      })}
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Input
                        className="w-[220px] max-w-full min-w-[140px] max-[640px]:w-auto max-[640px]:flex-[1_1_160px]"
                        prefix={<Search size={14} />}
                        allowClear
                        value={baseQuery}
                        placeholder={t("knowledgeBases.searchPlaceholder")}
                        onChange={(event) => setBaseQuery(event.target.value)}
                      />
                      <Segmented
                        size="small"
                        value={catalogView}
                        onChange={onCatalogViewChange}
                        options={[
                          {
                            value: "card",
                            label: (
                              <span className={VIEW_MODE_LABEL_CLASS}>
                                <LayoutGrid size={14} />
                                {t("knowledgeBases.viewCard")}
                              </span>
                            ),
                          },
                          {
                            value: "table",
                            label: (
                              <span className={VIEW_MODE_LABEL_CLASS}>
                                <ListIcon size={14} />
                                {t("knowledgeBases.viewTable")}
                              </span>
                            ),
                          },
                        ]}
                      />
                      <Tooltip title={t("common.refresh")}>
                        <button
                          type="button"
                          className={TOOLBAR_ICON_BTN_CLASS}
                          disabled={refreshing}
                          onClick={() => void refresh()}
                        >
                          <RefreshCw
                            size={14}
                            className={refreshing ? SPINNING_CLASS : undefined}
                          />
                        </button>
                      </Tooltip>
                      <button
                        type="button"
                        className={TOOLBAR_BTN_PRIMARY_CLASS}
                        disabled={!usable || atBaseLimit}
                        onClick={openCreate}
                      >
                        <Plus size={14} />
                        {t("knowledgeBases.create")}
                      </button>
                    </div>
                  </div>
                  {visibleBases.length === 0 ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description={t("knowledgeBases.filterEmpty")}
                    />
                  ) : showCatalogCards ? (
                    <OctopCardGrid>
                      {visibleBases.map((base) => (
                        <KnowledgeBaseCard
                          key={base.id}
                          base={base}
                          owned={isKnowledgeOwner(base, user)}
                          usable={usable}
                          menuItems={baseMenuItems(base)}
                          onOpen={selectBase}
                          onOpenGraph={
                            graphAvailable ? openBaseGraph : undefined
                          }
                          onAddToChat={addBaseToChat}
                        />
                      ))}
                    </OctopCardGrid>
                  ) : (
                    <ResizableTable
                      storageKey="kb-bases"
                      size="small"
                      rowKey="id"
                      pagination={false}
                      scroll={{ x: 880 }}
                      dataSource={visibleBases}
                      onRow={(base) => ({
                        onClick: () => selectBase(base),
                        style: { cursor: "pointer" },
                      })}
                      columns={[
                        {
                          title: t("knowledgeBases.name"),
                          key: "name",
                          ellipsis: true,
                          render: (_, base) => (
                            <span className={TABLE_FILENAME_CLASS}>
                              <KnowledgeBaseAvatar
                                iconUrl={base.icon_url}
                                iconName={base.icon_name}
                                size={18}
                              />
                              {base.name}
                            </span>
                          ),
                        },
                        {
                          title: t("knowledgeBases.description"),
                          dataIndex: "description",
                          key: "description",
                          ellipsis: true,
                          render: (description: string) =>
                            description || t("knowledgeBases.noDescription"),
                        },
                        {
                          title: t("knowledgeBases.documents"),
                          dataIndex: "doc_count",
                          key: "doc_count",
                          width: 96,
                        },
                        {
                          title: t("knowledgeBases.owner"),
                          key: "owner",
                          width: 140,
                          ellipsis: true,
                          render: (_, base) => formatKnowledgeOwner(base),
                        },
                        {
                          title: t("knowledgeBases.defaultOpen"),
                          key: "default_open",
                          width: 120,
                          render: (_, base) =>
                            base.default_open
                              ? t("knowledgeBases.defaultOpenBadge")
                              : "—",
                        },
                        {
                          title: t("knowledgeBases.updatedAt"),
                          dataIndex: "updated_at",
                          key: "updated_at",
                          width: 170,
                          render: (updatedAt: number) =>
                            formatServerDateTime(updatedAt, timeZone),
                        },
                        {
                          title: t("common.actions"),
                          key: "actions",
                          width: 120,
                          render: (_, base) => (
                            <div
                              className={TABLE_ACTIONS_CLASS}
                              onClick={(event) => event.stopPropagation()}
                            >
                              {usable ? (
                                <Tooltip title={t("knowledgeBases.addToChat")}>
                                  <Button
                                    type="text"
                                    size="small"
                                    icon={<MessageSquarePlus size={14} />}
                                    aria-label={t("knowledgeBases.addToChat")}
                                    onClick={() => addBaseToChat(base)}
                                  />
                                </Tooltip>
                              ) : null}
                              {canManageKnowledgeBase(base, user) ? (
                                <Tooltip title={t("common.edit")}>
                                  <Button
                                    type="text"
                                    size="small"
                                    icon={<Pencil size={14} />}
                                    aria-label={t("common.edit")}
                                    onClick={() => openEdit(base)}
                                  />
                                </Tooltip>
                              ) : null}
                              {canManageKnowledgeBase(base, user) ? (
                                <Tooltip title={t("common.delete")}>
                                  <Button
                                    type="text"
                                    size="small"
                                    danger
                                    icon={<Trash2 size={14} />}
                                    aria-label={t("common.delete")}
                                    onClick={() => confirmDeleteBase(base)}
                                  />
                                </Tooltip>
                              ) : null}
                            </div>
                          ),
                        },
                      ]}
                    />
                  )}
                </div>
              ),
            },
            {
              key: "memory",
              label: <TabLabel>{t("knowledgeBases.myMemory")}</TabLabel>,
              children: <KnowledgeMemoryTab />,
            },
          ]}
        />
      )}

      <Modal
        title={
          <div className="flex min-w-0 items-center gap-1">
            <span
              className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
              title={previewFilename || undefined}
            >
              {previewFilename || t("knowledgeBases.previewDocument")}
            </span>
            <Segmented
              size="small"
              value={previewMode}
              onChange={(value) => {
                const next = value === "chunks" ? "chunks" : "file";
                setPreviewMode(next);
                if (
                  next === "chunks" &&
                  selected &&
                  previewDocId &&
                  !chunkData?.chunks.length
                ) {
                  void loadDocumentChunks(selected.id, previewDocId);
                }
              }}
              options={[
                {
                  label: t("knowledgeBases.previewFile"),
                  value: "file",
                  disabled: !previewFileAvailable,
                },
                { label: t("knowledgeBases.previewChunks"), value: "chunks" },
              ]}
            />
            {previewNavIndex >= 0 ? (
              <span className="mr-1 inline-flex items-center gap-0.5">
                <Tooltip title={t("knowledgeBases.previewPrev")}>
                  <button
                    type="button"
                    className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                    aria-label={t("knowledgeBases.previewPrev")}
                    disabled={previewNavIndex <= 0}
                    onClick={() => {
                      void openPreviewByNavIndex(previewNavIndex - 1);
                    }}
                  >
                    <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                  </button>
                </Tooltip>
                <span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
                  {previewNavIndex + 1} / {previewableDocs.length}
                </span>
                <Tooltip title={t("knowledgeBases.previewNext")}>
                  <button
                    type="button"
                    className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                    aria-label={t("knowledgeBases.previewNext")}
                    disabled={previewNavIndex >= previewableDocs.length - 1}
                    onClick={() => {
                      void openPreviewByNavIndex(previewNavIndex + 1);
                    }}
                  >
                    <ChevronRight size={14} strokeWidth={2} aria-hidden />
                  </button>
                </Tooltip>
              </span>
            ) : null}
            <Tooltip
              title={
                previewMaximized
                  ? t("knowledgeBases.exitFullscreen")
                  : t("knowledgeBases.enterFullscreen")
              }
            >
              <button
                type="button"
                className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                aria-label={
                  previewMaximized
                    ? t("knowledgeBases.exitFullscreen")
                    : t("knowledgeBases.enterFullscreen")
                }
                onClick={togglePreviewFullscreen}
              >
                {previewMaximized ? (
                  <Minimize2 size={14} strokeWidth={2} aria-hidden />
                ) : (
                  <Maximize2 size={14} strokeWidth={2} aria-hidden />
                )}
              </button>
            </Tooltip>
            <Tooltip title={t("common.close", "关闭")}>
              <button
                type="button"
                className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                aria-label={t("common.close", "关闭")}
                onClick={requestClosePreview}
              >
                <X size={14} strokeWidth={2} aria-hidden />
              </button>
            </Tooltip>
          </div>
        }
        open={previewOpen}
        onCancel={requestClosePreview}
        closable={false}
        footer={
          previewDocId && previewHasOriginal ? (
            <Button
              icon={<Download size={14} />}
              onClick={() =>
                void downloadDocumentOriginal(previewDocId, previewFilename)
              }
            >
              {t("knowledgeBases.downloadOriginal")}
            </Button>
          ) : null
        }
        width={
          previewMaximized ? "100vw" : isRichPreview ? "min(1200px, 92vw)" : 720
        }
        centered={!previewMaximized}
        destroyOnHidden
        className={previewMaximized ? "!m-0 !max-w-[100vw] !pb-0" : undefined}
        wrapClassName="!m-0"
        style={
          previewMaximized
            ? { top: 0, maxWidth: "100vw" }
            : // Cap the dialog itself (antd paddings + responsive margins from
              // styles/layout.css stack on top of the content max-height).
              { maxHeight: "calc(100vh - 48px)" }
        }
        classNames={{
          content: previewMaximized
            ? "!m-0 flex h-screen flex-col rounded-none bg-background"
            : "!m-0 flex max-h-[calc(100vh-48px)] flex-col",
        }}
        styles={{
          // Mobile modal margins otherwise size the header to its long filename.
          header: { width: "100%", minWidth: 0 },
          body: {
            // Desired height only — the content flex column + max-height
            // shrinks this when the viewport cannot fit it, so the wrap never
            // grows a scrollbar.
            height: previewMaximized ? undefined : "78vh",
            flex: previewMaximized ? "1 1 auto" : "0 1 auto",
            minHeight: 0,
            padding: 12,
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
          },
        }}
      >
        {previewMode === "chunks" ? (
          <div className="flex min-h-0 flex-auto flex-col gap-2.5 overflow-auto">
            {chunkLoading ? (
              <Spin />
            ) : chunkError ? (
              <Alert type="error" showIcon message={chunkError} />
            ) : !chunkData?.chunks.length ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("knowledgeBases.chunksEmpty")}
              />
            ) : (
              <SegmentPreview data={chunkData} />
            )}
          </div>
        ) : previewKind && previewDocId ? (
          <div
            className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-background fullscreen:rounded-none fullscreen:border-0 fullscreen:bg-background"
            data-preview-fullscreen-root=""
          >
            <DocumentPreviewCore
              key={previewDocId}
              kind={previewKind}
              filename={previewFilename}
              fetchBlob={fetchPreviewBlob}
              onDownload={
                previewHasOriginal
                  ? () =>
                      void downloadDocumentOriginal(
                        previewDocId,
                        previewFilename,
                      )
                  : undefined
              }
            />
          </div>
        ) : previewAsMarkdown ? (
          <div
            className="flex h-full min-h-0 flex-1 flex-col fullscreen:box-border fullscreen:rounded-none fullscreen:border-0 fullscreen:bg-background fullscreen:p-3"
            data-preview-fullscreen-root=""
          >
            <div className="flex flex-none items-center gap-2 border-b border-border bg-background px-2.5 py-1">
              <Tooltip
                title={
                  mdOutlineItems.length === 0
                    ? t("knowledgeBases.mdOutlineEmpty")
                    : t("knowledgeBases.mdOutline")
                }
              >
                <span className="inline-flex">
                  <button
                    type="button"
                    className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                    aria-label={t("knowledgeBases.mdOutline")}
                    disabled={mdOutlineItems.length === 0}
                    onClick={() => setMdOutlineOpen((v) => !v)}
                  >
                    <ListTree size={14} strokeWidth={2} aria-hidden />
                  </button>
                </span>
              </Tooltip>
              {mdOutlineItems.length > 0 ? (
                <span className={MD_PREVIEW_META_CLASS}>
                  {t("knowledgeBases.mdOutlineCount", {
                    count: mdOutlineItems.length,
                  })}
                </span>
              ) : null}
              <span className="min-w-2 flex-auto" />
              {mdFindOpen ? (
                <span className="inline-flex max-w-full items-center gap-1">
                  <Input
                    ref={mdFindInputRef}
                    size="small"
                    allowClear
                    value={mdFindQuery}
                    placeholder={t("knowledgeBases.mdFindPlaceholder")}
                    onChange={(event) => {
                      setMdFindQuery(event.target.value);
                      setMdFindIndex(0);
                    }}
                    onPressEnter={(event) => {
                      if (!isImeComposing(event)) jumpMdFind(1);
                    }}
                    onKeyDown={(event) => {
                      if (isImeComposing(event)) return;
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        setMdFindOpen(false);
                        setMdFindQuery("");
                      }
                    }}
                    className="w-40"
                  />
                  <span className={MD_PREVIEW_META_CLASS}>
                    {mdFindHitCount === 0
                      ? "0"
                      : `${Math.min(
                          mdFindIndex + 1,
                          mdFindHitCount,
                        )} / ${mdFindHitCount}`}
                  </span>
                  <button
                    type="button"
                    className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                    aria-label={t("knowledgeBases.mdFindPrev")}
                    disabled={mdFindHitCount === 0}
                    onClick={() => jumpMdFind(-1)}
                  >
                    <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                    aria-label={t("knowledgeBases.mdFindNext")}
                    disabled={mdFindHitCount === 0}
                    onClick={() => jumpMdFind(1)}
                  >
                    <ChevronRight size={14} strokeWidth={2} aria-hidden />
                  </button>
                </span>
              ) : (
                <Tooltip title={t("knowledgeBases.mdFind")}>
                  <button
                    type="button"
                    className={PREVIEW_MODAL_EXPAND_BTN_CLASS}
                    aria-label={t("knowledgeBases.mdFind")}
                    onClick={() => {
                      setMdFindOpen(true);
                      window.setTimeout(
                        () => mdFindInputRef.current?.focus(),
                        0,
                      );
                    }}
                  >
                    <Search size={14} strokeWidth={2} aria-hidden />
                  </button>
                </Tooltip>
              )}
            </div>
            <div className="flex min-h-0 flex-1 flex-row">
              {mdOutlineOpen && mdOutlineItems.length > 0 && !isMobile ? (
                <nav
                  className="w-56 max-w-[40%] flex-none overflow-auto overscroll-contain border-r border-border bg-background px-1 pt-1.5 pb-3"
                  aria-label={t("knowledgeBases.mdOutline")}
                >
                  {mdOutlineItems.map((item, index) => (
                    <button
                      key={index}
                      type="button"
                      className={cn(
                        MD_OUTLINE_ITEM_CLASS,
                        index === mdActiveOutlineIndex &&
                          MD_OUTLINE_ITEM_ACTIVE_CLASS,
                      )}
                      style={{ paddingLeft: 10 + (item.level - 1) * 14 }}
                      title={item.title}
                      onClick={() => scrollToMdHeading(item)}
                    >
                      {item.title}
                    </button>
                  ))}
                </nav>
              ) : null}
              {isMobile ? (
                <Sheet
                  open={mdOutlineOpen && mdOutlineItems.length > 0}
                  onOpenChange={(nextOpen) => {
                    if (!nextOpen) setMdOutlineOpen(false);
                  }}
                >
                  <SheetContent
                    side="left"
                    className="sm:max-w-none"
                    style={{ width: 280, maxWidth: "100vw" }}
                  >
                    <SheetHeader className="shrink-0 border-b border-border pr-12">
                      <SheetTitle className="min-w-0 truncate text-base leading-none">
                        {t("knowledgeBases.mdOutline")}
                      </SheetTitle>
                    </SheetHeader>
                    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
                      {mdOutlineItems.map((item, index) => (
                        <button
                          key={index}
                          type="button"
                          className={cn(
                            MD_OUTLINE_ITEM_CLASS,
                            index === mdActiveOutlineIndex &&
                              MD_OUTLINE_ITEM_ACTIVE_CLASS,
                          )}
                          style={{ paddingLeft: 10 + (item.level - 1) * 14 }}
                          title={item.title}
                          onClick={() => {
                            scrollToMdHeading(item);
                            setMdOutlineOpen(false);
                          }}
                        >
                          {item.title}
                        </button>
                      ))}
                    </div>
                  </SheetContent>
                </Sheet>
              ) : null}
              <div
                className="relative h-full min-h-0 flex-1 overflow-auto overscroll-contain rounded-md border border-border bg-background px-5 pt-4 pb-6"
                ref={mdBodyRef}
              >
                {previewLoading ? (
                  <DocumentPreviewLoading phase="file" />
                ) : previewText.trim() &&
                  previewText !== t("knowledgeBases.previewEmpty") ? (
                  <Markdown content={stripFrontmatter(previewText)} />
                ) : (
                  <span className={MD_PREVIEW_EMPTY_CLASS}>
                    {t("knowledgeBases.previewEmpty")}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : previewLoading ? (
          <DocumentPreviewLoading phase="file" />
        ) : (
          <pre className="m-0 h-full min-h-0 flex-1 overflow-auto rounded-md border border-border bg-muted px-3.5 py-3 text-[13px] leading-[1.6] break-words whitespace-pre-wrap text-foreground">
            {previewText}
          </pre>
        )}
      </Modal>

      <Modal
        title={t("knowledgeBases.addWebPage")}
        open={webModalOpen}
        onCancel={() => !webAction && setWebModalOpen(false)}
        closable={!webAction}
        cancelButtonProps={{ disabled: !!webAction }}
        onOk={() => void addWebPage()}
        okText={t("knowledgeBases.addWebPageOk")}
        cancelText={t("common.cancel")}
        okButtonProps={{
          loading: webAction === "add",
          disabled: !webUrl.trim() || !!webAction,
        }}
        destroyOnHidden
      >
        <Input
          value={webUrl}
          disabled={!!webAction}
          maxLength={2048}
          aria-label={t("knowledgeBases.webPageUrl")}
          onChange={(event) => {
            setWebPreview(null);
            setWebUrl(event.target.value);
          }}
          placeholder="https://example.com/docs/page"
          inputMode="url"
          autoFocus
          onPressEnter={(event) => {
            if (!isImeComposing(event)) void addWebPage();
          }}
        />
        <p className={SETTINGS_HINT_CLASS}>
          {t("knowledgeBases.addWebPageHint")}
        </p>
        <Button
          icon={<Eye size={14} />}
          onClick={() => void addWebPage("preview")}
          loading={webAction === "preview"}
          disabled={!!webAction || !webUrl.trim()}
        >
          {t("knowledgeBases.previewWebPage")}
        </Button>
        {webPreview ? (
          <div aria-live="polite">
            <Typography.Paragraph strong ellipsis={{ tooltip: true }}>
              {webPreview.filename}
            </Typography.Paragraph>
            <pre className="m-0 max-h-[32vh] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted p-3 text-xs leading-[1.6] text-foreground">
              {webPreview.excerpt}
            </pre>
          </div>
        ) : null}
      </Modal>

      <Modal
        title={t("knowledgeBases.createFolder")}
        open={folderModalOpen}
        onCancel={() => setFolderModalOpen(false)}
        onOk={() => void createFolder()}
        okText={t("common.create")}
        cancelText={t("common.cancel")}
        destroyOnHidden
      >
        <Input
          value={folderName}
          onChange={(event) => setFolderName(event.target.value)}
          placeholder={t("knowledgeBases.folderNamePlaceholder")}
          onPressEnter={(event) => {
            if (!isImeComposing(event)) void createFolder();
          }}
        />
      </Modal>

      <Modal
        title={t(
          renameTarget && !renameTarget.is_dir
            ? "knowledgeBases.renameFile"
            : "knowledgeBases.renameFolder",
        )}
        open={renameModalOpen}
        onCancel={() => setRenameModalOpen(false)}
        onOk={() => void renameEntry()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        destroyOnHidden
      >
        <Input
          autoFocus
          value={renameName}
          addonAfter={
            renameTarget && !renameTarget.is_dir
              ? knowledgeFileNameParts(
                  renameTarget.path || renameTarget.filename,
                ).suffix || undefined
              : undefined
          }
          onChange={(event) => setRenameName(event.target.value)}
          placeholder={t(
            renameTarget && !renameTarget.is_dir
              ? "knowledgeBases.filenamePlaceholder"
              : "knowledgeBases.folderNamePlaceholder",
          )}
          onPressEnter={(event) => {
            if (!isImeComposing(event)) void renameEntry();
          }}
        />
      </Modal>

      <KnowledgeMoveModal
        open={moveTarget !== null}
        target={moveTarget}
        currentBase={selected}
        moveBases={moveBases}
        browsingMode={browsingMode}
        currentBaseCachedFolders={currentBaseCachedFolders}
        currentBaseLegacyDocs={legacyDocuments}
        moving={moving}
        onCancel={() => setMoveTarget(null)}
        onConfirm={(destination) => void moveEntry(destination)}
        onForbidden={handleBaseForbidden}
      />


      <TextDocumentEditorModal
        open={textEditorOpen}
        mode={textEditorMode}
        loading={textEditorLoading}
        saving={textEditorSaving}
        initialName={textEditorName}
        initialFormat={textEditorFormat}
        initialContent={textEditorContent}
        onCancel={() => setTextEditorOpen(false)}
        onSubmit={saveTextDocument}
      />

      <Sheet
        open={baseDrawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setBaseDrawerOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t(
                editingBaseId ? "knowledgeBases.edit" : "knowledgeBases.create",
              )}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <Form form={baseForm} layout="vertical" requiredMark={false}>
              <Form.Item name="icon_name" hidden>
                <Input />
              </Form.Item>
              <Form.Item name="icon_url" hidden>
                <Input />
              </Form.Item>
              <Form.Item
                label={t("knowledgeBases.icon")}
                className={avatarPickerStyles.formItem}
              >
                <ResourceAvatarPicker
                  imageUrl={
                    iconUrl?.trim() &&
                    (isUploadedAvatarUrl(iconUrl) ||
                      Boolean(pendingAvatarFile) ||
                      iconUrl.startsWith("blob:") ||
                      /^https?:\/\//i.test(iconUrl))
                      ? iconUrl
                      : null
                  }
                  presetId={iconName || null}
                  presets={KNOWLEDGE_AVATAR_PRESETS}
                  disabled={avatarBusy}
                  onPick={(file) => {
                    if (editingBaseId) {
                      void (async () => {
                        setAvatarBusy(true);
                        try {
                          const result = await knowledgeBasesApi.uploadAvatar(
                            editingBaseId,
                            file,
                          );
                          baseForm.setFieldsValue({
                            icon_url: result.icon_url,
                          });
                          setPendingAvatarFile(null);
                        } catch (err) {
                          message.error(
                            apiErrorMessage(
                              err,
                              t("experts.avatarUploadFailed"),
                              t,
                            ),
                          );
                          throw err;
                        } finally {
                          setAvatarBusy(false);
                        }
                      })();
                      return;
                    }
                    setPendingAvatarFile(file);
                    baseForm.setFieldsValue({
                      icon_url: URL.createObjectURL(file),
                    });
                  }}
                  onSelectPreset={(presetId) => {
                    void (async () => {
                      setPendingAvatarFile(null);
                      const nextName = presetId ?? "book-open";
                      if (editingBaseId && isUploadedAvatarUrl(iconUrl)) {
                        setAvatarBusy(true);
                        try {
                          await knowledgeBasesApi.deleteAvatar(editingBaseId);
                        } catch {
                          // Preset still applied locally / on save.
                        } finally {
                          setAvatarBusy(false);
                        }
                      }
                      baseForm.setFieldsValue({
                        icon_name: nextName,
                        icon_url: "",
                      });
                    })();
                  }}
                  onRemove={
                    iconUrl || pendingAvatarFile
                      ? () => {
                          void (async () => {
                            setPendingAvatarFile(null);
                            if (editingBaseId && isUploadedAvatarUrl(iconUrl)) {
                              setAvatarBusy(true);
                              try {
                                await knowledgeBasesApi.deleteAvatar(
                                  editingBaseId,
                                );
                              } catch (err) {
                                message.error(
                                  apiErrorMessage(
                                    err,
                                    t("experts.avatarRemoveFailed"),
                                    t,
                                  ),
                                );
                              } finally {
                                setAvatarBusy(false);
                              }
                            }
                            baseForm.setFieldsValue({ icon_url: "" });
                          })();
                        }
                      : undefined
                  }
                />
              </Form.Item>
              <Form.Item
                name="name"
                label={t("knowledgeBases.name")}
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: t("knowledgeBases.nameRequired"),
                  },
                ]}
              >
                <Input autoFocus maxLength={200} />
              </Form.Item>
              <Form.Item
                name="description"
                label={t("knowledgeBases.description")}
                className="!mb-1"
              >
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} />
              </Form.Item>
              <TextAssistBar
                kind="knowledge_base.description"
                getName={() => String(baseForm.getFieldValue("name") ?? "")}
                getText={() =>
                  String(baseForm.getFieldValue("description") ?? "")
                }
                onApply={(text) =>
                  baseForm.setFieldsValue({ description: text.slice(0, 2000) })
                }
              />
              <Form.Item
                name="max_documents"
                label={t("knowledgeBases.maxDocuments")}
                tooltip={t("knowledgeBases.maxDocumentsHint")}
              >
                <InputNumber
                  min={0}
                  max={10000}
                  step={1}
                  precision={0}
                  style={{ width: "100%" }}
                />
              </Form.Item>
              <div className={FORM_OPTIONS_CLASS}>
                <div className={FORM_OPTION_ROW_CLASS}>
                  <div className={FORM_OPTION_COPY_CLASS}>
                    <span className={SWITCH_LABEL_CLASS}>
                      {t("knowledgeBases.defaultOpen")}
                    </span>
                    <span className={FORM_OPTION_HINT_CLASS}>
                      {t("knowledgeBases.defaultOpenHint")}
                    </span>
                  </div>
                  <Switch
                    size="small"
                    checked={defaultOpenChecked}
                    onChange={setDefaultOpenChecked}
                  />
                </div>
                <ResourceVisibilityGate allowOwner visibility={baseVisibility}>
                  <div className="flex flex-col items-stretch gap-2.5 border-t border-border bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-none flex-col gap-1">
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("resourceVisibility.label")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={baseVisibility}
                      groupIds={baseGroupIds}
                      onChange={(next) => {
                        setBaseVisibility(next.visibility);
                        setBaseGroupIds(next.groupIds);
                      }}
                    />
                  </div>
                </ResourceVisibilityGate>
              </div>
              <KnowledgeBaseConfigFields
                key={`${editingBaseId ?? "create"}-${
                  baseDrawerOpen ? "open" : "closed"
                }`}
                value={baseConfig}
                globalDefaults={capability ?? undefined}
                isEditing={Boolean(editingBaseId)}
                onChange={setBaseConfig}
              />
            </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={() => setBaseDrawerOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="primary" onClick={() => void saveBase()}>
              {t(editingBaseId ? "common.save" : "common.create")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <KnowledgeSettingsDrawer
        title={t("knowledgeBases.settingsTitle")}
        placement="right"
        width={isMobile ? "100%" : 520}
        // Below antd's default dialog layer (1000) so confirm/progress modals
        // opened from inside this drawer always stack above it.
        zIndex={990}
        open={featureModalOpen}
        onClose={() => setFeatureModalOpen(false)}
        footer={
          <div className={DRAWER_FOOTER_CLASS}>
            <Button onClick={() => setFeatureModalOpen(false)}>
              {t("common.cancel")}
            </Button>
            {settingsTab === "advanced" ? (
              <Button
                type="primary"
                htmlType="submit"
                form={advancedSettingsFormId}
                loading={advancedSettingsSaving}
                disabled={!capability}
              >
                {t("common.save")}
              </Button>
            ) : (
              <Button
                type="primary"
                loading={featureSaving}
                disabled={
                  featureEnabledDraft
                    ? !featureModel ||
                      (featureBackend === "remote" && !featureProviderId) ||
                      (ocrEnabledDraft &&
                        ocrBackend === "remote" &&
                        (!ocrProviderId || !ocrModel)) ||
                      (rerankEnabledDraft &&
                        (!rerankProviderId || !rerankModel)) ||
                      (graphEnabledDraft &&
                        (!graphProviderId || !graphModel)) ||
                      (featureBackend === "onnx" &&
                        !catalog.find((model) => model.id === featureModel)
                          ?.downloaded) ||
                      featureOptionsLoading ||
                      onnxDownloading
                    : false
                }
                onClick={() => void saveFeature()}
              >
                {t("common.save")}
              </Button>
            )}
          </div>
        }
        tab={settingsTab}
        onTabChange={(key) => {
          if (!featureSaving && !advancedSettingsSaving) setSettingsTab(key);
        }}
        advanced={
          capability ? (
            <KnowledgeAdvancedSettingsForm
              id={advancedSettingsFormId}
              initialValues={capability}
              saving={advancedSettingsSaving}
              onSave={saveAdvancedSettings}
            />
          ) : (
            <Spin />
          )
        }
      >
        <div className={FORM_OPTIONS_CLASS}>
          <div className={FORM_OPTION_ROW_CLASS}>
            <div className={FORM_OPTION_COPY_CLASS}>
              <span className={SWITCH_LABEL_CLASS}>
                {t("knowledgeBases.settingsOpen")}
              </span>
              <span className={FORM_OPTION_HINT_CLASS}>
                {t("knowledgeBases.settingsLead")}
              </span>
            </div>
            <Switch
              size="small"
              checked={featureEnabledDraft}
              onChange={setFeatureEnabledDraft}
            />
          </div>
        </div>

        {featureEnabledDraft ? (
          <Spin spinning={featureOptionsLoading}>
            <div className="mt-4 flex flex-col gap-2">
              <div className={SETTINGS_FIELD_LABEL_CLASS}>
                {t("knowledgeBases.selectModel")}
              </div>
              <Radio.Group
                className={FEATURE_BACKEND_CLASS}
                value={featureBackend}
                onChange={(event) => {
                  setFeatureBackend(event.target.value);
                  setFeatureModel(undefined);
                }}
              >
                <Radio value="onnx">{t("knowledgeBases.localOnnx")}</Radio>
                <Radio value="remote">
                  {t("knowledgeBases.remoteEmbedding")}
                </Radio>
              </Radio.Group>
              {featureBackend === "remote" ? (
                <div className={FEATURE_FIELDS_CLASS}>
                  <MissingProviderNotice
                    stale={capability?.stale_reason}
                    storedId={capability?.provider_id}
                    draftId={featureProviderId}
                    model={capability?.selected_model || ""}
                    hintKey="providerMissingEmbedding"
                  />
                  <Select
                    value={featureProviderId}
                    onChange={(id) => {
                      setFeatureProviderId(id);
                      setFeatureModel(undefined);
                    }}
                    placeholder={t("knowledgeBases.selectProvider")}
                    options={withMissingProviderOption(
                      remoteProviders.map((provider) => ({
                        value: provider.provider_id,
                        label:
                          provider.provider_display_name?.trim() ||
                          provider.provider_name,
                      })),
                      capability?.stale_reason,
                      capability?.provider_id,
                      featureProviderId,
                      t("knowledgeBases.providerMissingOption", {
                        id: capability?.provider_id || "",
                      }),
                    )}
                    notFoundContent={t("knowledgeBases.noProviders")}
                  />
                  <div className={ONNX_MODEL_LIST_CLASS}>
                    {(
                      remoteProviders.find(
                        (provider) =>
                          provider.provider_id === featureProviderId,
                      )?.models ?? []
                    ).map((model) => {
                      const selected = featureModel === model.id;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          className={cn(
                            ONNX_MODEL_ITEM_CLASS,
                            selected && ONNX_MODEL_ITEM_ACTIVE_CLASS,
                          )}
                          onClick={() => setFeatureModel(model.id)}
                        >
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            {model.name}
                          </span>
                        </button>
                      );
                    })}
                    {featureProviderId &&
                    !(
                      capability?.stale_reason === "provider_not_found" &&
                      featureProviderId === capability.provider_id
                    ) &&
                    (remoteProviders.find(
                      (provider) => provider.provider_id === featureProviderId,
                    )?.models.length ?? 0) === 0 ? (
                      <span className={SETTINGS_HINT_CLASS}>
                        {t("knowledgeBases.noModels")}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className={ONNX_MODEL_LIST_CLASS}>
                  {catalog.map((model) => {
                    const selected = featureModel === model.id;
                    const size = formatSizeGb(model.size_gb);
                    const downloading =
                      onnxDownloading && downloadProgressModel === model.id;
                    return (
                      <div
                        key={model.id}
                        className={cn(
                          ONNX_MODEL_ITEM_CLASS,
                          selected && ONNX_MODEL_ITEM_ACTIVE_CLASS,
                        )}
                        onClick={() => setFeatureModel(model.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setFeatureModel(model.id);
                          }
                        }}
                        role="button"
                        tabIndex={0}
                      >
                        <div className={ONNX_MODEL_INFO_CLASS}>
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            {model.name}
                          </span>
                          <span className={ONNX_MODEL_META_CLASS}>
                            {model.recommended
                              ? t("knowledgeBases.recommended")
                              : null}
                            {model.recommended ? " · " : null}
                            {size
                              ? t("knowledgeBases.approxSize", { size })
                              : t("knowledgeBases.sizeUnknown")}
                            {model.downloaded
                              ? null
                              : ` · ${t("knowledgeBases.notDownloaded")}`}
                          </span>
                        </div>
                        {model.downloaded ? null : (
                          <Button
                            size="small"
                            icon={<Download size={14} />}
                            loading={downloading}
                            disabled={onnxDownloading && !downloading}
                            onClick={(event) => {
                              event.stopPropagation();
                              setFeatureModel(model.id);
                              void startOnnxDownload(model.id);
                            }}
                          >
                            {t("knowledgeBases.downloadModel")}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                  {catalog.length === 0 ? (
                    <span className={SETTINGS_HINT_CLASS}>
                      {t("knowledgeBases.noModels")}
                    </span>
                  ) : null}
                  {catalog.length > 0 && !onnxExpanded ? (
                    <Button
                      type="link"
                      loading={onnxExpanding}
                      className="h-9 p-0 text-muted-foreground"
                      onClick={() => void loadEmbeddingOptions(true)}
                    >
                      {t("knowledgeBases.showMoreOnnx")}
                    </Button>
                  ) : null}
                </div>
              )}
              {featureBackend === "onnx" && featureModel ? (
                <div className="mt-3 flex flex-col gap-1 rounded-md border border-border bg-background px-3 py-2.5">
                  <ReadinessRow
                    label={t("knowledgeBases.checkRuntime")}
                    ok={Boolean(capability?.checks.deps_available)}
                    okText={t("knowledgeBases.checkInstalled")}
                    failText={t("knowledgeBases.checkRuntimeMissing")}
                  />
                  <ReadinessRow
                    label={t("knowledgeBases.checkWeights")}
                    ok={Boolean(
                      catalog.find((model) => model.id === featureModel)
                        ?.downloaded,
                    )}
                    okText={t("knowledgeBases.checkDownloaded")}
                    failText={t("knowledgeBases.notDownloaded")}
                  />
                  <div className="flex items-center gap-1.5 text-xs leading-[1.6]">
                    <span className="min-w-[72px] flex-none text-muted-foreground">
                      {t("knowledgeBases.checkEncode")}
                    </span>
                    {onnxProbe ? (
                      <Typography.Text
                        type={onnxProbe.ok ? "success" : "danger"}
                      >
                        {onnxProbe.ok
                          ? t("knowledgeBases.probeOk", {
                              dim: onnxProbe.dim ?? "?",
                              ms: Math.round(onnxProbe.latency_ms ?? 0),
                            })
                          : onnxProbe.error ?? t("knowledgeBases.probeFailed")}
                      </Typography.Text>
                    ) : (
                      <Typography.Text type="secondary">
                        {t("knowledgeBases.probeIdle")}
                      </Typography.Text>
                    )}
                    <Button
                      type="link"
                      size="small"
                      loading={onnxProbing}
                      onClick={() => void runOnnxProbe()}
                    >
                      {t("knowledgeBases.probeRun")}
                    </Button>
                  </div>
                </div>
              ) : null}
              <span className={SETTINGS_HINT_CLASS}>
                {t("knowledgeBases.enableDescription")}
              </span>
              <Typography.Link onClick={() => navigate("/admin/models")}>
                {t("knowledgeBases.manageModels")}
              </Typography.Link>
              <div className={OCR_SETTINGS_CLASS}>
                <div className={FORM_OPTIONS_CLASS}>
                  <div className={FORM_OPTION_ROW_CLASS}>
                    <div className={FORM_OPTION_COPY_CLASS}>
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("knowledgeBases.ocrTitle")}
                      </span>
                      <span className={FORM_OPTION_HINT_CLASS}>
                        {t("knowledgeBases.ocrDescription")}
                      </span>
                    </div>
                    <Switch
                      size="small"
                      checked={ocrEnabledDraft}
                      onChange={setOcrEnabledDraft}
                    />
                  </div>
                </div>
                {ocrEnabledDraft ? (
                  <div className={FEATURE_FIELDS_CLASS}>
                    <Radio.Group
                      className={FEATURE_BACKEND_CLASS}
                      value={ocrBackend}
                      onChange={(event) => {
                        const backend = event.target.value as "onnx" | "remote";
                        setOcrBackend(backend);
                        setOcrModel(
                          backend === "onnx" ? "rapidocr" : undefined,
                        );
                        setOcrProviderId(undefined);
                      }}
                    >
                      <Radio value="onnx">{t("knowledgeBases.ocrLocal")}</Radio>
                      <Radio value="remote">
                        {t("knowledgeBases.ocrRemote")}
                      </Radio>
                    </Radio.Group>
                    {ocrBackend === "onnx" ? (
                      <div
                        className={cn(
                          ONNX_MODEL_ITEM_CLASS,
                          ONNX_MODEL_ITEM_ACTIVE_CLASS,
                        )}
                      >
                        <div className={ONNX_MODEL_INFO_CLASS}>
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            RapidOCR (ONNX)
                          </span>
                          <span className={ONNX_MODEL_META_CLASS}>
                            {t("knowledgeBases.ocrLocalHint")}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <Alert
                          type="warning"
                          showIcon
                          message={t("knowledgeBases.ocrRemotePrivacy")}
                        />
                        <MissingProviderNotice
                          stale={capability?.ocr.stale_reason}
                          storedId={capability?.ocr.provider_id}
                          draftId={ocrProviderId}
                          model={capability?.ocr.model || ""}
                          hintKey="providerMissingOcr"
                        />
                        <Select
                          value={ocrProviderId}
                          onChange={(id) => {
                            setOcrProviderId(id);
                            setOcrModel(undefined);
                          }}
                          placeholder={t("knowledgeBases.selectProvider")}
                          options={withMissingProviderOption(
                            ocrRemoteProviders.map((provider) => ({
                              value: provider.provider_id,
                              label:
                                provider.provider_display_name?.trim() ||
                                provider.provider_name,
                            })),
                            capability?.ocr.stale_reason,
                            capability?.ocr.provider_id,
                            ocrProviderId,
                            t("knowledgeBases.providerMissingOption", {
                              id: capability?.ocr.provider_id || "",
                            }),
                          )}
                          notFoundContent={t("knowledgeBases.ocrNoProviders")}
                        />
                        <Select
                          value={ocrModel}
                          onChange={setOcrModel}
                          placeholder={t("knowledgeBases.ocrSelectModel")}
                          options={(
                            ocrRemoteProviders.find(
                              (provider) =>
                                provider.provider_id === ocrProviderId,
                            )?.models ?? []
                          ).map((model) => ({
                            value: model.id,
                            label: model.name,
                          }))}
                          disabled={!ocrProviderId}
                          notFoundContent={t("knowledgeBases.ocrNoModels")}
                        />
                      </>
                    )}
                  </div>
                ) : null}
              </div>
              <div className={OCR_SETTINGS_CLASS}>
                <div className={FORM_OPTIONS_CLASS}>
                  <div className={FORM_OPTION_ROW_CLASS}>
                    <div className={FORM_OPTION_COPY_CLASS}>
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("knowledgeBases.rerankTitle")}
                      </span>
                      <span className={FORM_OPTION_HINT_CLASS}>
                        {t("knowledgeBases.rerankDescription")}
                      </span>
                    </div>
                    <Switch
                      size="small"
                      checked={rerankEnabledDraft}
                      onChange={setRerankEnabledDraft}
                    />
                  </div>
                </div>
                {rerankEnabledDraft ? (
                  <div className={FEATURE_FIELDS_CLASS}>
                    <MissingProviderNotice
                      stale={capability?.rerank?.stale_reason}
                      storedId={capability?.rerank?.provider_id}
                      draftId={rerankProviderId}
                      model={capability?.rerank?.model || ""}
                      hintKey="providerMissingRerank"
                    />
                    <Select
                      value={rerankProviderId}
                      onChange={(id) => {
                        setRerankProviderId(id);
                        setRerankModel(undefined);
                      }}
                      placeholder={t("knowledgeBases.selectProvider")}
                      options={withMissingProviderOption(
                        rerankProviders.map((provider) => ({
                          value: provider.provider_id,
                          label:
                            provider.provider_display_name?.trim() ||
                            provider.provider_name,
                        })),
                        capability?.rerank?.stale_reason,
                        capability?.rerank?.provider_id,
                        rerankProviderId,
                        t("knowledgeBases.providerMissingOption", {
                          id: capability?.rerank?.provider_id || "",
                        }),
                      )}
                      notFoundContent={t("knowledgeBases.rerankNoProviders")}
                    />
                    <Select
                      value={rerankModel}
                      onChange={setRerankModel}
                      placeholder={t("knowledgeBases.rerankSelectModel")}
                      options={(
                        rerankProviders.find(
                          (provider) =>
                            provider.provider_id === rerankProviderId,
                        )?.models ?? []
                      ).map((model) => ({
                        value: model.id,
                        label: model.name,
                      }))}
                      disabled={!rerankProviderId}
                    />
                    <span className={FORM_OPTION_HINT_CLASS}>
                      {t("knowledgeBases.rerankFallbackHint")}
                    </span>
                  </div>
                ) : null}
              </div>
              <div className={OCR_SETTINGS_CLASS}>
                <div className={FORM_OPTIONS_CLASS}>
                  <div className={FORM_OPTION_ROW_CLASS}>
                    <div className={FORM_OPTION_COPY_CLASS}>
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("knowledgeBases.graphSettingsTitle")}
                      </span>
                      <span className={FORM_OPTION_HINT_CLASS}>
                        {t("knowledgeBases.graphSettingsDescription")}
                      </span>
                    </div>
                    <Switch
                      size="small"
                      checked={graphEnabledDraft}
                      onChange={setGraphEnabledDraft}
                    />
                  </div>
                </div>
                {graphEnabledDraft ? (
                  <div className={FEATURE_FIELDS_CLASS}>
                    <div className={SETTINGS_FIELD_LABEL_CLASS}>
                      {t("knowledgeBases.graphModelLabel")}
                    </div>
                    <MissingProviderNotice
                      stale={capability?.graph?.stale_reason}
                      storedId={capability?.graph?.provider_id}
                      draftId={graphProviderId}
                      model={capability?.graph?.model || ""}
                      hintKey="providerMissingGraph"
                    />
                    <Select
                      value={graphProviderId}
                      onChange={(id) => {
                        setGraphProviderId(id);
                        setGraphModel(undefined);
                      }}
                      placeholder={t("knowledgeBases.selectProvider")}
                      options={withMissingProviderOption(
                        graphProviders.map((provider) => ({
                          value: provider.provider_id,
                          label:
                            provider.provider_display_name?.trim() ||
                            provider.provider_name,
                        })),
                        capability?.graph?.stale_reason,
                        capability?.graph?.provider_id,
                        graphProviderId,
                        t("knowledgeBases.providerMissingOption", {
                          id: capability?.graph?.provider_id || "",
                        }),
                      )}
                      notFoundContent={t("knowledgeBases.graphNoProviders")}
                    />
                    <div className={ONNX_MODEL_LIST_CLASS}>
                      {(
                        graphProviders.find(
                          (provider) =>
                            provider.provider_id === graphProviderId,
                        )?.models ?? []
                      ).map((model) => (
                        <button
                          key={model.id}
                          type="button"
                          className={cn(
                            ONNX_MODEL_ITEM_CLASS,
                            graphModel === model.id &&
                              ONNX_MODEL_ITEM_ACTIVE_CLASS,
                          )}
                          aria-pressed={graphModel === model.id}
                          onClick={() => setGraphModel(model.id)}
                        >
                          <span className={ONNX_MODEL_NAME_CLASS}>
                            {model.name}
                          </span>
                        </button>
                      ))}
                      {graphProviderId &&
                      !(
                        capability?.graph?.stale_reason ===
                          "provider_not_found" &&
                        graphProviderId === capability.graph.provider_id
                      ) &&
                      (graphProviders.find(
                        (provider) => provider.provider_id === graphProviderId,
                      )?.models.length ?? 0) === 0 ? (
                        <span className={SETTINGS_HINT_CLASS}>
                          {t("knowledgeBases.graphNoModels")}
                        </span>
                      ) : null}
                    </div>
                    <Alert
                      type="warning"
                      showIcon
                      message={t("knowledgeBases.graphSettingsPrivacy")}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </Spin>
        ) : null}
      </KnowledgeSettingsDrawer>
      <Modal
        open={downloadProgressOpen}
        title={t("models.localDownloadProgressTitle")}
        onCancel={dismissDownloadProgressToBackground}
        closable
        maskClosable
        destroyOnHidden={false}
        // Above modal.confirm (zIndexPopupBase + CONTAINER_MAX_OFFSET = 2000)
        // so this dialog is not covered while the confirm is closing.
        zIndex={2100}
        footer={
          <Button onClick={dismissDownloadProgressToBackground}>
            {t("models.localDownloadContinueBackground")}
          </Button>
        }
      >
        <div className="mb-2 text-[13px]">
          {downloadProgressLabel || downloadProgressModel}
        </div>
        <Progress percent={downloadProgress} status="active" />
        <span className={SETTINGS_HINT_CLASS}>
          {t("models.localDownloadBackgroundHint")}
        </span>
      </Modal>
    </PageShell.FillTabs>
  );
}
