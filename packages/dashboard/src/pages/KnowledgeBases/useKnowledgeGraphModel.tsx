import {
  cloneElement,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { App, Popconfirm } from "@/ui";
import { useTranslation } from "react-i18next";
import {
  knowledgeBasesApi,
  type KnowledgeGraph,
  type KnowledgeGraphEntityDetail,
} from "../../api/modules/knowledgeBases";
import { apiErrorMessage } from "../../utils/apiError";
import { type GraphLocateRequest } from "./KnowledgeGraphCanvas";
import { layoutGraph } from "./knowledgeGraphLayout";
import { ENTITY_TYPES, entityType } from "./knowledgeGraphView";

export const TYPE_COLORS: Record<string, string> = {
  person: "#4c8df6",
  organization: "#9a6ae8",
  location: "#2fa87a",
  product: "#f08c3a",
  technology: "#18a5b8",
  event: "#e5607c",
  document: "#b08a4f",
  concept: "#7d8ce0",
  time: "#c9a227",
  other: "#8c96a3",
};

export const CANVAS_WIDTH = 760;
export const CANVAS_HEIGHT = 520;
export const NODE_LIMIT = 80;
export const POLL_MS = 3000;
/** Typing pauses this long before the search reaches the server. */
export const SEARCH_DEBOUNCE_MS = 300;

export function typeClass(type: string): string {
  return `fill-[var(--graph-type-color)] bg-[var(--graph-type-color)] [--graph-type-color:${
    TYPE_COLORS[entityType(type)]
  }]`;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** *text* with every occurrence of *term* wrapped in a highlight. */
export function highlight(
  text: string,
  term: string,
  className: string,
): ReactNode {
  if (!term.trim()) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(term)})`, "gi"));
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className={className}>
        {part}
      </mark>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}

export interface Props {
  open: boolean;
  kbId: string | null;
  kbName: string;
  /** The viewer may build and delete this knowledge base's graph. */
  canWrite: boolean;
  /** An extraction model is configured, so a build can start. */
  canBuild: boolean;
  onClose: () => void;
  /** Fill the knowledge-base page instead of opening a dialog. */
  embedded?: boolean;
  /** When embedded, search / rebuild / delete render into this page toolbar slot. */
  actionsHost?: HTMLElement | null;
}

export function useKnowledgeGraphModel({
  open,
  kbId,
  kbName,
  canWrite,
  canBuild,
  onClose,
  embedded = false,
  actionsHost = null,
}: Props) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [hiddenTypes, setHiddenTypes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [locate, setLocate] = useState<GraphLocateRequest | null>(null);
  const [detail, setDetail] = useState<KnowledgeGraphEntityDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (quiet = false) => {
      if (!kbId) return;
      const seq = (requestSeq.current += 1);
      if (!quiet) setLoading(true);
      try {
        const next = await knowledgeBasesApi.getGraph(kbId, {
          q: search || undefined,
          limit: NODE_LIMIT,
        });
        if (seq === requestSeq.current) setGraph(next);
      } catch (error) {
        if (!quiet) {
          message.error(
            apiErrorMessage(error, t("knowledgeBases.graphLoadFailed"), t),
          );
        }
      } finally {
        if (!quiet && seq === requestSeq.current) setLoading(false);
      }
    },
    [kbId, message, search, t],
  );

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (open) return;
    setGraph(null);
    setSearchDraft("");
    setSearch("");
    setSelectedId(null);
    setPeekId(null);
    setHiddenTypes(new Set());
    setDetail(null);
  }, [open]);

  useEffect(() => {
    const next = searchDraft.trim();
    if (next === search) return;
    const timer = window.setTimeout(() => setSearch(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchDraft, search]);

  const pending = graph?.stats.documents_pending ?? 0;
  useEffect(() => {
    // Without an extraction model nothing is running, so there is nothing to wait for.
    if (!open || pending <= 0 || !canBuild) return;
    const timer = window.setInterval(() => void load(true), POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, pending, canBuild, load]);

  useEffect(() => {
    setPeekId(null);
    if (!open || !kbId || !selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    knowledgeBasesApi
      .getGraphEntity(kbId, selectedId)
      .then((next) => {
        if (!cancelled) setDetail(next);
      })
      .catch((error) => {
        if (cancelled) return;
        setDetail(null);
        message.error(
          apiErrorMessage(error, t("knowledgeBases.graphLoadFailed"), t),
        );
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, kbId, selectedId, message, t]);

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  // Only the set of nodes and edges decides the layout; polling must not reshuffle it.
  const layoutKey = useMemo(
    () =>
      `${nodes.map((node) => node.id).join("|")}#${edges
        .map((edge) => `${edge.source}>${edge.target}`)
        .join("|")}`,
    [nodes, edges],
  );
  const frameRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!embedded) return;
    const row = bodyRef.current;
    if (!row) return;
    const measure = () => {
      const top = row.getBoundingClientRect().top;
      if (top < 48) return;
      // Stop at the page area that actually clips, so the relation box keeps
      // its bottom border on screen instead of running past the window.
      let limit = window.innerHeight - 12;
      let node = row.parentElement;
      while (node && node !== document.body) {
        const style = getComputedStyle(node);
        const overflowY = style.overflowY;
        const clips =
          overflowY === "hidden" ||
          overflowY === "auto" ||
          overflowY === "scroll";
        if (clips) {
          const rect = node.getBoundingClientRect();
          if (rect.height > 180 && rect.bottom > top + 80) {
            const pad = Number.parseFloat(style.paddingBottom) || 0;
            limit = Math.min(limit, rect.bottom - pad);
          }
        }
        node = node.parentElement;
      }
      const height = Math.max(320, Math.floor(limit - top - 8));
      row.style.height = `${height}px`;
      row.style.maxHeight = `${height}px`;
      row.style.flex = "none";
    };
    measure();
    const frame = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [embedded, open, loading, pending]);
  const [frameSize, setFrameSize] = useState({
    width: CANVAS_WIDTH,
    height: CANVAS_HEIGHT,
  });
  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const measure = () => {
      const box = node.getBoundingClientRect();
      if (box.width < 40 || box.height < 40) return;
      const width = Math.max(320, Math.round(box.width));
      const height = Math.max(280, Math.round(box.height));
      setFrameSize((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [embedded, open, loading]);
  const canvasWidth = frameSize.width;
  const canvasHeight = frameSize.height;
  const positions = useMemo(
    () =>
      layoutGraph(nodes, edges, {
        width: canvasWidth,
        height: canvasHeight,
        margin: 56,
        // A handful of search hits should stay together, not fly to the corners.
        maxStretch: embedded
          ? Math.min(6, Math.max(1, nodes.length / 8))
          : undefined,
        minGap: embedded ? 42 : undefined,
      }),
    // layoutKey already captures the node and edge identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, canvasWidth, canvasHeight],
  );
  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const node of nodes) {
      const type = entityType(node.type);
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    return ENTITY_TYPES.filter((type) => counts.has(type)).map((type) => ({
      type,
      count: counts.get(type) ?? 0,
    }));
  }, [nodes]);
  const typeLabel = useCallback(
    (type: string) =>
      t(`knowledgeBases.graphType.${type || "other"}`, { defaultValue: type }),
    [t],
  );
  const toggleType = (type: string) =>
    setHiddenTypes((current) => {
      const next = new Set(current);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  const select = useCallback((id: string | null) => setSelectedId(id), []);
  const goTo = (id: string) => {
    setSelectedId(id);
    setLocate((current) => ({ id, seq: (current?.seq ?? 0) + 1 }));
  };

  const build = async () => {
    if (!kbId) return;
    setBuilding(true);
    try {
      const result = await knowledgeBasesApi.buildGraph(kbId);
      if (result.enqueued > 0) {
        message.success(
          t("knowledgeBases.graphBuildQueued", { count: result.enqueued }),
        );
      } else {
        message.info(t("knowledgeBases.graphUpToDate"));
      }
      await load(true);
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.graphBuildFailed"), t),
      );
    } finally {
      setBuilding(false);
    }
  };

  const remove = async () => {
    if (!kbId) return;
    try {
      await knowledgeBasesApi.deleteGraph(kbId);
      setSelectedId(null);
      message.success(t("knowledgeBases.graphDeleted"));
      await load(true);
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("knowledgeBases.graphDeleteFailed"), t),
      );
    }
  };

  const stats = graph?.stats;
  const built = Boolean(stats?.built);
  const passagesTotal = stats?.passages_total ?? 0;
  // Passages a build would still send to the model, one paid call each.
  const passagesLeft = Math.max(
    passagesTotal - (stats?.passages_extracted ?? 0),
    0,
  );
  const passagesDone = passagesTotal - passagesLeft;
  // Only while a build is actually running; a waiting build has no model to run it.
  const extracting = built && pending > 0 && canBuild && passagesTotal > 0;
  const progressPercent =
    passagesTotal > 0 ? Math.round((passagesDone / passagesTotal) * 100) : 0;
  const confirmBuild = (button: ReactElement<{ onClick?: () => void }>) =>
    passagesLeft > 0 ? (
      <Popconfirm
        title={t("knowledgeBases.graphBuildConfirm", { count: passagesLeft })}
        okText={t("common.confirm")}
        cancelText={t("common.cancel")}
        disabled={!canBuild || building}
        onConfirm={() => void build()}
      >
        {button}
      </Popconfirm>
    ) : (
      cloneElement(button, { onClick: () => void build() })
    );
  const showBuildingNotice =
    built &&
    pending > 0 &&
    (stats?.entities ?? 0) === 0 &&
    (stats?.relations ?? 0) === 0;

  return {
    open,
    kbId,
    kbName,
    canWrite,
    canBuild,
    onClose,
    embedded,
    actionsHost,
    t,
    message,
    graph,
    setGraph,
    loading,
    setLoading,
    building,
    setBuilding,
    searchDraft,
    setSearchDraft,
    search,
    setSearch,
    selectedId,
    setSelectedId,
    peekId,
    setPeekId,
    hiddenTypes,
    setHiddenTypes,
    locate,
    setLocate,
    detail,
    setDetail,
    detailLoading,
    setDetailLoading,
    requestSeq,
    load,
    pending,
    nodes,
    edges,
    layoutKey,
    frameRef,
    bodyRef,
    frameSize,
    setFrameSize,
    canvasWidth,
    canvasHeight,
    positions,
    typeCounts,
    typeLabel,
    toggleType,
    select,
    goTo,
    build,
    remove,
    stats,
    built,
    passagesTotal,
    passagesLeft,
    passagesDone,
    extracting,
    progressPercent,
    confirmBuild,
    showBuildingNotice,
  };
}

export type KnowledgeGraphModel = ReturnType<typeof useKnowledgeGraphModel>;
