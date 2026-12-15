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
import { createPortal } from "react-dom";
import {
  Alert,
  App,
  Button,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Skeleton,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  LocateFixed,
  RefreshCw,
  Search,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";

import {
  knowledgeBasesApi,
  type KnowledgeGraph,
  type KnowledgeGraphEntityDetail,
} from "../../api/modules/knowledgeBases";
import { apiErrorMessage } from "../../utils/apiError";
import KnowledgeGraphCanvas, {
  type GraphLocateRequest,
} from "./KnowledgeGraphCanvas";
import { layoutGraph } from "./knowledgeGraphLayout";
import { ENTITY_TYPES, entityType } from "./knowledgeGraphView";
import styles from "./KnowledgeGraphModal.module.less";

const CANVAS_WIDTH = 760;
const CANVAS_HEIGHT = 520;
const NODE_LIMIT = 80;
const POLL_MS = 3000;
/** Typing pauses this long before the search reaches the server. */
const SEARCH_DEBOUNCE_MS = 300;

function typeClass(type: string): string {
  return styles[`type_${entityType(type)}`];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** *text* with every occurrence of *term* wrapped in a highlight. */
function highlight(text: string, term: string, className: string): ReactNode {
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

interface Props {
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

export default function KnowledgeGraphModal({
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

  const renderCanvas = () => {
    if (!graph || !stats) return null;
    if (!built) {
      return (
        <div className={styles.placeholder}>
          <Empty
            image={
              <span className={styles.placeholderIcon}>
                <Waypoints size={40} strokeWidth={1.5} />
              </span>
            }
            description={
              <>
                <div className={styles.placeholderTitle}>
                  {t("knowledgeBases.graphNotBuilt")}
                </div>
                <div className={styles.placeholderHint}>
                  {t(
                    canWrite
                      ? canBuild
                        ? "knowledgeBases.graphNotBuiltHint"
                        : "knowledgeBases.graphNeedsModel"
                      : "knowledgeBases.graphNotBuiltReader",
                  )}
                </div>
              </>
            }
          >
            {canWrite && canBuild
              ? confirmBuild(
                  <Button
                    type="primary"
                    loading={building}
                    disabled={stats.documents_total === 0}
                  >
                    {t("knowledgeBases.graphBuild")}
                  </Button>,
                )
              : null}
          </Empty>
        </div>
      );
    }
    if (nodes.length === 0 && !search && extracting) {
      return (
        <div className={styles.placeholder}>
          <div className={styles.extracting} role="status">
            <span className={styles.extractingIcon}>
              <Waypoints size={36} strokeWidth={1.5} />
            </span>
            <div className={styles.placeholderTitle}>
              {t("knowledgeBases.graphBuilding")}
            </div>
            <div className={styles.placeholderHint}>
              {t("knowledgeBases.graphPassagesExtracted", {
                done: passagesDone,
                total: passagesTotal,
              })}
            </div>
          </div>
        </div>
      );
    }
    if (nodes.length === 0) {
      return (
        <div className={styles.placeholder}>
          <Empty
            description={t(
              search
                ? "knowledgeBases.graphNoMatch"
                : pending > 0
                ? "knowledgeBases.graphBuilding"
                : "knowledgeBases.graphEmpty",
            )}
          />
        </div>
      );
    }
    return (
      <KnowledgeGraphCanvas
        nodes={nodes}
        edges={edges}
        layout={positions}
        layoutKey={layoutKey}
        width={canvasWidth}
        height={canvasHeight}
        label={t("knowledgeBases.graphTitle", { name: kbName })}
        selectedId={selectedId}
        peekId={peekId}
        hiddenTypes={hiddenTypes}
        locate={locate}
        typeClass={typeClass}
        typeLabel={typeLabel}
        onSelect={select}
      />
    );
  };

  const renderDetail = () => {
    if (!selectedId) {
      return (
        <div className={styles.detailEmpty}>
          <Waypoints size={28} strokeWidth={1.5} aria-hidden />
          <Typography.Text type="secondary" className={styles.detailHint}>
            {t("knowledgeBases.graphSelectHint")}
          </Typography.Text>
        </div>
      );
    }
    if (detailLoading && !detail) {
      return <Skeleton active title paragraph={{ rows: 6 }} />;
    }
    if (!detail) return null;
    const entity = detail.entity;
    const onGraph =
      positions.has(entity.id) && !hiddenTypes.has(entityType(entity.type));
    return (
      <div
        key={entity.id}
        className={cx(styles.detailBody, detailLoading && styles.detailStale)}
        aria-busy={detailLoading}
      >
        <div className={styles.detailHeader}>
          <span className={styles.detailName}>{entity.name}</span>
          <div className={styles.detailTools}>
            {onGraph ? (
              <Tooltip title={t("knowledgeBases.graphLocate")}>
                <Button
                  type="text"
                  size="small"
                  icon={<LocateFixed size={15} />}
                  aria-label={t("knowledgeBases.graphLocate")}
                  onClick={() => goTo(entity.id)}
                />
              </Tooltip>
            ) : null}
            <Tooltip title={t("knowledgeBases.graphCloseDetail")}>
              <Button
                type="text"
                size="small"
                icon={<X size={15} />}
                aria-label={t("knowledgeBases.graphCloseDetail")}
                onClick={() => setSelectedId(null)}
              />
            </Tooltip>
          </div>
        </div>
        <div className={styles.detailMeta}>
          <Tag className={styles.detailType}>
            <span className={cx(styles.legendDot, typeClass(entity.type))} />
            {typeLabel(entity.type)}
          </Tag>
          <span>
            {t("knowledgeBases.graphMentions", { count: entity.mentions })}
          </span>
        </div>
        {entity.description ? (
          <p className={styles.detailDescription}>{entity.description}</p>
        ) : null}
        <div className={styles.detailSection}>
          {t("knowledgeBases.graphRelations", {
            count: detail.relations.length,
          })}
        </div>
        {detail.relations.length === 0 ? (
          <Typography.Text type="secondary">
            {t("knowledgeBases.graphNoRelations")}
          </Typography.Text>
        ) : (
          <ul className={styles.relationList}>
            {detail.relations.map((relation) => {
              const outgoing = relation.source.id === entity.id;
              const other = outgoing ? relation.target : relation.source;
              return (
                <li
                  key={`${relation.source.id}>${relation.target.id}>${relation.label}`}
                  className={styles.relationItem}
                  onPointerEnter={() => setPeekId(other.id)}
                  onPointerLeave={() => setPeekId(null)}
                >
                  <div className={styles.relationLine}>
                    <span className={styles.relationArrow} aria-hidden>
                      {outgoing ? "→" : "←"}
                    </span>
                    <span className={styles.relationLabel}>
                      {relation.label}
                    </span>
                    <button
                      type="button"
                      className={styles.relationOther}
                      onClick={() => goTo(other.id)}
                      onFocus={() => setPeekId(other.id)}
                      onBlur={() => setPeekId(null)}
                    >
                      {other.name}
                    </button>
                  </div>
                  {relation.description ? (
                    <div className={styles.relationDescription}>
                      {relation.description}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <div className={styles.detailSection}>
          {t("knowledgeBases.graphPassages", {
            count: detail.passages.length,
          })}
        </div>
        <ul className={styles.passageList}>
          {detail.passages.map((passage) => (
            <li
              key={`${passage.doc_id}:${passage.ordinal}`}
              className={styles.passageItem}
            >
              <div className={styles.passageSource}>
                {passage.filename} ·{" "}
                {t("knowledgeBases.chunkLabel", { n: passage.ordinal + 1 })}
              </div>
              <div className={styles.passageText}>
                {highlight(passage.text, entity.name, styles.passageMark)}
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  const graphActions = built ? (
    <div className={styles.actions}>
      <Input
        className={styles.search}
        allowClear
        prefix={<Search size={14} />}
        placeholder={t("knowledgeBases.graphSearch")}
        value={searchDraft}
        onChange={(event) => {
          setSearchDraft(event.target.value);
          if (!event.target.value) setSearch("");
        }}
        onPressEnter={() => setSearch(searchDraft.trim())}
      />
      {canWrite
        ? confirmBuild(
            <Button
              icon={<RefreshCw size={14} />}
              loading={building}
              disabled={!canBuild}
              title={t(
                canBuild
                  ? "knowledgeBases.graphRebuildHint"
                  : "knowledgeBases.graphNeedsModel",
              )}
            >
              {t("knowledgeBases.graphRebuild")}
            </Button>,
          )
        : null}
      {canWrite ? (
        <Popconfirm
          title={t("knowledgeBases.graphDeleteConfirm")}
          okText={t("common.confirm")}
          cancelText={t("common.cancel")}
          onConfirm={() => void remove()}
        >
          <Button
            danger
            icon={<Trash2 size={14} />}
            aria-label={t("knowledgeBases.graphDelete")}
            title={t("knowledgeBases.graphDelete")}
          />
        </Popconfirm>
      ) : null}
    </div>
  ) : null;

  const panel = (
    <>
      <div className={styles.toolbar}>
        <div className={styles.stats}>
          {stats && built ? (
            <>
              <Tag>
                {t("knowledgeBases.graphEntities", { count: stats.entities })}
              </Tag>
              <Tag>
                {t("knowledgeBases.graphRelationsTotal", {
                  count: stats.relations,
                })}
              </Tag>
              <Tag color={pending > 0 ? "processing" : undefined}>
                {t("knowledgeBases.graphDocuments", {
                  ready: stats.documents_ready,
                  total: stats.documents_total,
                })}
              </Tag>
              {passagesTotal > 0 ? (
                <Tag color={pending > 0 ? "processing" : undefined}>
                  {t("knowledgeBases.graphPassagesExtracted", {
                    done: passagesDone,
                    total: passagesTotal,
                  })}
                  {extracting ? ` · ${progressPercent}%` : null}
                </Tag>
              ) : null}
              {(stats.passages_failed ?? 0) > 0 ? (
                <Tag color="warning">
                  {t("knowledgeBases.graphPassagesFailed", {
                    count: stats.passages_failed,
                  })}
                </Tag>
              ) : null}
              {stats.documents_failed > 0 ? (
                <Tag color="error">
                  {t("knowledgeBases.graphDocumentsFailed", {
                    count: stats.documents_failed,
                  })}
                </Tag>
              ) : null}
            </>
          ) : null}
        </div>
        {embedded && actionsHost
          ? createPortal(graphActions, actionsHost)
          : graphActions}
      </div>
      {stats && showBuildingNotice ? (
        <Alert
          className={styles.notice}
          type={canBuild ? "info" : "warning"}
          showIcon
          message={t(
            canBuild
              ? "knowledgeBases.graphBuildingNotice"
              : "knowledgeBases.graphWaitingNotice",
            { count: pending },
          )}
        />
      ) : null}
      {stats && built && pending === 0 && stats.documents_partial > 0 ? (
        <Alert
          className={styles.notice}
          type="warning"
          showIcon
          message={t("knowledgeBases.graphPartialNotice", {
            count: stats.documents_partial,
          })}
        />
      ) : null}
      <Spin spinning={loading} delay={200}>
        <div
          ref={bodyRef}
          className={cx(styles.body, embedded && styles.bodyFill)}
          onKeyDown={(event) => {
            // Escape first lets go of the entity; only the next one closes the dialog.
            if (event.key !== "Escape" || !selectedId) return;
            event.stopPropagation();
            setSelectedId(null);
          }}
        >
          <div
            className={cx(styles.canvasPane, embedded && styles.canvasPaneFill)}
          >
            {extracting ? (
              <div
                className={styles.progress}
                role="progressbar"
                aria-label={t("knowledgeBases.graphPassagesExtracted", {
                  done: passagesDone,
                  total: passagesTotal,
                })}
                aria-valuemin={0}
                aria-valuemax={passagesTotal}
                aria-valuenow={passagesDone}
              >
                <div
                  className={styles.progressFill}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            ) : null}
            <div
              ref={frameRef}
              className={cx(
                styles.canvasFrame,
                !embedded && styles.canvasFrameFixed,
              )}
            >
              {renderCanvas()}
            </div>
            {built && nodes.length > 0 ? (
              <div className={styles.legend}>
                {typeCounts.map(({ type, count }) => {
                  const hidden = hiddenTypes.has(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      className={cx(
                        styles.legendItem,
                        hidden && styles.legendItemOff,
                      )}
                      aria-pressed={!hidden}
                      title={t(
                        hidden
                          ? "knowledgeBases.graphLegendShow"
                          : "knowledgeBases.graphLegendHide",
                        { type: typeLabel(type) },
                      )}
                      onClick={() => toggleType(type)}
                    >
                      <span className={cx(styles.legendDot, typeClass(type))} />
                      {typeLabel(type)}
                      <span className={styles.legendCount}>{count}</span>
                    </button>
                  );
                })}
                {stats && stats.entities > nodes.length && !search ? (
                  <span className={styles.legendNote}>
                    {t("knowledgeBases.graphTopNote", {
                      shown: nodes.length,
                      total: stats.entities,
                    })}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          {built ? (
            <aside
              className={cx(
                styles.detailPane,
                embedded && styles.detailPaneFill,
              )}
            >
              {renderDetail()}
            </aside>
          ) : null}
        </div>
      </Spin>
    </>
  );

  if (embedded) {
    if (!open) return null;
    return <div className={styles.embedded}>{panel}</div>;
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={1160}
      style={{ maxWidth: "calc(100vw - 24px)" }}
      destroyOnHidden
      title={t("knowledgeBases.graphTitle", { name: kbName })}
    >
      {panel}
    </Modal>
  );
}
