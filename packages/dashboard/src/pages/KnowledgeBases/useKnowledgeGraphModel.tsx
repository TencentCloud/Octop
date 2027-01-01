import {
  cloneElement,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { useDebounceFn } from "ahooks";
import { escapeRegExp } from "es-toolkit";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { knowledgeQueryKeys, useAppQueryClient } from "@/lib/queryClient";
import { Popconfirm, message } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  knowledgeBasesApi,
  type KnowledgeGraphEntityDetail,
} from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { type GraphLocateRequest } from "./KnowledgeGraphCanvas";
import { useKnowledgeGraphLayout } from "./useKnowledgeGraphLayout";
import { ENTITY_TYPES, entityType } from "./knowledgeGraphView";

export const NODE_LIMIT = 80;
export const POLL_MS = 3000;
/** Typing pauses this long before the search reaches the server. */
export const SEARCH_DEBOUNCE_MS = 300;

export function typeClass(type: string): string {
  return `graph-type-${entityType(type)} fill-(--graph-type-color) bg-(--graph-type-color)`;
}

export { escapeRegExp };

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

function subscribeVisibility(update: () => void) {
  document.addEventListener("visibilitychange", update);
  return () => document.removeEventListener("visibilitychange", update);
}

function isVisible() {
  return !document.hidden && document.visibilityState !== "hidden";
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
  const [building, setBuilding] = useState(false);
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearchState] = useState("");
  const { run: scheduleSearch, cancel: cancelSearch } = useDebounceFn(
    (next: string) => {
      setSearchState(next);
    },
    { wait: SEARCH_DEBOUNCE_MS },
  );
  const setSearch = useCallback(
    (next: string) => {
      cancelSearch();
      setSearchState(next);
    },
    [cancelSearch],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [hiddenTypes, setHiddenTypes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [locate, setLocate] = useState<GraphLocateRequest | null>(null);
  const [detail, setDetail] = useState<KnowledgeGraphEntityDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const client = useAppQueryClient();
  const userId = useCurrentUser()?.id ?? null;
  const visible = useSyncExternalStore(subscribeVisibility, isVisible);
  const graphKey = knowledgeQueryKeys.graph(userId, kbId);
  const query = useQuery(
    {
      queryKey: [...graphKey, search],
      enabled: open && !!kbId,
      queryFn: kbId
        ? () =>
            knowledgeBasesApi.getGraph(kbId, {
              q: search || undefined,
              limit: NODE_LIMIT,
            })
        : skipToken,
      // Keep the search input mounted while the next slice loads.
      placeholderData: (previous, last) =>
        graphKey.every((part, i) => part === last?.queryKey[i])
          ? previous
          : undefined,
      refetchIntervalInBackground: false,
      refetchInterval: ({ state }) => {
        if (!visible || !canBuild || !state.data?.stats.documents_pending)
          return false;
        // A slow read owns its full interval. Resume only once it settles.
        if (state.fetchStatus !== "idle") return false;
        return state.error
          ? Math.min(POLL_MS * 2 ** state.errorUpdateCount, 30_000)
          : POLL_MS;
      },
    },
    client,
  );
  const graph = open ? query.data : undefined;
  const loading = query.isLoading;
  const loadError = query.isLoadingError ? query.error : null;
  useEffect(() => {
    if (open && loadError) {
      message.error(
        apiErrorMessage(loadError, t("knowledgeBases.graphLoadFailed"), t),
      );
    }
  }, [open, loadError, t]);

  const refreshGraph = async () => {
    // A build may finish during a poll. Wait for the older read, then
    // invalidate every search slice, including the currently active one.
    await client.refetchQueries(
      { queryKey: graphKey, type: "active", fetchStatus: "fetching" },
      { cancelRefetch: false },
    );
    await client.invalidateQueries(
      { queryKey: graphKey },
      { cancelRefetch: false },
    );
  };

  useEffect(() => {
    if (open) return;
    cancelSearch();
    setSearchDraft("");
    setSearchState("");
    setSelectedId(null);
    setPeekId(null);
    setHiddenTypes(new Set());
    setDetail(null);
  }, [open, cancelSearch]);

  useEffect(() => {
    const next = searchDraft.trim();
    if (next === search) {
      cancelSearch();
      return;
    }
    scheduleSearch(next);
    return () => {
      cancelSearch();
    };
  }, [searchDraft, search, scheduleSearch, cancelSearch]);

  const pending = graph?.stats.documents_pending ?? 0;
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
  }, [open, kbId, selectedId, t]);

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  // Only the set of nodes and edges decides the layout; polling must not reshuffle it.
  const layoutKey = useMemo(
    () =>
      JSON.stringify([
        nodes.map((node) => node.id),
        edges.map((edge) => [edge.source, edge.target]),
      ]),
    [nodes, edges],
  );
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
  const { frameRef, frameSize, positions } = useKnowledgeGraphLayout(
    nodes,
    edges,
    layoutKey,
    embedded,
  );
  const { width: canvasWidth, height: canvasHeight } = frameSize;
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
      await refreshGraph();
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
      await refreshGraph();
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
    graph,
    loading,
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
    pending,
    nodes,
    edges,
    layoutKey,
    frameRef,
    bodyRef,
    frameSize,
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
