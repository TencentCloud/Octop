import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import {
  Alert,
  App,
  Button,
  Drawer,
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
  Tag,
  Tooltip,
  Tree,
  Typography,
} from "antd";
import type { MenuProps, TreeDataNode } from "antd";
import type { InputRef } from "antd/es/input";
import { ResizableTable } from "@/components/ResizableTable";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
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
  ExternalLink,
  Search,
  Settings,
  Signpost,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import cx from "classnames";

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
  type KnowledgeGraphOptions,
  type KnowledgeOnnxModel,
} from "../../api/modules/knowledgeBases";
import {
  isUploadedAvatarUrl,
  KNOWLEDGE_AVATAR_PRESETS,
  ResourceAvatarPicker,
  avatarPickerStyles,
} from "../../components/AvatarPicker";
import {
  OctopCard,
  OctopCardChip,
  OctopCardChips,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardMoreBtn,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
  octopCardStyles,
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
import { formatBytes, formatSizeGb } from "../../utils/embeddingDownload";
import { fileTreeIconSpec } from "../../utils/fileTreeIcon";
import { formatServerDateTime } from "../../utils/formatMessageTime";
import { stripFrontmatter } from "../../utils/markdown";
import {
  extractMarkdownOutline,
  stripMdInlineMarks,
  type MdOutlineItem,
} from "./mdOutline";
import { setPendingAttachKnowledgeBaseId } from "../Chat/utils/pendingAttachKnowledgeBase";
import skillStyles from "../Agent/Skills/index.module.less";
import { KnowledgeBaseAvatar } from "./knowledgeIcons";
import {
  buildKnowledgeFileTree,
  buildKnowledgeMoveTree,
  isDirectKnowledgeChild,
  joinKnowledgePath,
  KNOWLEDGE_DOC_TREE_ROOT,
  knowledgeBasename,
  knowledgeBreadcrumb,
  knowledgeFileNameParts,
  knowledgeMoveKey,
  shouldOpenKnowledgeFolder,
  summarizeKnowledgeFolder,
  type KnowledgeFileTreeNode,
  type KnowledgeMoveTreeNode,
} from "./knowledgeFolder";
import { resolveKnowledgeDeepLink } from "./knowledgeDeepLink";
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
import styles from "./index.module.less";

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

function documentStatusStyle(
  status: KnowledgeDocument["status"],
): CSSProperties {
  if (status === "ready") return { color: "#088f50", background: "#e7f8f0" };
  if (status === "failed") return { color: "#d93026", background: "#fdecec" };
  if (status === "processing") {
    return { color: "#1a73e8", background: "#e8f0fe" };
  }
  return { color: "rgba(0,0,0,0.6)", background: "rgba(0,0,0,0.04)" };
}

function documentStatusColor(status: KnowledgeDocument["status"]) {
  if (status === "ready") return "success";
  if (status === "failed") return "error";
  if (status === "processing") return "processing";
  return "default";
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

const FOLDER_ICON_COLOR = "#d97706";

type DocTreeNode = TreeDataNode & { path: string; isDir: boolean };
type MoveTreeNode = TreeDataNode & { kbId: string; path: string };

function DocumentFormatIcon({
  filename,
  size = 14,
  className,
  isDir = false,
}: {
  filename: string;
  size?: number;
  className?: string;
  isDir?: boolean;
}) {
  const { Icon, color } = isDir
    ? { Icon: Folder, color: FOLDER_ICON_COLOR }
    : fileTreeIconSpec(filename);
  return (
    <span
      className={className ?? styles.docFormatIcon}
      style={{ color, background: `${color}14` }}
      aria-hidden
    >
      <Icon size={size} strokeWidth={2} />
    </span>
  );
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
    <div className={styles.onnxReadinessRow}>
      <span className={styles.onnxReadinessLabel}>{label}</span>
      {ok ? (
        <Check size={13} color="var(--fn-color-success)" />
      ) : (
        <X size={13} color="var(--fn-color-warning)" />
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
  const { t, i18n } = useTranslation();
  const { modal, message } = App.useApp();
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
  /** Documents of the other writable bases, loaded when the move dialog opens. */
  const [moveDocsByBase, setMoveDocsByBase] = useState<
    Record<string, KnowledgeDocument[]>
  >({});
  const [moveLoading, setMoveLoading] = useState(false);
  const [moving, setMoving] = useState(false);
  const [capability, setCapability] = useState<KnowledgeCapability | null>(
    null,
  );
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

  const previewableDocs = useMemo(
    () =>
      documents.filter(
        (document) => !document.is_dir && canPreviewKnowledgeDocument(document),
      ),
    [documents],
  );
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
      el.classList.add(styles.mdFindFlash);
      window.setTimeout(() => el.classList.remove(styles.mdFindFlash), 900);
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
  const fileCount = documents.filter((document) => !document.is_dir).length;
  const documentCap = knowledgeDocumentCap(
    selected?.max_documents,
    limits.max_docs_per_kb,
  );
  const isAtDocumentLimit = isKnowledgeDocumentLimitReached(
    fileCount,
    documentCap,
  );
  const folderEntries = documents
    .filter((document) =>
      isDirectKnowledgeChild(document.path || document.filename, currentFolder),
    )
    .sort((a, b) => {
      const dirDelta = Number(Boolean(b.is_dir)) - Number(Boolean(a.is_dir));
      if (dirDelta !== 0) return dirDelta;
      return knowledgeBasename(a.path || a.filename).localeCompare(
        knowledgeBasename(b.path || b.filename),
      );
    });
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
  const docTreeData = useMemo(() => {
    const toAntd = (node: KnowledgeFileTreeNode): DocTreeNode => ({
      key: node.path,
      path: node.path,
      isDir: true,
      isLeaf: !node.children?.length,
      title: (
        <span className={styles.docTreeNode}>
          <Folder size={13} className={styles.docTreeFolderIcon} aria-hidden />
          <span className={styles.docTreeName} title={node.name}>
            {node.name}
          </span>
        </span>
      ),
      children: node.children?.length ? node.children.map(toAntd) : undefined,
    });
    const root: DocTreeNode = {
      key: KNOWLEDGE_DOC_TREE_ROOT,
      path: "",
      isDir: true,
      isLeaf: false,
      title: (
        <span className={styles.docTreeNode}>
          <Folder size={13} className={styles.docTreeFolderIcon} aria-hidden />
          <span className={styles.docTreeName}>
            {t("knowledgeBases.documents")}
          </span>
        </span>
      ),
      children: buildKnowledgeFileTree(documents).map(toAntd),
    };
    return [root];
  }, [documents, t]);

  /** Bases the user can write to, in list order: the places an entry can move to. */
  const moveBases = useMemo(
    () => bases.filter((base) => canManageKnowledgeBase(base, user)),
    [bases, user],
  );

  /** Every writable base with its folders; where `moveTarget` cannot go is greyed out. */
  const moveTree = useMemo(() => {
    if (!moveTarget || !selected) return [];
    return buildKnowledgeMoveTree(
      moveBases,
      { ...moveDocsByBase, [selected.id]: documents },
      moveTarget,
      selected.id,
    );
  }, [documents, moveBases, moveDocsByBase, moveTarget, selected]);

  const moveTreeData = useMemo(() => {
    const iconFor = (node: KnowledgeMoveTreeNode) => {
      const base = node.path
        ? null
        : moveBases.find((row) => row.id === node.kbId);
      return base ? (
        <KnowledgeBaseAvatar
          iconUrl={base.icon_url}
          iconName={base.icon_name}
          size={14}
        />
      ) : (
        <Folder size={13} className={styles.docTreeFolderIcon} aria-hidden />
      );
    };
    const toAntd = (node: KnowledgeMoveTreeNode): MoveTreeNode => ({
      key: node.key,
      kbId: node.kbId,
      path: node.path,
      disabled: node.disabled,
      title: (
        <span className={styles.docTreeNode}>
          {iconFor(node)}
          <span className={styles.docTreeName} title={node.name}>
            {node.name}
          </span>
        </span>
      ),
      children: node.children.length ? node.children.map(toAntd) : undefined,
    });
    return moveTree.map(toAntd);
  }, [moveBases, moveTree]);

  /** Open the current base fully; other bases show just their name until expanded. */
  const moveExpandedKeys = useMemo(() => {
    const keys: string[] = [];
    const walk = (node: KnowledgeMoveTreeNode) => {
      keys.push(node.key);
      node.children.forEach(walk);
    };
    moveTree.filter((node) => node.kbId === selected?.id).forEach(walk);
    return keys;
  }, [moveTree, selected?.id]);

  const loadBases = useCallback(async () => {
    try {
      const rows = await knowledgeBasesApi.list();
      setBases(rows);
      setSelected((current) =>
        current && !rows.some((row) => row.id === current.id) ? null : current,
      );
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [t]);

  const loadCapability = useCallback(async () => {
    try {
      const nextCapability = await knowledgeBasesApi.getCapability();
      setCapability(nextCapability);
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
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.loadFailed"), t));
    }
  }, [t]);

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

  const loadDetail = useCallback(
    async (id: string, options?: { silent?: boolean }) => {
      const requestId = detailRequestGate.current.begin();
      if (!options?.silent) setDetailLoading(true);
      try {
        const [base, nextDocuments] = await Promise.all([
          knowledgeBasesApi.get(id),
          knowledgeBasesApi.listDocuments(id),
        ]);
        if (!detailRequestGate.current.isCurrent(requestId)) return;
        setSelected(base);
        setDocuments(nextDocuments);
      } catch (error) {
        if (!detailRequestGate.current.isCurrent(requestId)) return;
        if (isNotFoundApiError(error)) {
          setSelected(null);
          setDocuments([]);
          setInBase(false);
          return;
        }
        if (!options?.silent) {
          message.error(
            apiErrorMessage(error, t("knowledgeBases.loadFailed"), t),
          );
        }
      } finally {
        if (
          !options?.silent &&
          detailRequestGate.current.isCurrent(requestId)
        ) {
          setDetailLoading(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    setCurrentFolder("");
    setDocTreeExpanded([KNOWLEDGE_DOC_TREE_ROOT]);
  }, [selected?.id]);

  useEffect(() => {
    if (!graphAvailable && baseView === "graph") setBaseView("docs");
  }, [baseView, graphAvailable]);

  useEffect(() => {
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
  }, [currentFolder]);

  useEffect(() => {
    void Promise.all([loadBases(), loadCapability()]).finally(() =>
      setLoading(false),
    );
  }, [loadBases, loadCapability]);

  useEffect(() => {
    const indexing = documents.some(
      (document) =>
        !document.is_dir &&
        (document.status === "pending" || document.status === "processing"),
    );
    if (!selected || !indexing) return;
    const timer = window.setInterval(() => {
      void loadDetail(selected.id, { silent: true });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [documents, loadDetail, selected]);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadBases(),
        loadCapability(),
        selected ? loadDetail(selected.id) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const openBase = (base: KnowledgeBase, view: BaseView) => {
    setInBase(true);
    setBaseView(view);
    if (base.id !== selected?.id) {
      setSelected(base);
      setDocuments([]);
      setCurrentFolder("");
      void loadDetail(base.id);
    }
  };

  const selectBase = (base: KnowledgeBase) => openBase(base, "docs");

  const openBaseGraph = (base: KnowledgeBase) => openBase(base, "graph");

  const leaveBase = () => {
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
        if (selected?.id === next.id) await loadDetail(next.id);
      } else {
        setInBase(true);
        setBaseView("docs");
        await loadDetail(next.id);
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.saveFailed"), t));
    }
  };

  const deleteBase = async (base: KnowledgeBase) => {
    const deletedId = base.id;
    const deletingSelected = deletedId === selected?.id;
    if (deletingSelected) {
      detailRequestGate.current.begin();
      setSelected(null);
      setDocuments([]);
      setDetailLoading(false);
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

  const uploadDocuments = async (files: FileList | File[] | null) => {
    if (!selected || !files || !usable || isAtDocumentLimit) return;
    if (uploadInFlightRef.current) return;
    const baseId = selected.id;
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
    try {
      for (const [index, file] of chosen.entries()) {
        setUploadState({
          baseId,
          filename: file.name,
          index: index + 1,
          total: chosen.length,
          percent: 0,
        });
        await knowledgeBasesApi.uploadDocument(
          baseId,
          file,
          joinKnowledgePath(currentFolder, file.name),
          (percent) =>
            setUploadState((current) =>
              current &&
              current.baseId === baseId &&
              current.filename === file.name
                ? { ...current, percent }
                : current,
            ),
        );
        // Show each finished file while the remaining ones still upload.
        // Skip when the user has opened another base — loadDetail would
        // replace that view with this upload's base.
        if (index < chosen.length - 1 && selectedIdRef.current === baseId) {
          void loadDetail(baseId, { silent: true });
        }
      }
      if (selectedIdRef.current === baseId) {
        await loadDetail(baseId);
      }
      await loadBases();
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
    const name = folderName.trim();
    if (!name) return;
    try {
      await knowledgeBasesApi.createFolder(
        selected.id,
        joinKnowledgePath(currentFolder, name),
      );
      setFolderModalOpen(false);
      setFolderName("");
      await loadDetail(selected.id, { silent: true });
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.createFolderFailed"), t),
      );
    }
  };

  const addWebPage = async (action: "preview" | "add" = "add") => {
    if (!selected || webAction) return;
    const url = webUrl.trim();
    if (!url) return;
    setWebAction(action);
    try {
      if (action === "preview") {
        const preview = await knowledgeBasesApi.previewWebPage(
          selected.id,
          url,
        );
        if (selectedIdRef.current === selected.id) setWebPreview(preview);
        return;
      }
      await knowledgeBasesApi.addWebPage(selected.id, {
        preview_hash: webPreview?.preview_hash,
        url,
        ...(currentFolder ? { path: currentFolder } : {}),
      });
      message.success(t("knowledgeBases.addWebPageSuccess"));
      setWebModalOpen(false);
      setWebUrl("");
      if (selectedIdRef.current === selected.id)
        await loadDetail(selected.id, { silent: true });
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
    setRefreshingPage(documentId);
    const done = message.loading(t("knowledgeBases.refetchWebPagePending"), 0);
    try {
      const { changed } = await knowledgeBasesApi.refetchWebPage(
        selected.id,
        documentId,
      );
      message.success(
        t(
          changed
            ? "knowledgeBases.refetchWebPageSuccess"
            : "knowledgeBases.refetchWebPageUnchanged",
        ),
      );
      if (selectedIdRef.current === selected.id)
        await loadDetail(selected.id, { silent: true });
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
    const trimmed = renameName.trim();
    if (!trimmed) return;
    const current = knowledgeBasename(
      renameTarget.path || renameTarget.filename,
    );
    const next = renameTarget.is_dir
      ? trimmed
      : `${trimmed}${knowledgeFileNameParts(current).suffix}`;
    if (next === current) {
      setRenameModalOpen(false);
      return;
    }
    const renamingFile = !renameTarget.is_dir;
    try {
      await knowledgeBasesApi.renameDocument(
        selected.id,
        renameTarget.id,
        next,
      );
      setRenameModalOpen(false);
      setRenameTarget(null);
      setRenameName("");
      if (previewDocId === renameTarget.id) setPreviewFilename(next);
      await loadDetail(selected.id);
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

  const openMoveEntry = async (document: KnowledgeDocument) => {
    setMoveTarget(document);
    setMoveDestination(null);
    const others = moveBases.filter((base) => base.id !== selected?.id);
    if (!others.length) {
      setMoveDocsByBase({});
      return;
    }
    setMoveLoading(true);
    const loaded = await Promise.allSettled(
      others.map((base) => knowledgeBasesApi.listDocuments(base.id)),
    );
    const byBase: Record<string, KnowledgeDocument[]> = {};
    loaded.forEach((result, index) => {
      if (result.status === "fulfilled")
        byBase[others[index].id] = result.value;
    });
    setMoveDocsByBase(byBase);
    setMoveLoading(false);
  };

  const moveEntry = async () => {
    if (!selected || !moveTarget || moveDestination === null) return;
    setMoving(true);
    try {
      await knowledgeBasesApi.moveDocument(
        selected.id,
        moveTarget.id,
        moveDestination.path,
        moveDestination.kbId,
      );
      setMoveTarget(null);
      await loadDetail(selected.id);
      const destBase = bases.find((base) => base.id === moveDestination.kbId);
      if (destBase && destBase.id !== selected.id) {
        await loadBases();
        message.success(
          t("knowledgeBases.moveSuccessTo", { name: destBase.name }),
        );
      } else {
        message.success(t("knowledgeBases.moveSuccess"));
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.moveFailed"), t));
    } finally {
      setMoving(false);
    }
  };

  const deleteDocument = async (documentId: string) => {
    if (!selected) return;
    try {
      await knowledgeBasesApi.deleteDocument(selected.id, documentId);
      await loadDetail(selected.id);
      await loadBases();
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.deleteFailed"), t),
      );
    }
  };

  const rebuildDocument = async (documentId: string) => {
    if (!selected) return;
    try {
      await knowledgeBasesApi.reindexDocument(selected.id, documentId);
      message.success(t("knowledgeBases.rebuildDocumentSuccess"));
      await loadDetail(selected.id);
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

  const openDocumentPreview = async (
    document: KnowledgeDocument,
    mode: "file" | "chunks" = "file",
  ) => {
    if (!selected || document.is_dir) return;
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
    if (mode === "chunks" || !filePreview) {
      void loadDocumentChunks(selected.id, document.id);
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
          selected.id,
          document.id,
        );
        if (abort.signal.aborted) return;
        setPreviewFilename(payload.filename);
        setPreviewText(
          payload.text.trim() ? payload.text : t("knowledgeBases.previewEmpty"),
        );
      } else {
        const preview = await knowledgeBasesApi.previewDocument(
          selected.id,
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

  // Depend on selected.id (not the whole selected object). Silent indexing
  // polls call setSelected(base) every 2.5s with a new object reference; that
  // used to recreate fetchBlob and re-run DocumentPreviewCore's load effect,
  // aborting slow Office parsers (docx/pptx/xlsx) while fast PDF survived.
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

    if (selected?.id !== kb) {
      selectBase(base);
      return;
    }

    if (detailLoading) return;

    const resolved = resolveKnowledgeDeepLink({
      kb,
      doc,
      bases,
      documents,
    });
    if (!resolved) {
      deepLinkConsumedRef.current = key;
      message.error(t("chat.citationDeepLinkFailed"));
      clearDeepLinkParams();
      return;
    }

    deepLinkConsumedRef.current = key;
    setCurrentFolder(resolved.folder);
    const full = documents.find((row) => row.id === resolved.document.id);
    if (full) {
      void openDocumentPreview(full);
    }
    clearDeepLinkParams();
    // selectBase / openDocumentPreview are stable-enough for this one-shot deep link;
    // including them would re-fire while loadDetail is in flight.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deep-link one-shot
  }, [
    bases,
    detailLoading,
    documents,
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
    setTextEditorSaving(true);
    try {
      if (textEditorMode === "create") {
        await knowledgeBasesApi.createTextDocument(selected.id, {
          name: values.name,
          format: values.format,
          content: values.content,
          path: currentFolder || undefined,
        });
        message.success(t("knowledgeBases.createFileSuccess"));
      } else if (textEditorDocId) {
        await knowledgeBasesApi.updateTextDocument(
          selected.id,
          textEditorDocId,
          values.content,
        );
        message.success(t("knowledgeBases.editDocumentSuccess"));
      }
      setTextEditorOpen(false);
      await loadDetail(selected.id);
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
        onOk: () => deleteDocument(document.id),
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
            setCurrentFolder(document.path || document.filename);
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
        <span className={styles.filenameHover}>
          <span
            className={cx(styles.filenameText, nameClass)}
            title={document.path || name}
          >
            {name}
          </span>
          {showRename && canWriteSelected && !document.is_dir ? (
            <Tooltip title={t("knowledgeBases.renameFile")}>
              <button
                type="button"
                className={styles.filenameRenameBtn}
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
        {ext ? <span className={styles.docExtBadge}>{ext}</span> : null}
      </>
    );
  };

  const showEnableGuide = !loading && !usable;
  const showEmptyGuide = !loading && usable && bases.length === 0;
  const emptyLayoutClassName = styles.emptyLayout;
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
          <div className={styles.centered}>
            <Spin />
          </div>
        </div>
      ) : (
        <Tabs
          className={styles.pageTabs}
          activeKey={pageTab}
          onChange={(key) => setPageTab(key as "mine" | "memory")}
          items={[
            {
              key: "mine",
              label: <TabLabel>{t("knowledgeBases.myBases")}</TabLabel>,
              children: showEnableGuide ? (
                <div className={emptyLayoutClassName}>
                  <StreamSetupGuide
                    className={styles.emptyGuide}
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
                    className={styles.emptyGuide}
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
                <section className={styles.baseWorkspace}>
                  {detailLoading ? (
                    <div className={styles.detailLoading}>
                      <Spin />
                    </div>
                  ) : null}
                  {selected ? (
                    <div
                      className={cx(
                        styles.detailBody,
                        baseView === "docs" &&
                          dragActive &&
                          styles.detailBodyDropActive,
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
                        <div className={styles.dropOverlay} aria-hidden>
                          <FileUp size={36} strokeWidth={1.75} />
                          <span>{t("knowledgeBases.dropToUpload")}</span>
                        </div>
                      ) : null}
                      <div
                        className={cx(
                          skillStyles.gridToolbar,
                          styles.docsToolbar,
                        )}
                      >
                        <div className={styles.toolbarStart}>
                          <button
                            type="button"
                            className={styles.mobileBack}
                            onClick={leaveBase}
                            aria-label={t("knowledgeBases.backToList")}
                          >
                            <ChevronLeft size={18} />
                          </button>
                          <nav
                            className={styles.pathBreadcrumb}
                            aria-label={t("knowledgeBases.pathBreadcrumb")}
                          >
                            <Signpost
                              size={14}
                              className={styles.pathBreadcrumbIcon}
                              aria-hidden
                            />
                            {folderCrumbs.map((seg, index) => {
                              const isLast = index === folderCrumbs.length - 1;
                              return (
                                <span
                                  key={`${seg.path}:${index}`}
                                  className={styles.pathBreadcrumbSegment}
                                >
                                  {index > 0 ? (
                                    <span
                                      className={styles.pathBreadcrumbSep}
                                      aria-hidden
                                    >
                                      /
                                    </span>
                                  ) : null}
                                  {isLast ? (
                                    <span
                                      className={styles.pathBreadcrumbCurrent}
                                      title={seg.label}
                                    >
                                      <span
                                        className={styles.pathBreadcrumbLabel}
                                      >
                                        {seg.label}
                                      </span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className={styles.pathBreadcrumbLink}
                                      onClick={() => {
                                        setCurrentFolder(seg.path);
                                        if (baseView === "graph") {
                                          setBaseView("docs");
                                        }
                                      }}
                                      title={seg.label}
                                    >
                                      <span
                                        className={styles.pathBreadcrumbLabel}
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
                              className={styles.baseViewSwitch}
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
                        <div className={skillStyles.gridToolbarRight}>
                          {baseView === "docs" ? (
                            <Segmented
                              size="small"
                              value={docsView}
                              onChange={onDocsViewChange}
                              options={[
                                {
                                  value: "card",
                                  label: (
                                    <span className={skillStyles.viewModeLabel}>
                                      <LayoutGrid size={14} />
                                      {t("knowledgeBases.viewCard")}
                                    </span>
                                  ),
                                },
                                {
                                  value: "table",
                                  label: (
                                    <span className={skillStyles.viewModeLabel}>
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
                              className={styles.graphToolbarActions}
                            />
                          ) : null}
                          {baseView === "docs" ? (
                            <>
                              <input
                                ref={uploadRef}
                                className={styles.fileInput}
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
                                  icon={<FilePlus size={14} />}
                                  disabled={isAtDocumentLimit}
                                  onClick={openCreateTextDocument}
                                >
                                  {t("knowledgeBases.createFile")}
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
                        <div className={styles.graphPane}>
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
                          <div className={styles.docsPathRow}>
                            <span
                              className={cx(
                                skillStyles.gridCount,
                                styles.docsCount,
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
                                className={styles.uploadHint}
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
                            className={cx(
                              styles.docsSplit,
                              !isMobile && styles.docsSplitFramed,
                            )}
                          >
                            {!isMobile && !docTreeCollapsed ? (
                              <aside
                                className={styles.docTreePane}
                                style={{ width: docTreeWidth }}
                                aria-label={t("knowledgeBases.docTree")}
                              >
                                <div className={styles.docTreeHeader}>
                                  {t("knowledgeBases.folderTreeTitle")}
                                </div>
                                <div className={styles.docTreeScroll}>
                                  <Tree
                                    blockNode
                                    treeData={docTreeData}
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
                                      setCurrentFolder(node.path);
                                    }}
                                  />
                                </div>
                              </aside>
                            ) : null}
                            {!isMobile ? (
                              <div
                                data-split-divider=""
                                className={cx(
                                  styles.docTreeDivider,
                                  docTreeCollapsed &&
                                    styles.docTreeDividerCollapsed,
                                )}
                              >
                                {!docTreeCollapsed ? (
                                  <div
                                    className={styles.docTreeResize}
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
                                    className={styles.docTreeToggle}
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
                            <div className={styles.docsMain}>
                              {uploadingThisBase && uploadState ? (
                                <div
                                  className={styles.uploadProgress}
                                  aria-live="polite"
                                >
                                  <Typography.Text
                                    className={styles.uploadProgressLabel}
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
                                  className={styles.limitAlert}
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
                              {folderEntries.length === 0 ? (
                                !currentFolder && documents.length === 0 ? (
                                  <StreamSetupGuide
                                    className={styles.emptyGuide}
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
                              ) : showDocsCards ? (
                                <OctopCardGrid className={styles.docCardGrid}>
                                  {folderEntries.map((document) => {
                                    const name = knowledgeBasename(
                                      document.path || document.filename,
                                    );
                                    if (document.is_dir) {
                                      const summary = summarizeKnowledgeFolder(
                                        document,
                                        documents,
                                      );
                                      const updatedLabel =
                                        summary.updatedAt > 0
                                          ? formatServerDateTime(
                                              summary.updatedAt,
                                              timeZone,
                                            )
                                          : "";
                                      const previewItems =
                                        summary.previewNames.join(
                                          i18n.language?.startsWith("zh")
                                            ? "、"
                                            : ", ",
                                        );
                                      const previewText =
                                        summary.previewNames.length === 0
                                          ? ""
                                          : summary.moreCount > 0
                                          ? t(
                                              "knowledgeBases.folderPreviewMore",
                                              {
                                                items: previewItems,
                                                count: summary.moreCount,
                                              },
                                            )
                                          : t(
                                              "knowledgeBases.folderPreviewItems",
                                              { items: previewItems },
                                            );
                                      return (
                                        <OctopCard
                                          key={document.id}
                                          className={styles.docEntryCard}
                                          aria-label={name}
                                          clickable
                                          onClick={(event) => {
                                            if (
                                              shouldOpenKnowledgeFolder(
                                                true,
                                                event,
                                              )
                                            ) {
                                              setCurrentFolder(
                                                document.path ||
                                                  document.filename,
                                              );
                                            }
                                          }}
                                        >
                                          <OctopCardHeader centered>
                                            <OctopCardIcon
                                              aria-hidden
                                              style={{
                                                color: FOLDER_ICON_COLOR,
                                                background: `${FOLDER_ICON_COLOR}14`,
                                              }}
                                            >
                                              <Folder
                                                size={22}
                                                strokeWidth={2}
                                              />
                                            </OctopCardIcon>
                                            <OctopCardTitleBlock>
                                              <OctopCardNameRow>
                                                {renderEntryName(
                                                  document,
                                                  octopCardStyles.name,
                                                  {
                                                    extension: false,
                                                    rename: false,
                                                  },
                                                )}
                                                <OctopCardState
                                                  style={{
                                                    color: FOLDER_ICON_COLOR,
                                                    background: `${FOLDER_ICON_COLOR}14`,
                                                  }}
                                                >
                                                  {t("knowledgeBases.folder")}
                                                </OctopCardState>
                                              </OctopCardNameRow>
                                            </OctopCardTitleBlock>
                                            <OctopCardHeaderActions data-kb-doc-actions="">
                                              {renderDocumentMenu(document)}
                                            </OctopCardHeaderActions>
                                          </OctopCardHeader>
                                          <div className={styles.docFacts}>
                                            <div className={styles.docFactRow}>
                                              <span>
                                                {t(
                                                  "knowledgeBases.folderFileCount",
                                                  { count: summary.fileCount },
                                                )}
                                              </span>
                                              {summary.subfolderCount > 0 ? (
                                                <>
                                                  <span
                                                    className={
                                                      styles.docFactDot
                                                    }
                                                    aria-hidden
                                                  >
                                                    ·
                                                  </span>
                                                  <span>
                                                    {t(
                                                      "knowledgeBases.folderSubfolderCount",
                                                      {
                                                        count:
                                                          summary.subfolderCount,
                                                      },
                                                    )}
                                                  </span>
                                                </>
                                              ) : null}
                                              {updatedLabel ? (
                                                <span
                                                  className={styles.docFactTime}
                                                  title={updatedLabel}
                                                >
                                                  {updatedLabel}
                                                </span>
                                              ) : null}
                                            </div>
                                          </div>
                                          <p
                                            className={cx(
                                              styles.docExcerpt,
                                              !previewText &&
                                                styles.docExcerptEmpty,
                                            )}
                                            title={previewText || undefined}
                                          >
                                            {previewText ||
                                              t(
                                                "knowledgeBases.folderEmptyExcerpt",
                                              )}
                                          </p>
                                          <OctopCardFooter>
                                            <OctopCardFooterStart>
                                              <OctopCardHint>
                                                {t(
                                                  "knowledgeBases.clickToOpenFolder",
                                                )}
                                              </OctopCardHint>
                                            </OctopCardFooterStart>
                                          </OctopCardFooter>
                                        </OctopCard>
                                      );
                                    }
                                    const spec = fileTreeIconSpec(name);
                                    const FormatIcon = spec.Icon;
                                    const typeLabel =
                                      fileExtensionLabel(name) ||
                                      t("knowledgeBases.file");
                                    const updatedLabel = formatServerDateTime(
                                      document.updated_at,
                                      timeZone,
                                    );
                                    const excerpt =
                                      document.chunk_excerpt?.trim() || "";
                                    return (
                                      <OctopCard
                                        key={document.id}
                                        className={styles.docEntryCard}
                                      >
                                        <OctopCardHeader centered>
                                          <Tooltip
                                            title={
                                              <span>
                                                {name}
                                                <br />
                                                {t(
                                                  "knowledgeBases.fileType",
                                                )}{" "}
                                                {typeLabel}
                                              </span>
                                            }
                                          >
                                            <span className={styles.docIconTip}>
                                              <OctopCardIcon
                                                style={{
                                                  color: spec.color,
                                                  background: `${spec.color}14`,
                                                }}
                                              >
                                                <FormatIcon
                                                  size={22}
                                                  strokeWidth={2}
                                                />
                                              </OctopCardIcon>
                                            </span>
                                          </Tooltip>
                                          <OctopCardTitleBlock>
                                            <OctopCardNameRow>
                                              {renderEntryName(
                                                document,
                                                octopCardStyles.name,
                                                {
                                                  extension: false,
                                                  rename: false,
                                                },
                                              )}
                                              <Tooltip
                                                title={
                                                  document.error_message ||
                                                  t(
                                                    `knowledgeBases.statuses.${document.status}`,
                                                  )
                                                }
                                              >
                                                <OctopCardState
                                                  style={documentStatusStyle(
                                                    document.status,
                                                  )}
                                                >
                                                  {t(
                                                    `knowledgeBases.statusesShort.${document.status}`,
                                                  )}
                                                </OctopCardState>
                                              </Tooltip>
                                            </OctopCardNameRow>
                                          </OctopCardTitleBlock>
                                          <OctopCardHeaderActions>
                                            {renderDocumentMenu(document)}
                                          </OctopCardHeaderActions>
                                        </OctopCardHeader>
                                        <div className={styles.docFacts}>
                                          <div className={styles.docFactRow}>
                                            <span>
                                              {formatBytes(document.byte_size)}
                                            </span>
                                            <span
                                              className={styles.docFactDot}
                                              aria-hidden
                                            >
                                              ·
                                            </span>
                                            <span>
                                              {t("knowledgeBases.chunkCount", {
                                                count: document.chunk_count,
                                              })}
                                            </span>
                                            <span
                                              className={styles.docFactTime}
                                              title={updatedLabel}
                                            >
                                              {updatedLabel}
                                            </span>
                                          </div>
                                        </div>
                                        <p
                                          className={cx(
                                            styles.docExcerpt,
                                            !excerpt && styles.docExcerptEmpty,
                                          )}
                                          title={excerpt || undefined}
                                        >
                                          {excerpt ||
                                            t(
                                              "knowledgeBases.chunkExcerptEmpty",
                                            )}
                                        </p>
                                        <OctopCardFooter>
                                          <OctopCardFooterStart>
                                            <OctopCardChips
                                              data-kb-doc-actions=""
                                              onClick={(event) =>
                                                event.stopPropagation()
                                              }
                                            >
                                              {renderDocumentQuickActions(
                                                document,
                                                "start",
                                              )}
                                            </OctopCardChips>
                                          </OctopCardFooterStart>
                                          <OctopCardFooterRight
                                            data-kb-doc-actions=""
                                            onClick={(event) =>
                                              event.stopPropagation()
                                            }
                                          >
                                            {renderDocumentQuickActions(
                                              document,
                                              "end",
                                            )}
                                          </OctopCardFooterRight>
                                        </OctopCardFooter>
                                      </OctopCard>
                                    );
                                  })}
                                </OctopCardGrid>
                              ) : (
                                <ResizableTable
                                  storageKey="kb-documents"
                                  size="small"
                                  rowKey="id"
                                  pagination={false}
                                  scroll={{ x: 720 }}
                                  dataSource={folderEntries}
                                  onRow={(document) => ({
                                    onClick: document.is_dir
                                      ? (event) => {
                                          if (
                                            !shouldOpenKnowledgeFolder(
                                              true,
                                              event,
                                            )
                                          ) {
                                            return;
                                          }
                                          setCurrentFolder(
                                            document.path || document.filename,
                                          );
                                        }
                                      : undefined,
                                  })}
                                  locale={{
                                    emptyText: t(
                                      "knowledgeBases.emptyDocuments",
                                    ),
                                  }}
                                  columns={[
                                    {
                                      title: t("knowledgeBases.filename"),
                                      key: "filename",
                                      ellipsis: true,
                                      render: (_, document) => {
                                        const name = knowledgeBasename(
                                          document.path || document.filename,
                                        );
                                        return (
                                          <span
                                            className={styles.tableFilename}
                                          >
                                            <DocumentFormatIcon
                                              filename={name}
                                              size={13}
                                              className={styles.docTableIcon}
                                              isDir={document.is_dir}
                                            />
                                            {renderEntryName(document)}
                                          </span>
                                        );
                                      },
                                    },
                                    {
                                      title: t("knowledgeBases.entryType"),
                                      key: "entry_type",
                                      width: 88,
                                      render: (_, document) =>
                                        document.is_dir
                                          ? t("knowledgeBases.folder")
                                          : t("knowledgeBases.file"),
                                    },
                                    {
                                      title: t("knowledgeBases.status"),
                                      key: "status",
                                      width: 100,
                                      render: (_, document) =>
                                        document.is_dir ? (
                                          "—"
                                        ) : (
                                          <Tooltip
                                            title={
                                              document.error_message ||
                                              undefined
                                            }
                                          >
                                            <Tag
                                              color={documentStatusColor(
                                                document.status,
                                              )}
                                            >
                                              {t(
                                                `knowledgeBases.statusesShort.${document.status}`,
                                              )}
                                            </Tag>
                                          </Tooltip>
                                        ),
                                    },
                                    {
                                      title: t("knowledgeBases.chunks"),
                                      dataIndex: "chunk_count",
                                      key: "chunk_count",
                                      width: 80,
                                      render: (chunkCount: number, document) =>
                                        document.is_dir ? (
                                          "—"
                                        ) : (
                                          <button
                                            type="button"
                                            className={styles.chunkCountButton}
                                            disabled={!chunkCount}
                                            onClick={(event) => {
                                              event.stopPropagation();
                                              void openDocumentPreview(
                                                document,
                                                "chunks",
                                              );
                                            }}
                                          >
                                            {chunkCount}
                                          </button>
                                        ),
                                    },
                                    {
                                      title: t("knowledgeBases.updatedAt"),
                                      dataIndex: "updated_at",
                                      key: "updated_at",
                                      width: 170,
                                      render: (updatedAt: number) =>
                                        formatServerDateTime(
                                          updatedAt,
                                          timeZone,
                                        ),
                                    },
                                    {
                                      title: t("common.actions"),
                                      key: "actions",
                                      width: 280,
                                      render: (_, document) => (
                                        <div
                                          className={styles.tableActions}
                                          data-kb-doc-actions=""
                                          onClick={(event) =>
                                            event.stopPropagation()
                                          }
                                        >
                                          <OctopCardChips>
                                            {renderDocumentQuickActions(
                                              document,
                                            )}
                                          </OctopCardChips>
                                          {renderDocumentMenu(document)}
                                        </div>
                                      ),
                                    },
                                  ]}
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
                <div className={styles.catalog}>
                  <div className={styles.catalogToolbar}>
                    <span className={styles.gridCount}>
                      {t("knowledgeBases.totalBases", {
                        count: visibleBases.length,
                      })}
                    </span>
                    <div className={styles.catalogToolbarRight}>
                      <Input
                        className={styles.catalogSearch}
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
                              <span className={styles.viewModeLabel}>
                                <LayoutGrid size={14} />
                                {t("knowledgeBases.viewCard")}
                              </span>
                            ),
                          },
                          {
                            value: "table",
                            label: (
                              <span className={styles.viewModeLabel}>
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
                          className={styles.toolbarIconBtn}
                          disabled={refreshing}
                          onClick={() => void refresh()}
                        >
                          <RefreshCw
                            size={14}
                            className={refreshing ? styles.spinning : undefined}
                          />
                        </button>
                      </Tooltip>
                      <button
                        type="button"
                        className={styles.toolbarBtnPrimary}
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
                            <span className={styles.tableFilename}>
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
                              className={styles.tableActions}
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
          <div className={styles.previewModalTitleRow}>
            <span
              className={styles.previewModalTitleText}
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
              <span className={styles.previewModalNav}>
                <Tooltip title={t("knowledgeBases.previewPrev")}>
                  <button
                    type="button"
                    className={styles.previewModalExpandBtn}
                    aria-label={t("knowledgeBases.previewPrev")}
                    disabled={previewNavIndex <= 0}
                    onClick={() => {
                      const prev = previewableDocs[previewNavIndex - 1];
                      if (prev) void openDocumentPreview(prev);
                    }}
                  >
                    <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                  </button>
                </Tooltip>
                <span className={styles.previewModalNavMeta}>
                  {previewNavIndex + 1} / {previewableDocs.length}
                </span>
                <Tooltip title={t("knowledgeBases.previewNext")}>
                  <button
                    type="button"
                    className={styles.previewModalExpandBtn}
                    aria-label={t("knowledgeBases.previewNext")}
                    disabled={previewNavIndex >= previewableDocs.length - 1}
                    onClick={() => {
                      const next = previewableDocs[previewNavIndex + 1];
                      if (next) void openDocumentPreview(next);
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
                className={styles.previewModalExpandBtn}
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
                className={styles.previewModalExpandBtn}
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
        className={previewMaximized ? styles.previewModalMaximized : undefined}
        wrapClassName={styles.previewModalWrap}
        style={
          previewMaximized
            ? { top: 0, maxWidth: "100vw" }
            : // Cap the dialog itself (antd paddings + responsive margins from
              // styles/layout.css stack on top of the content max-height).
              { maxHeight: "calc(100vh - 48px)" }
        }
        classNames={{
          content: previewMaximized
            ? styles.previewModalContentMaximized
            : styles.previewModalContent,
        }}
        styles={{
          // Mobile modal margins otherwise size the header to its long filename.
          header: { width: "100%", minWidth: 0 },
          body: {
            // Desired height only — the content flex column + max-height
            // (see .previewModalContent) shrinks this when the viewport
            // cannot fit it, so the wrap never grows a scrollbar.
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
          <div className={styles.chunkList}>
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
            className={styles.richPreviewBody}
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
          <div className={styles.mdPreviewWrap} data-preview-fullscreen-root="">
            <div className={styles.mdPreviewToolbar}>
              <Tooltip
                title={
                  mdOutlineItems.length === 0
                    ? t("knowledgeBases.mdOutlineEmpty")
                    : t("knowledgeBases.mdOutline")
                }
              >
                <span className={styles.mdOutlineToggleHost}>
                  <button
                    type="button"
                    className={styles.previewModalExpandBtn}
                    aria-label={t("knowledgeBases.mdOutline")}
                    disabled={mdOutlineItems.length === 0}
                    onClick={() => setMdOutlineOpen((v) => !v)}
                  >
                    <ListTree size={14} strokeWidth={2} aria-hidden />
                  </button>
                </span>
              </Tooltip>
              {mdOutlineItems.length > 0 ? (
                <span className={styles.mdPreviewMeta}>
                  {t("knowledgeBases.mdOutlineCount", {
                    count: mdOutlineItems.length,
                  })}
                </span>
              ) : null}
              <span className={styles.mdPreviewToolbarSpacer} />
              {mdFindOpen ? (
                <span className={styles.mdFindBar}>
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
                    className={styles.mdFindInput}
                  />
                  <span className={styles.mdPreviewMeta}>
                    {mdFindHitCount === 0
                      ? "0"
                      : `${Math.min(
                          mdFindIndex + 1,
                          mdFindHitCount,
                        )} / ${mdFindHitCount}`}
                  </span>
                  <button
                    type="button"
                    className={styles.previewModalExpandBtn}
                    aria-label={t("knowledgeBases.mdFindPrev")}
                    disabled={mdFindHitCount === 0}
                    onClick={() => jumpMdFind(-1)}
                  >
                    <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={styles.previewModalExpandBtn}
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
                    className={styles.previewModalExpandBtn}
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
            <div className={styles.mdPreviewRow}>
              {mdOutlineOpen && mdOutlineItems.length > 0 && !isMobile ? (
                <nav
                  className={styles.mdOutlinePanel}
                  aria-label={t("knowledgeBases.mdOutline")}
                >
                  {mdOutlineItems.map((item, index) => (
                    <button
                      key={index}
                      type="button"
                      className={cx(
                        styles.mdOutlineItem,
                        index === mdActiveOutlineIndex &&
                          styles.mdOutlineItemActive,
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
                <Drawer
                  title={t("knowledgeBases.mdOutline")}
                  placement="left"
                  open={mdOutlineOpen && mdOutlineItems.length > 0}
                  onClose={() => setMdOutlineOpen(false)}
                  width={280}
                  destroyOnHidden
                >
                  {mdOutlineItems.map((item, index) => (
                    <button
                      key={index}
                      type="button"
                      className={cx(
                        styles.mdOutlineItem,
                        index === mdActiveOutlineIndex &&
                          styles.mdOutlineItemActive,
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
                </Drawer>
              ) : null}
              <div className={styles.mdPreviewBody} ref={mdBodyRef}>
                {previewLoading ? (
                  <DocumentPreviewLoading phase="file" />
                ) : previewText.trim() &&
                  previewText !== t("knowledgeBases.previewEmpty") ? (
                  <Markdown content={stripFrontmatter(previewText)} />
                ) : (
                  <span className={styles.mdPreviewEmpty}>
                    {t("knowledgeBases.previewEmpty")}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : previewLoading ? (
          <DocumentPreviewLoading phase="file" />
        ) : (
          <pre className={styles.previewBody}>{previewText}</pre>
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
        <p className={styles.settingsHint}>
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
            <pre className={styles.previewBody} style={{ maxHeight: "32vh" }}>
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

      <Modal
        title={t("knowledgeBases.moveTitle", {
          name: moveTarget
            ? knowledgeBasename(moveTarget.path || moveTarget.filename)
            : "",
        })}
        open={moveTarget !== null}
        onCancel={() => setMoveTarget(null)}
        onOk={() => void moveEntry()}
        okText={t("knowledgeBases.moveConfirm")}
        okButtonProps={{ disabled: moveDestination === null }}
        confirmLoading={moving}
        cancelText={t("common.cancel")}
        destroyOnHidden
      >
        <p className={styles.moveHint}>{t("knowledgeBases.moveHint")}</p>
        <div className={styles.moveTree}>
          {moveLoading ? (
            <div className={styles.centered}>
              <Spin />
            </div>
          ) : (
            <Tree
              blockNode
              defaultExpandedKeys={moveExpandedKeys}
              treeData={moveTreeData}
              selectedKeys={
                moveDestination === null
                  ? []
                  : [
                      knowledgeMoveKey(
                        moveDestination.kbId,
                        moveDestination.path,
                      ),
                    ]
              }
              onSelect={(_keys, info) => {
                const node = info.node as MoveTreeNode;
                setMoveDestination(
                  info.selected ? { kbId: node.kbId, path: node.path } : null,
                );
              }}
            />
          )}
        </div>
      </Modal>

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

      <Drawer
        title={t(
          editingBaseId ? "knowledgeBases.edit" : "knowledgeBases.create",
        )}
        placement="right"
        open={baseDrawerOpen}
        onClose={() => setBaseDrawerOpen(false)}
        width={isMobile ? "100%" : 520}
        className={styles.baseDrawer}
        footer={
          <div className={styles.drawerFooter}>
            <Button onClick={() => setBaseDrawerOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="primary" onClick={() => void saveBase()}>
              {t(editingBaseId ? "common.save" : "common.create")}
            </Button>
          </div>
        }
      >
        <Form
          form={baseForm}
          layout="vertical"
          className={styles.baseForm}
          requiredMark={false}
        >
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
                      baseForm.setFieldsValue({ icon_url: result.icon_url });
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
                            await knowledgeBasesApi.deleteAvatar(editingBaseId);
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
            className={styles.textAssistField}
          >
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} />
          </Form.Item>
          <TextAssistBar
            kind="knowledge_base.description"
            getName={() => String(baseForm.getFieldValue("name") ?? "")}
            getText={() => String(baseForm.getFieldValue("description") ?? "")}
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
          <div className={styles.formOptions}>
            <div className={styles.formOptionRow}>
              <div className={styles.formOptionCopy}>
                <span className={styles.switchLabel}>
                  {t("knowledgeBases.defaultOpen")}
                </span>
                <span className={styles.formOptionHint}>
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
              <div className={styles.formOptionRowVisibility}>
                <div className={styles.formOptionCopy}>
                  <span className={styles.switchLabel}>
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
      </Drawer>

      <KnowledgeSettingsDrawer
        title={t("knowledgeBases.settingsTitle")}
        placement="right"
        width={isMobile ? "100%" : 520}
        // Below antd's default dialog layer (1000) so confirm/progress modals
        // opened from inside this drawer always stack above it.
        zIndex={990}
        open={featureModalOpen}
        onClose={() => setFeatureModalOpen(false)}
        destroyOnHidden
        footer={
          <div className={styles.drawerFooter}>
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
        <div className={styles.formOptions}>
          <div className={styles.formOptionRow}>
            <div className={styles.formOptionCopy}>
              <span className={styles.switchLabel}>
                {t("knowledgeBases.settingsOpen")}
              </span>
              <span className={styles.formOptionHint}>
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
            <div className={styles.settingsBody}>
              <div className={styles.settingsFieldLabel}>
                {t("knowledgeBases.selectModel")}
              </div>
              <Radio.Group
                className={styles.featureBackend}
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
                <div className={styles.featureFields}>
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
                  <div className={styles.onnxModelList}>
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
                          className={cx(
                            styles.onnxModelItem,
                            selected && styles.onnxModelItemActive,
                          )}
                          onClick={() => setFeatureModel(model.id)}
                        >
                          <span className={styles.onnxModelName}>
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
                      <span className={styles.settingsHint}>
                        {t("knowledgeBases.noModels")}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className={styles.onnxModelList}>
                  {catalog.map((model) => {
                    const selected = featureModel === model.id;
                    const size = formatSizeGb(model.size_gb);
                    const downloading =
                      onnxDownloading && downloadProgressModel === model.id;
                    return (
                      <div
                        key={model.id}
                        className={cx(
                          styles.onnxModelItem,
                          selected && styles.onnxModelItemActive,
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
                        <div className={styles.onnxModelInfo}>
                          <span className={styles.onnxModelName}>
                            {model.name}
                          </span>
                          <span className={styles.onnxModelMeta}>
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
                    <span className={styles.settingsHint}>
                      {t("knowledgeBases.noModels")}
                    </span>
                  ) : null}
                  {catalog.length > 0 && !onnxExpanded ? (
                    <Button
                      type="link"
                      loading={onnxExpanding}
                      className={styles.showMoreOnnx}
                      onClick={() => void loadEmbeddingOptions(true)}
                    >
                      {t("knowledgeBases.showMoreOnnx")}
                    </Button>
                  ) : null}
                </div>
              )}
              {featureBackend === "onnx" && featureModel ? (
                <div className={styles.onnxReadiness}>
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
                  <div className={styles.onnxReadinessRow}>
                    <span className={styles.onnxReadinessLabel}>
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
              <span className={styles.settingsHint}>
                {t("knowledgeBases.enableDescription")}
              </span>
              <Typography.Link onClick={() => navigate("/admin/models")}>
                {t("knowledgeBases.manageModels")}
              </Typography.Link>
              <div className={styles.ocrSettings}>
                <div className={styles.formOptions}>
                  <div className={styles.formOptionRow}>
                    <div className={styles.formOptionCopy}>
                      <span className={styles.switchLabel}>
                        {t("knowledgeBases.ocrTitle")}
                      </span>
                      <span className={styles.formOptionHint}>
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
                  <div className={styles.featureFields}>
                    <Radio.Group
                      className={styles.featureBackend}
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
                        className={cx(
                          styles.onnxModelItem,
                          styles.onnxModelItemActive,
                        )}
                      >
                        <div className={styles.onnxModelInfo}>
                          <span className={styles.onnxModelName}>
                            RapidOCR (ONNX)
                          </span>
                          <span className={styles.onnxModelMeta}>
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
              <div className={styles.ocrSettings}>
                <div className={styles.formOptions}>
                  <div className={styles.formOptionRow}>
                    <div className={styles.formOptionCopy}>
                      <span className={styles.switchLabel}>
                        {t("knowledgeBases.rerankTitle")}
                      </span>
                      <span className={styles.formOptionHint}>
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
                  <div className={styles.featureFields}>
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
                    <span className={styles.formOptionHint}>
                      {t("knowledgeBases.rerankFallbackHint")}
                    </span>
                  </div>
                ) : null}
              </div>
              <div className={styles.ocrSettings}>
                <div className={styles.formOptions}>
                  <div className={styles.formOptionRow}>
                    <div className={styles.formOptionCopy}>
                      <span className={styles.switchLabel}>
                        {t("knowledgeBases.graphSettingsTitle")}
                      </span>
                      <span className={styles.formOptionHint}>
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
                  <div className={styles.featureFields}>
                    <div className={styles.settingsFieldLabel}>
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
                    <div className={styles.onnxModelList}>
                      {(
                        graphProviders.find(
                          (provider) =>
                            provider.provider_id === graphProviderId,
                        )?.models ?? []
                      ).map((model) => (
                        <button
                          key={model.id}
                          type="button"
                          className={cx(
                            styles.onnxModelItem,
                            graphModel === model.id &&
                              styles.onnxModelItemActive,
                          )}
                          aria-pressed={graphModel === model.id}
                          onClick={() => setGraphModel(model.id)}
                        >
                          <span className={styles.onnxModelName}>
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
                        <span className={styles.settingsHint}>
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
        <div className={styles.downloadProgressLabel}>
          {downloadProgressLabel || downloadProgressModel}
        </div>
        <Progress percent={downloadProgress} status="active" />
        <span className={styles.settingsHint}>
          {t("models.localDownloadBackgroundHint")}
        </span>
      </Modal>
    </PageShell.FillTabs>
  );
}
