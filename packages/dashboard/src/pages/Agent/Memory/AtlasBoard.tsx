import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Dropdown } from "@/ui";
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Pause,
  Play,
} from "lucide-react";
import { useAtlasDetails } from "./useAtlasDetails";
import { useAtlasSearch } from "./useAtlasSearch";
import { placeTopicLabels } from "./atlasTopicLabels";
import type {
  AtlasDraftIndex,
  AtomItem,
  CandidateItem,
} from "../../../api/modules/memoryDashboard";
import {
  CARD,
  layoutAtlas,
  openingAtlasCamera,
  isCandidate,
  recordId,
  type AtlasLens,
  type AtlasScope,
  type Point,
} from "./memoryAtlasLayout";
import { CandidateDetailDrawer } from "./CandidatesReview";
import { AtlasRecordPeek, toneOf } from "./AtlasRecordInfo";
import type { AtlasRecord } from "./memoryAtlasLayout";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";
import { AtlasFoot, AtlasLandmarks, AtlasMinimap } from "./AtlasCanvasDecor";
import { Island } from "./AtlasIsland";
import {
  about,
  cardKey,
  frame,
  groupBounds,
  groupKey,
  noCandidates,
  zero,
  type Camera,
  type Data,
  type Offsets,
} from "./atlasGeometry";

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

type Gesture = {
  kind: "pan" | "card" | "topic";
  id: string;
  start: Point;
  camera: Camera;
  offset: Point;
  moved: boolean;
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
  const [paused, setPaused] = useState(() => {
    try {
      return sessionStorage.getItem("memory-tree-motion") === "paused";
    } catch {
      return false;
    }
  });
  const [drag, setDrag] = useState(false);
  const hint = useId();
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const live = useRef(camera);
  const raf = useRef(0);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | undefined>(undefined);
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
  const bounds = useMemo(() => {
    if (!atlas.groups.length) return { x: 0, y: 0, w: 1, h: 1 };
    let x = Infinity,
      y = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const b of boxes) {
      x = Math.min(x, b.x);
      y = Math.min(y, b.y);
      right = Math.max(right, b.x + b.w);
      bottom = Math.max(bottom, b.y + b.h);
    }
    return { x, y, w: right - x, h: bottom - y };
  }, [atlas, boxes]);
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
      const rect = viewport.getBoundingClientRect(),
        c = live.current;
      const delta =
        e.deltaY *
        (e.deltaMode === 1
          ? 16
          : e.deltaMode === 2
            ? viewport.clientHeight
            : 1);
      fly(
        about(
          c,
          { x: e.clientX - rect.left, y: e.clientY - rect.top },
          Math.max(
            minZoom,
            Math.min(
              3.25,
              c.k * Math.exp(-Math.max(-160, Math.min(160, delta)) * 0.003),
            ),
          ),
        ),
        false,
      );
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
  function local(e: ReactPointerEvent) {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    // Dropdown menus render in a portal and bubble through the React tree.
    if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
    cancelAnimationFrame(raf.current);
    const pos = local(e);
    pointers.current.set(e.pointerId, pos);
    const target =
      (e.target as Element).closest<HTMLButtonElement>("button") ??
      e.currentTarget;
    target.setPointerCapture(e.pointerId);
    if (pointers.current.size > 1) {
      skipClick.current = true;
      gesture.current = undefined;
      setDrag(true);
      return;
    }
    skipClick.current = false;
    const card = target.dataset.atlasCard,
      topic = target.dataset.atlasTopic;
    const id = card ? cardKey(card) : topic ? groupKey(topic) : "";
    gesture.current = {
      kind: card ? "card" : topic ? "topic" : "pan",
      id,
      start: pos,
      offset: offsets[id] ?? zero,
      camera: live.current,
      moved: false,
    };
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const active = pointers.current;
    if (!active.has(e.pointerId)) return;
    const old = active.get(e.pointerId)!,
      pos = local(e);
    active.set(e.pointerId, pos);
    if (active.size === 2) {
      const other = Array.from(active).find(([id]) => id !== e.pointerId)![1],
        c = live.current;
      const dist = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
      const mid = { x: (old.x + other.x) / 2, y: (old.y + other.y) / 2 };
      const next = about(
        c,
        mid,
        Math.max(
          minZoom,
          Math.min(3.25, (c.k * dist(pos)) / Math.max(1, dist(old))),
        ),
      );
      apply({
        ...next,
        x: next.x + (pos.x - old.x) / 2,
        y: next.y + (pos.y - old.y) / 2,
      });
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const dx = pos.x - g.start.x,
      dy = pos.y - g.start.y;
    if (!g.moved && Math.hypot(dx, dy) < 5) return;
    g.moved = true;
    skipClick.current = true;
    setDrag(true);
    if (g.kind === "pan") {
      apply({ ...g.camera, x: g.camera.x + dx, y: g.camera.y + dy });
    } else
      setOffsets((previous) => ({
        ...previous,
        [g.id]: {
          x: g.offset.x + dx / g.camera.k,
          y: g.offset.y + dy / g.camera.k,
        },
      }));
  }
  function up(e: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
    gesture.current = undefined;
    if (pointers.current.size === 1) {
      const pos = Array.from(pointers.current.values())[0];
      gesture.current = {
        kind: "pan",
        id: "",
        start: pos,
        camera: live.current,
        offset: zero,
        moved: true,
      };
    } else if (!pointers.current.size) setDrag(false);
  }
  function toggleMotion() {
    const next = !paused;
    setPaused(next);
    try {
      sessionStorage.setItem("memory-tree-motion", next ? "paused" : "playing");
    } catch {
      /* optional */
    }
  }
  const label = (key: string, fallback: string) =>
    t("memory.atlas." + key, fallback);
  const focused = atlas.groups.find((g) => g.id === selected);
  const tool = (name: string, action: () => void, icon: React.ReactNode) => (
    <button type="button" title={name} aria-label={name} onClick={action}>
      {icon}
    </button>
  );
  const dense = atlas.count > 400;
  const level =
    camera.k < 0.36 ? "topics" : camera.k < 0.68 ? "marks" : "cards";
  const margin = 32;
  const left = (-camera.x - margin) / camera.k,
    top = (-camera.y - margin) / camera.k;
  const right = (size.w - camera.x + margin) / camera.k,
    bottom = (size.h - camera.y + margin) / camera.k;
  const visibleGroups = atlas.groups.filter((_, i) => {
    const b = boxes[i];
    return (
      b.x + b.w >= left && b.x <= right && b.y + b.h >= top && b.y <= bottom
    );
  });
  const islands = visibleGroups.map((group) => {
    const offset = offsets[groupKey(group.id)] ?? zero;
    const gx = group.x + offset.x,
      gy = group.y + offset.y;
    const cards =
      level === "topics"
        ? []
        : group.cards.filter((card) => {
            const shift = offsets[cardKey(recordId(card.record))] ?? zero;
            const x = gx + card.x + shift.x,
              y = gy + card.y + shift.y;
            return (
              x + CARD.w / 2 >= left &&
              x - CARD.w / 2 <= right &&
              y + CARD.h / 2 >= top &&
              y - CARD.h / 2 <= bottom
            );
          });
    return { group, cards };
  });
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
  const scopeNames: Record<AtlasScope, string> = {
    memory: t("memory.tabs.library", "记忆树"),
    candidate: t("memory.atlas.layersMap.candidate", "记忆草稿"),
    conflict: t("memory.atlas.layersMap.conflict", "可能冲突"),
    all: label("combined", "记忆与草稿"),
    history: t("memory.atlas.filters.history", "记忆与全部草稿（含已处理）"),
  };
  const moreViews = label("moreViews", "更多视图");
  const board = (
    <div
      className={`group/board ${styles.board}`}
      data-dense={dense}
      data-full={full}
      data-compact={!!compact}
      data-paused={paused}
    >
      <div className={styles.bar}>
        <div
          className={styles.layers}
          role="group"
          aria-label={label("layers", "信息图层")}
        >
          <Dropdown
            trigger={["click"]}
            placement="bottomLeft"
            autoFocus
            open={viewsOpen}
            onOpenChange={setViewsOpen}
            menu={{
              selectable: true,
              selectedKeys: [scope],
              items: (
                ["memory", "candidate", "conflict", "all", "history"] as const
              ).map((key) => ({
                key,
                label: (
                  <span className={styles.viewOption}>
                    <span>{scopeNames[key]}</span>
                    {(key === "memory" ||
                      key === "candidate" ||
                      key === "conflict") && (
                      <small>
                        {key !== "memory" && candidatesLoading
                          ? "…"
                          : totals[key]}
                      </small>
                    )}
                  </span>
                ),
              })),
              onClick: ({ key }) => {
                setScope(key as AtlasScope);
                setViewsOpen(false);
              },
            }}
          >
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={viewsOpen}
              aria-label={
                scope === "memory"
                  ? moreViews
                  : moreViews + " · " + scopeNames[scope]
              }
            >
              {scope === "memory" ? moreViews : scopeNames[scope]}
              <ChevronDown size={13} aria-hidden />
            </button>
          </Dropdown>
          {topicFilter}
          <select
            aria-label={label("lens", "筛选线索")}
            value={lens}
            onChange={(e) => setLens(e.target.value as AtlasLens)}
          >
            <option value="">{label("lens", "筛选线索")}</option>
            {(["important", "uncertain"] as const).map((k) => (
              <option key={k} value={k}>
                {t("memory.atlas.filters." + k)}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.tools}>
          {tool(
            paused ? label("play", "播放动效") : label("pause", "暂停动效"),
            toggleMotion,
            paused ? <Play size={15} /> : <Pause size={15} />,
          )}
          {tool(
            full ? label("exit", "退出大图") : label("expand", "展开大图"),
            () => setFull(!full),
            full ? <Minimize2 size={16} /> : <Maximize2 size={16} />,
          )}
        </div>
      </div>
      <div
        className={styles.stage}
        ref={setViewport}
        role="region"
        tabIndex={0}
        aria-label={label("title", "记忆全景画布")}
        aria-describedby={hint}
        data-detail={level}
        data-drag={drag}
        data-labels={landmarks.length > 0}
        data-zoom={camera.k.toFixed(3)}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClickCapture={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          if (skipClick.current && e.detail !== 0) {
            e.stopPropagation();
            e.preventDefault();
            skipClick.current = false;
          }
        }}
        onDoubleClick={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          if (!(e.target as Element).closest("button")) reset();
        }}
        onKeyDown={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          const c = live.current;
          let next: Camera | undefined;
          switch (e.key) {
            case "+":
            case "=":
              zoom(1.4);
              break;
            case "-":
              zoom(1 / 1.4);
              break;
            case "Home":
              reset();
              break;
            case "ArrowLeft":
              next = { ...c, x: c.x + 70 };
              break;
            case "ArrowRight":
              next = { ...c, x: c.x - 70 };
              break;
            case "ArrowUp":
              next = { ...c, y: c.y + 70 };
              break;
            case "ArrowDown":
              next = { ...c, y: c.y - 70 };
              break;
            default:
              return;
          }
          e.preventDefault();
          if (next) fly(next, false);
        }}
      >
        <div
          className={styles.grain}
          style={{
            backgroundPosition: `${camera.x % 22}px ${camera.y % 22}px`,
          }}
        />
        {atlas.groups.length === 0 ? (
          <div className={styles.empty} role="status">
            {search.failed ? (
              <button onClick={search.retry}>
                {t("common.retry", "重试")}
              </button>
            ) : search.loading || (scope !== "memory" && candidatesLoading) ? (
              t("common.loading", "加载中…")
            ) : query.trim() || type || lens ? (
              label("noMatches", "当前筛选下没有匹配的卡片。")
            ) : scope === "memory" ? (
              label("noFormed", "记忆树里暂时没有记忆。")
            ) : scope === "candidate" ? (
              label("noCandidates", "当前没有待处理的记忆草稿。")
            ) : scope === "conflict" ? (
              label("noConflicts", "当前没有可能冲突的草稿。")
            ) : (
              label("empty", "有了记忆，这里就会出现第一张卡片。")
            )}
            {scope === "memory" &&
              !data.atoms.length &&
              totals.candidate > 0 &&
              !query.trim() &&
              !type &&
              !lens && (
                <span>
                  {t(
                    "memory.atlas.draftsInMore",
                    "{{n}} 条记忆草稿可在「更多视图」中查看。",
                    {
                      n: totals.candidate,
                    },
                  )}
                </span>
              )}
          </div>
        ) : (
          size.w > 0 && (
            <div
              className={styles.world}
              style={{
                transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.k})`,
              }}
            >
              {islands.map(({ group: g, cards }) => (
                <Island
                  key={g.id}
                  group={g}
                  offsets={offsets}
                  selected={selected === g.id}
                  muted={!!selected && selected !== g.id}
                  level={level}
                  cards={cards}
                  details={details}
                  onRetry={retryDetail}
                  onSelect={select}
                  onOpen={openRecord}
                  onPeek={inspect}
                />
              ))}
            </div>
          )
        )}
        <AtlasLandmarks
          landmarks={landmarks}
          skipClick={skipClick}
          select={select}
          viewport={viewport}
        />
      </div>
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
