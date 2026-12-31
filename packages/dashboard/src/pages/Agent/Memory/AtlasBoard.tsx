import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useAtlasDetails } from "./useAtlasDetails";
import { useAtlasSearch } from "./useAtlasSearch";
import { placeTopicLabels } from "./atlasTopicLabels";
import type {
  AtlasDraftIndex,
  AtomItem,
  CandidateItem,
} from "@/api/modules/memoryDashboard";
import {
  layoutAtlas,
  openingAtlasCamera,
  isCandidate,
  recordId,
  type AtlasLens,
  type AtlasScope,
} from "./memoryAtlasLayout";
import { CandidateDetailDrawer } from "./CandidatesReview";
import { AtlasRecordPeek, toneOf } from "./AtlasRecordInfo";
import type { AtlasRecord } from "./memoryAtlasLayout";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";
import { AtlasFoot, AtlasMinimap } from "./AtlasCanvasDecor";
import {
  about,
  frame,
  groupBounds,
  groupKey,
  noCandidates,
  zero,
  type Camera,
  type Data,
  type Offsets,
} from "./atlasGeometry";
import { AtlasToolbar } from "./AtlasToolbar";
import {
  computeAtlasBounds,
  computeVisibleAtlasGroups,
  computeWheelCamera,
  createAtlasPointerHandlers,
  createAtlasStageEvents,
  readMotionPaused,
  writeMotionPaused,
  type AtlasGesture,
} from "./atlasCanvasGestures";
import { AtlasStage, atlasToolButton } from "./AtlasEmptyState";

export type AtlasPageProps = {
  agentId: string;
  version: number;
  query?: string;
  type?: string;
  topicFilter?: ReactNode;
  compact?: boolean;
  onOpen: (atom: AtomItem) => void;
  onOpenTopic?: (id: string) => void;
  onFocusTopic?: (topic: { id: string; name: string } | null) => void;
};

export function AtlasBoard({
  agentId,
  data,
  candidates,
  candidatesLoading,
  query = "",
  type = "",
  topicFilter,
  onOpen,
  onOpenTopic,
  onFocusTopic,
  compact,
}: AtlasPageProps & {
  data: Data;
  candidates: AtlasDraftIndex[];
  candidatesLoading: boolean;
}) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<AtlasScope>("memory");
  const [viewsOpen, setViewsOpen] = useState(false);
  const [lens, setLens] = useState<AtlasLens>("");
  const [candidateDetail, setCandidateDetail] = useState<CandidateItem | null>(
    null,
  );
  const [peek, setPeek] = useState<{ record: AtlasRecord; topic: string }>();
  const inspect = useCallback(
    (record?: AtlasRecord, topic?: string) =>
      setPeek(record ? { record, topic: topic ?? "" } : undefined),
    [],
  );
  const openRecord = useCallback(
    (record: AtlasRecord) => {
      if (isCandidate(record)) setCandidateDetail(record);
      else onOpen(record);
    },
    [onOpen],
  );
  const totals = useMemo(() => {
    const open = candidates.filter(
      (c) => c.status !== "promoted" && c.status !== "rejected",
    );
    return {
      memory: data.atoms.length,
      candidate: open.length,
      conflict: open.filter((c) => toneOf(c) === "conflict").length,
    };
  }, [candidates, data.atoms]);
  const [full, setFull] = useState(false);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [selected, setSelected] = useState("");
  const [offsets, setOffsets] = useState<Offsets>({});
  const [paused, setPaused] = useState(readMotionPaused);
  const [drag, setDrag] = useState(false);
  const hint = useId();
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const live = useRef(camera);
  const raf = useRef(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<AtlasGesture | undefined>(undefined);
  const skipClick = useRef(false);
  const aspect = size.h ? Math.max(0.45, Math.min(3.5, size.w / size.h)) : 1.65;
  const visibleCandidates = scope === "memory" ? noCandidates : candidates;
  const search = useAtlasSearch(agentId, query, scope);
  const atlas = useMemo(
    () =>
      layoutAtlas(
        data.topics,
        data.atoms,
        query,
        type,
        aspect,
        t("memory.atlas.ungrouped", "未归类"),
        {
          candidates: visibleCandidates,
          matches: search.matches,
          scope,
          lens,
          unassignedName: t("memory.atlas.unassigned", "待定主题"),
        },
      ),
    [
      data,
      visibleCandidates,
      search.matches,
      scope,
      lens,
      query,
      type,
      aspect,
      t,
    ],
  );
  const boxes = useMemo(
    () => atlas.groups.map((g) => groupBounds(g, offsets)),
    [atlas, offsets],
  );
  const bounds = useMemo(
    () => computeAtlasBounds(atlas.groups.length, boxes),
    [atlas, boxes],
  );
  const fitted = frame(
    bounds,
    Math.max(100, size.w),
    Math.max(100, size.h),
    1.18,
  );
  const minZoom = Math.min(0.35, fitted.k * 0.7);
  function apply(next: Camera) {
    live.current = next;
    setCamera(next);
  }
  const fly = useCallback(
    (next: Camera, animate = true) => {
      cancelAnimationFrame(raf.current);
      if (
        !animate ||
        paused ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        apply(next);
        return;
      }
      const from = live.current,
        start = performance.now();
      function tick(now: number) {
        const t = Math.min(1, (now - start) / 460),
          u = 1 - Math.pow(1 - t, 3);
        const k = from.k + (next.k - from.k) * u;
        apply({
          x: from.x + (next.x - from.x) * u,
          y: from.y + (next.y - from.y) * u,
          k,
        });
        if (t < 1) raf.current = requestAnimationFrame(tick);
      }
      raf.current = requestAnimationFrame(tick);
    },
    [paused],
  );
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useLayoutEffect(() => {
    if (!viewport) return;
    const update = () => {
      const w = viewport.clientWidth,
        h = viewport.clientHeight;
      setSize((old) => (old.w === w && old.h === h ? old : { w, h }));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);
  const previous = useRef("");
  useLayoutEffect(() => {
    if (!size.w || !size.h) return;
    const signature = JSON.stringify([
      scope,
      lens,
      query,
      type,
      size.w,
      size.h,
      atlas.w,
      atlas.h,
    ]);
    if (previous.current === signature) return;
    const initialized = Boolean(previous.current);
    previous.current = signature;
    setSelected("");
    onFocusTopic?.(null);
    setPeek(undefined);
    const opening =
      !initialized && scope === "memory" && !lens && !query && !type
        ? openingAtlasCamera(atlas, size)
        : undefined;
    fly(opening ?? fitted, initialized);
  }, [scope, lens, query, type, size, atlas, fitted, fly, onFocusTopic]);
  function reset() {
    setSelected("");
    onFocusTopic?.(null);
    fly(fitted);
  }
  const select = useCallback(
    (id: string) => {
      const g = atlas.groups.find((g) => g.id === id);
      if (!g) return;
      setSelected(id);
      onFocusTopic?.(g.proposed ? null : { id, name: g.name });
      const next = frame(groupBounds(g, offsets), size.w, size.h, 1.55);
      if (next.k < 0.78) {
        // At phone widths and for large topics, focus the hub at a readable scale.
        const offset = offsets[groupKey(id)] ?? zero;
        const k = 0.78;
        fly({
          x: size.w / 2 - (g.x + g.hub.x + offset.x) * k,
          y: size.h / 2 - (g.y + g.hub.y + offset.y) * k,
          k,
        });
      } else fly(next);
    },
    [atlas, offsets, size, fly, onFocusTopic],
  );
  function zoom(
    factor: number,
    p = { x: size.w / 2, y: size.h / 2 },
    animate = true,
  ) {
    const c = live.current;
    fly(about(c, p, Math.max(minZoom, Math.min(3.25, c.k * factor))), animate);
  }
  useEffect(() => {
    if (!viewport) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      fly(computeWheelCamera(e, viewport, live.current, minZoom), false);
    };
    viewport.addEventListener("wheel", wheel, { passive: false });
    return () => viewport.removeEventListener("wheel", wheel);
  }, [viewport, fly, minZoom]);
  useEffect(() => {
    if (!full || viewsOpen) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]'))
        setFull(false);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [full, viewsOpen]);
  const { down, move, up } = createAtlasPointerHandlers({
    pointers,
    gesture,
    skipClick,
    raf,
    live,
    offsets,
    minZoom,
    apply,
    setDrag,
    setOffsets,
  });
  const stageEvents = createAtlasStageEvents({
    skipClick,
    live,
    zoom,
    reset,
    fly,
  });
  function toggleMotion() {
    const next = !paused;
    setPaused(next);
    writeMotionPaused(next);
  }
  const label = (key: string, fallback: string) =>
    t("memory.atlas." + key, fallback);
  const focused = atlas.groups.find((g) => g.id === selected);
  const tool = atlasToolButton;
  const dense = atlas.count > 400;
  const level =
    camera.k < 0.36 ? "topics" : camera.k < 0.68 ? "marks" : "cards";
  const { visibleGroups, islands } = computeVisibleAtlasGroups(
    atlas,
    boxes,
    camera,
    size,
    offsets,
    level,
  );
  const wanted =
    level === "cards" && size.w && size.h
      ? islands.flatMap(({ cards }) =>
          cards.map((card) => recordId(card.record)),
        )
      : [];
  const { details, retry: retryDetail } = useAtlasDetails(agentId, wanted);
  const landmarks =
    level === "topics"
      ? placeTopicLabels(
          visibleGroups.map((group) => {
            const offset = offsets[groupKey(group.id)] ?? zero;
            return {
              group,
              x: (group.x + group.hub.x + offset.x) * camera.k + camera.x,
              y: (group.y + group.hub.y + offset.y) * camera.k + camera.y,
            };
          }),
          size.w,
          size.h,
        )
      : [];
  const board = (
    <div
      className={`group/board ${styles.board}`}
      data-dense={dense}
      data-full={full}
      data-compact={!!compact}
      data-paused={paused}
    >
      <AtlasToolbar
        scope={scope}
        setScope={setScope}
        viewsOpen={viewsOpen}
        setViewsOpen={setViewsOpen}
        lens={lens}
        setLens={setLens}
        topicFilter={topicFilter}
        candidatesLoading={candidatesLoading}
        totals={totals}
        paused={paused}
        toggleMotion={toggleMotion}
        full={full}
        setFull={setFull}
        tool={tool}
        label={label}
      />
      <AtlasStage
        viewport={viewport}
        setViewport={setViewport}
        label={label}
        hint={hint}
        level={level}
        drag={drag}
        camera={camera}
        size={size}
        hasGroups={atlas.groups.length > 0}
        islands={islands}
        landmarks={landmarks}
        offsets={offsets}
        selected={selected}
        details={details}
        retryDetail={retryDetail}
        select={select}
        openRecord={openRecord}
        inspect={inspect}
        skipClick={skipClick}
        down={down}
        move={move}
        up={up}
        onClickCapture={stageEvents.onClickCapture}
        onDoubleClick={stageEvents.onDoubleClick}
        onKeyDown={stageEvents.onKeyDown}
        emptyProps={{
          searchFailed: search.failed,
          onRetrySearch: search.retry,
          searchLoading: search.loading,
          scope,
          candidatesLoading,
          hasFilter: Boolean(query.trim() || type || lens),
          atomsCount: data.atoms.length,
          candidateCount: totals.candidate,
          label,
        }}
      />
      {peek &&
        !drag &&
        level === "cards" &&
        wanted.includes(recordId(peek.record)) && (
          <AtlasRecordPeek
            record={peek.record}
            topic={peek.topic}
            linked={
              isCandidate(peek.record)
                ? data.atoms.filter((a) => a.candidate_id === peek.record.id)
                    .length
                : peek.record.candidate_id
                  ? 1
                  : 0
            }
          />
        )}
      <AtlasMinimap
        atlas={atlas}
        boxes={boxes}
        bounds={bounds}
        camera={camera}
        fitted={fitted}
        fly={fly}
        label={label}
        live={live}
        reset={reset}
        size={size}
      />
      <AtlasFoot
        atlas={atlas}
        camera={camera}
        focused={focused}
        hint={hint}
        label={label}
        onOpenTopic={onOpenTopic}
        reset={reset}
        tool={tool}
        zoom={zoom}
      />
    </div>
  );
  return (
    <>
      {full ? createPortal(board, document.body) : board}
      <CandidateDetailDrawer
        selected={candidateDetail}
        onClose={() => setCandidateDetail(null)}
      />
    </>
  );
}
