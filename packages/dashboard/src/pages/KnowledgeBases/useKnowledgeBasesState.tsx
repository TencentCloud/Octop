import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { App, Form, type InputRef } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { userCan } from "@/utils/permissions";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeCapability,
  type KnowledgeRerankOptions,
  type KnowledgeDocument,
  type KnowledgeDocumentChunks,
  type KnowledgeDocumentNavigationItem,
  type KnowledgeGraphOptions,
  type KnowledgeOnnxModel,
} from "@/api/modules/knowledgeBases";
import {
  resolveBrowsingMode,
  type ExcerptCacheEntry,
  type FolderPageState,
  type KnowledgeCapabilityStatus,
  type TreeFolderPageState,
} from "./knowledgeBrowserState";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useHorizontalResize } from "@/hooks/useHorizontalResize";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useListPanelCollapsed } from "@/hooks/useListPanelCollapsed";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { createDetailRequestGate } from "@/utils/detailRequestGate";
import { type DocKind } from "@/utils/docKind";
import { stripFrontmatter } from "@/utils/markdown";
import {
  extractMarkdownOutline,
  stripMdInlineMarks,
  type MdOutlineItem,
} from "./mdOutline";
import { KNOWLEDGE_DOC_TREE_ROOT } from "./knowledgeFolder";
import { canPreviewKnowledgeDocument } from "@/utils/knowledgeDocPreview";
import { type TextDocumentFormat } from "./TextDocumentEditorModal";
import { defaultKnowledgeBaseConfig } from "./KnowledgeBaseConfigFields";
import {
  type BaseFormValues,
  type BaseView,
  CATALOG_VIEW_STORAGE_KEY,
  DOCS_VIEW_STORAGE_KEY,
  MD_FIND_FLASH_CLASSES,
  loadStoredView,
} from "./knowledgeBasesShared";

export function useKnowledgeBasesState() {
  const [pageTab, setPageTab] = useState<"mine" | "memory">("mine");
  const { t } = useTranslation();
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
  const [capabilityStatus, setCapabilityStatus] =
    useState<KnowledgeCapabilityStatus>("idle");
  const browsingMode = resolveBrowsingMode(capability, capabilityStatus);
  const [folderPages, setFolderPages] = useState<
    Record<string, FolderPageState>
  >({});
  const [treeFolderPages, setTreeFolderPages] = useState<
    Record<string, TreeFolderPageState>
  >({});
  const [excerptsById, setExcerptsById] = useState<Record<string, string>>({});
  const [excerptLoadingIds, setExcerptLoadingIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [visibleRange, setVisibleRange] = useState<{
    startIndex: number;
    endIndex: number;
  }>({ startIndex: 0, endIndex: 11 });
  const [excerptSyncTick, setExcerptSyncTick] = useState(0);
  const [navigationDocs, setNavigationDocs] = useState<
    KnowledgeDocumentNavigationItem[] | null
  >(null);
  const [docTreeHeight, setDocTreeHeight] = useState(320);
  const docTreeScrollRef = useRef<HTMLDivElement>(null);
  const docEpochRef = useRef<Map<string, number>>(new Map());
  const excerptCacheRef = useRef<Map<string, ExcerptCacheEntry>>(new Map());
  const excerptInflightRef = useRef<Set<string>>(new Set());
  const folderAbortRef = useRef<Map<string, AbortController>>(new Map());
  const folderGenRef = useRef<Map<string, number>>(new Map());
  const treeAbortRef = useRef<Map<string, AbortController>>(new Map());
  const treeGenRef = useRef<Map<string, number>>(new Map());
  const folderEntriesRef = useRef<KnowledgeDocument[]>([]);
  const statusPollCursorRef = useRef(0);
  const statusPollFailuresRef = useRef(0);
  const statusPollInflightRef = useRef(false);
  const navigationAbortRef = useRef<AbortController | null>(null);
  const browsingGenRef = useRef(0);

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

  const resetBrowserCaches = useCallback(() => {
    browsingGenRef.current += 1;
    for (const ctrl of folderAbortRef.current.values()) ctrl.abort();
    folderAbortRef.current.clear();
    folderGenRef.current.clear();
    for (const ctrl of treeAbortRef.current.values()) ctrl.abort();
    treeAbortRef.current.clear();
    treeGenRef.current.clear();
    navigationAbortRef.current?.abort();
    navigationAbortRef.current = null;
    statusPollCursorRef.current = 0;
    statusPollFailuresRef.current = 0;
    statusPollInflightRef.current = false;
    setFolderPages({});
    setTreeFolderPages({});
    setNavigationDocs(null);
    setVisibleRange({ startIndex: 0, endIndex: 11 });
    invalidateExcerpts("all");
  }, [invalidateExcerpts]);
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
    if (browsingMode === "v2" && navigationDocs) {
      return navigationDocs.filter((document) =>
        canPreviewKnowledgeDocument(document),
      );
    }
    const source =
      browsingMode === "v2" ? folderEntriesRef.current : documents;
    return source.filter(
      (document) => !document.is_dir && canPreviewKnowledgeDocument(document),
    );
  }, [browsingMode, documents, navigationDocs]);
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
    modal,
    message,
    navigate,
    searchParams,
    setSearchParams,
    deepLinkConsumedRef,
    isMobile,
    timeZone,
    user,
    canConfigureKb,
    catalogView,
    setCatalogView,
    showCatalogCards,
    docsView,
    setDocsView,
    showDocsCards,
    bases,
    setBases,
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
    setCapability,
    capabilityStatus,
    setCapabilityStatus,
    browsingMode,
    folderPages,
    setFolderPages,
    treeFolderPages,
    setTreeFolderPages,
    excerptsById,
    setExcerptsById,
    excerptLoadingIds,
    setExcerptLoadingIds,
    visibleRange,
    setVisibleRange,
    excerptSyncTick,
    setExcerptSyncTick,
    navigationDocs,
    setNavigationDocs,
    docTreeHeight,
    setDocTreeHeight,
    docTreeScrollRef,
    docEpochRef,
    excerptCacheRef,
    excerptInflightRef,
    folderAbortRef,
    folderGenRef,
    treeAbortRef,
    treeGenRef,
    folderEntriesRef,
    statusPollCursorRef,
    statusPollFailuresRef,
    statusPollInflightRef,
    navigationAbortRef,
    browsingGenRef,
    getDocEpoch,
    invalidateExcerpts,
    resetBrowserCaches,
    catalog,
    setCatalog,
    onnxDownloading,
    setOnnxDownloading,
    downloadProgressOpen,
    setDownloadProgressOpen,
    downloadProgress,
    setDownloadProgress,
    downloadProgressLabel,
    setDownloadProgressLabel,
    downloadProgressModel,
    setDownloadProgressModel,
    onnxDownloadTimer,
    remoteProviders,
    setRemoteProviders,
    loading,
    setLoading,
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
    featureModalOpen,
    setFeatureModalOpen,
    settingsTab,
    setSettingsTab,
    advancedSettingsSaving,
    setAdvancedSettingsSaving,
    advancedSettingsFormId,
    onnxProbe,
    setOnnxProbe,
    onnxProbing,
    setOnnxProbing,
    featureEnabledDraft,
    setFeatureEnabledDraft,
    featureSaving,
    setFeatureSaving,
    featureModel,
    setFeatureModel,
    featureBackend,
    setFeatureBackend,
    featureProviderId,
    setFeatureProviderId,
    featureOptionsLoading,
    setFeatureOptionsLoading,
    ocrEnabledDraft,
    setOcrEnabledDraft,
    ocrBackend,
    setOcrBackend,
    ocrModel,
    setOcrModel,
    ocrProviderId,
    setOcrProviderId,
    graphEnabledDraft,
    setGraphEnabledDraft,
    graphProviderId,
    setGraphProviderId,
    graphModel,
    setGraphModel,
    graphProviders,
    setGraphProviders,
    ocrRemoteProviders,
    setOcrRemoteProviders,
    rerankEnabledDraft,
    setRerankEnabledDraft,
    rerankProviderId,
    setRerankProviderId,
    rerankModel,
    setRerankModel,
    rerankProviders,
    setRerankProviders,
    onnxExpanded,
    setOnnxExpanded,
    onnxExpanding,
    setOnnxExpanding,
    onnxExpandedRef,
    previewOpen,
    setPreviewOpen,
    previewLoading,
    setPreviewLoading,
    previewFilename,
    setPreviewFilename,
    previewText,
    setPreviewText,
    previewKind,
    setPreviewKind,
    previewDocId,
    setPreviewDocId,
    previewHasOriginal,
    setPreviewHasOriginal,
    previewAsMarkdown,
    setPreviewAsMarkdown,
    previewMode,
    setPreviewMode,
    previewFileAvailable,
    setPreviewFileAvailable,
    chunkData,
    setChunkData,
    chunkLoading,
    setChunkLoading,
    chunkError,
    setChunkError,
    previewMaximized,
    setPreviewMaximized,
    mdOutlineOpen,
    setMdOutlineOpen,
    mdActiveOutlineIndex,
    setMdActiveOutlineIndex,
    mdFindOpen,
    setMdFindOpen,
    mdFindQuery,
    setMdFindQuery,
    mdFindIndex,
    setMdFindIndex,
    mdFindHitCount,
    setMdFindHitCount,
    mdBodyRef,
    mdFindInputRef,
    mdFindHitsRef,
    previewTextAbortRef,
    chunkRequestRef,
    isRichPreview,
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
    previewableDocs,
    previewNavIndex,
    mdOutlineItems,
    collectMdFindHits,
    scrollToMdHeading,
    jumpMdFind,
    closePreview,
    requestClosePreview,
    togglePreviewFullscreen,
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
