import SectionIcon from "./shared/SectionIcon";
import { libraryStyles as ui } from "./memoryStyles";
import { useEffect, useRef, useState, useId } from "react";
import { Button, Drawer, Skeleton, Space, Tag, Typography } from "@/ui";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  FolderTree,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  memoryDashboardApi,
  isAtomDeprecated,
  type AtomItem,
  type EntityItem,
  type EntityDetail,
  type EntityPage,
} from "../../../api/modules/memoryDashboard";
import Markdown from "../../../components/Markdown/LazyMarkdown";
import MemoryPipelineEmpty from "./shared/MemoryPipelineEmpty";
import { confirmDeprecateAtom } from "./shared/deprecateAtom";
import { confirmEditAtom } from "./shared/editAtom";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import CreateAtomModal from "./shared/createAtom";
import LineageStrip from "./shared/LineageStrip";
import { memoryTopicsStyles as styles } from "./memoryTopicsStyles";
import { memoryTopicIcon } from "./memoryTopicIcon";
import MemoryAtlas from "./MemoryAtlas";
import { GraphViewSwitch, type TreeView } from "./GraphViewSwitch";

interface Props {
  agentId: string;
  initialExpandEntityId?: string;
  onOpenLibrary?: (entityId?: string) => void;
  recentTopicCount?: number;
  readOnly?: boolean;
  embedded?: boolean;
  onChange?: () => void;
}

type Branch = { status: "loading" | "ready" | "error"; items: AtomItem[] };

export default function MemoryTree(props: Props) {
  const [revision, setRevision] = useState(0);
  return (
    <TopicTree
      key={JSON.stringify([props.agentId, revision])}
      {...props}
      onRefresh={() => setRevision((value) => value + 1)}
    />
  );
}

function topicAliases(entity: EntityItem): string[] {
  const names = entity.aliases
    .map((name) => name.trim())
    .filter((name) => name && name !== entity.canonical_name.trim());
  return Array.from(new Set(names));
}

function TopicTree({
  agentId,
  initialExpandEntityId,
  onOpenLibrary,
  recentTopicCount,
  readOnly,
  embedded,
  onChange,
  onRefresh,
}: Props & { onRefresh: () => void }) {
  const { t } = useTranslation();
  const compact = Boolean(onOpenLibrary);
  const editable = !compact && !readOnly;
  const [view, setView] = useState<TreeView>("atlas");
  const [topics, setTopics] = useState<EntityItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [branches, setBranches] = useState<Record<string, Branch>>({});
  const [selectedAtom, setSelectedAtom] = useState<AtomItem | null>(null);
  const [summaryEntity, setSummaryEntity] = useState<EntityItem | null>(null);
  const [create, setCreate] = useState<{ entityId?: string } | null>(null);
  const target = useRef<HTMLLIElement>(null);
  const started = useRef(new Map<string, number>());
  const [listRevision, setListRevision] = useState(0);
  const listId = useId();
  const { isActive } = useMemoryRequestGate(agentId);

  useEffect(() => {
    if (compact && view === "atlas") return;
    let active = true;
    setLoading(true);
    setFailed(false);
    memoryDashboardApi
      .listEntities(agentId, {
        limit: compact ? 3 : 200,
        order_by: "atom_count",
        order: "desc",
      })
      .then((result) => {
        if (active) {
          setTopics(result.items);
          setTotal(result.total);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [agentId, compact, listRevision, view]);

  useEffect(() => {
    if (!initialExpandEntityId) return;
    setExpanded(new Set([initialExpandEntityId]));
  }, [initialExpandEntityId]);

  function invalidateBranch(entityId: string) {
    started.current.delete(entityId);
    setBranches((old) => {
      const next = { ...old };
      delete next[entityId];
      return next;
    });
  }

  // Fetch only open branches. The identity token also rejects stale retry results.
  const sequence = useRef(0);
  useEffect(() => {
    for (const id of expanded) {
      if (started.current.has(id) || !topics.some((topic) => topic.id === id))
        continue;
      const token = ++sequence.current;
      started.current.set(id, token);
      const result = (branch: Branch) => {
        if (started.current.get(id) === token)
          setBranches((old) => ({ ...old, [id]: branch }));
      };
      result({ status: "loading", items: [] });
      memoryDashboardApi
        .listAtoms(agentId, {
          entity_id: id,
          limit: compact ? 2 : 200,
          order_by: "importance",
          order: "desc",
        })
        .then((data) => result({ status: "ready", items: data.items }))
        .catch(() => result({ status: "error", items: [] }));
    }
  }, [agentId, expanded, topics, compact, branches]);

  useEffect(() => {
    if (initialExpandEntityId && !loading)
      target.current?.scrollIntoView?.({ block: "nearest" });
  }, [initialExpandEntityId, loading]);

  function toggle(id: string) {
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function refreshTopic(entityId: string) {
    invalidateBranch(entityId);
    setListRevision((value) => value + 1);
    onChange?.();
  }
  function editAtom(atom: AtomItem) {
    confirmEditAtom({
      agentId,
      atom,
      isActive,
      onSuccess: (next) => {
        setSelectedAtom((current) => (current ? next : null));
        refreshTopic(next.entity_id);
      },
    });
  }
  function forgetAtom(atom: AtomItem) {
    confirmDeprecateAtom({
      agentId,
      atom,
      isActive,
      onSuccess: () => {
        setSelectedAtom(null);
        refreshTopic(atom.entity_id);
      },
    });
  }
  const count = topics.reduce((sum, topic) => sum + topic.atom_count, 0);
  const openTree = t("memory.topicBrowser.open", "查看完整记忆树");
  const retry = t("common.retry", "重试");
  return (
    <section
      className={styles.panel}
      data-compact={compact}
      data-embedded={embedded}
      aria-labelledby={embedded ? undefined : listId}
      aria-label={embedded ? t("memory.tabs.library", "记忆树") : undefined}
    >
      <header className={styles.header}>
        {!embedded && <SectionIcon icon={FolderTree} />}
        <div className={styles.titleBlock}>
          {!embedded && (
            <h3 id={listId}>{t("memory.tabs.library", "记忆树")}</h3>
          )}
          {compact && view === "atlas" && recentTopicCount != null && (
            <p>
              {t("memory.digest.newTopics", "近 7 天新增 {{n}} 个主题", {
                n: recentTopicCount,
              })}
            </p>
          )}
          {!(compact && view === "atlas") && !loading && !failed && (
            <p>
              {compact && total > topics.length
                ? t(
                    "memory.topicBrowser.top",
                    "按记忆数量展示前 {{n}} 个主题，共 {{total}} 个",
                    { n: topics.length, total },
                  )
                : t("memory.tree.entityCount", "{{n}} 个主题", { n: total })}
              {compact && recentTopicCount != null && (
                <>
                  {" "}
                  ·{" "}
                  {t("memory.digest.newTopics", "近 7 天新增 {{n}} 个主题", {
                    n: recentTopicCount,
                  })}
                </>
              )}
              {!compact && (
                <>
                  {" "}
                  · {agentId} ·{" "}
                  {total > topics.length
                    ? t("memory.topicBrowser.loaded", "已载入 {{n}} 条记忆", {
                        n: count,
                      })
                    : t("memory.tree.atomCount", "{{n}} 条记忆", { n: count })}
                </>
              )}
            </p>
          )}
        </div>
        <div className={styles.headerActions}>
          {compact && <GraphViewSwitch view={view} onChange={setView} />}
          {compact ? (
            <button
              type="button"
              className={styles.link}
              onClick={() => onOpenLibrary?.()}
            >
              {openTree} <ArrowRight size={14} />
            </button>
          ) : (
            <>
              {editable && (
                <Button
                  size="small"
                  icon={<Plus size={15} />}
                  onClick={() => setCreate({})}
                >
                  {t("memory.create.title", "新建记忆")}
                </Button>
              )}
              <Button
                size="small"
                aria-label={t("common.refresh", "刷新")}
                title={t("common.refresh", "刷新")}
                icon={<RefreshCw size={14} />}
                onClick={onRefresh}
              />
            </>
          )}
        </div>
      </header>
      {compact && view === "atlas" ? (
        <MemoryAtlas
          agentId={agentId}
          version={listRevision}
          compact
          onOpen={setSelectedAtom}
          onOpenTopic={onOpenLibrary}
        />
      ) : (
        <>
          {loading && topics.length === 0 ? (
            <Skeleton active paragraph={{ rows: 2 }} />
          ) : null}
          {failed && (
            <div role="alert" className={styles.note}>
              {t("memory.topicBrowser.loadFailed", "主题加载失败。")}{" "}
              <button type="button" onClick={onRefresh}>
                {retry}
              </button>
            </div>
          )}
          {!loading &&
            !failed &&
            topics.length === 0 &&
            (compact || readOnly ? (
              <p className={styles.note}>
                {t(
                  "memory.topicBrowser.empty",
                  "还没有记忆主题。产生长期记忆后，主题会显示在这里。",
                )}
              </p>
            ) : (
              <MemoryPipelineEmpty agentId={agentId} />
            ))}
          <ul className={styles.topics}>
            {topics.map((entity) => {
              const open = expanded.has(entity.id);
              const branch = branches[entity.id];
              const Icon = memoryTopicIcon(entity.entity_type || "");
              const aliases = topicAliases(entity);
              const panelId = listId + "-" + entity.id;
              return (
                <li
                  key={entity.id}
                  ref={entity.id === initialExpandEntityId ? target : undefined}
                  className={styles.topic}
                  data-open={open}
                >
                  <div className={styles.topicRow}>
                    <button
                      className={styles.disclosure}
                      type="button"
                      aria-expanded={open}
                      aria-controls={open ? panelId : undefined}
                      onClick={() => toggle(entity.id)}
                    >
                      <span className={styles.topicIcon}>
                        <Icon size={17} aria-hidden />
                      </span>
                      <span className={styles.identity}>
                        <strong>{entity.canonical_name}</strong>
                        <small>
                          {entityTypeLabel(entity.entity_type)} ·{" "}
                          {t("memory.tree.atomCount", "{{n}} 条记忆", {
                            n: entity.atom_count,
                          })}
                        </small>
                        {!compact && aliases.length > 0 && (
                          <small>
                            {t("memory.topicBrowser.alias", "也叫 {{names}}", {
                              names: aliases.join("、"),
                            })}
                          </small>
                        )}
                      </span>
                      <ChevronDown
                        size={15}
                        aria-hidden
                        className={styles.chevron}
                      />
                    </button>
                    {!compact && (
                      <div className={styles.actions}>
                        {entity.page_dirty && (
                          <small className={styles.dirty}>
                            {t("memory.topicBrowser.dirty", "待刷新")}
                          </small>
                        )}
                        {editable && (
                          <Button
                            size="small"
                            type="text"
                            aria-label={t(
                              "memory.create.addToTopicTip",
                              "在此主题下添加记忆",
                            )}
                            title={t(
                              "memory.create.addToTopicTip",
                              "在此主题下添加记忆",
                            )}
                            icon={<Plus size={15} />}
                            onClick={() => setCreate({ entityId: entity.id })}
                          />
                        )}
                        <Button
                          size="small"
                          type="text"
                          icon={<BookOpen size={15} />}
                          onClick={() => setSummaryEntity(entity)}
                        >
                          {t("memory.tree.viewSummary", "查看摘要")}
                        </Button>
                      </div>
                    )}
                  </div>
                  {open && (
                    <div id={panelId} className={styles.branch}>
                      {!branch || branch.status === "loading" ? (
                        <span className={styles.note} role="status">
                          {t("common.loading", "加载中…")}
                        </span>
                      ) : branch.status === "error" ? (
                        <div role="alert" className={styles.note}>
                          {t(
                            "memory.topicBrowser.atomFailed",
                            "记忆加载失败。",
                          )}{" "}
                          <button
                            type="button"
                            onClick={() => invalidateBranch(entity.id)}
                          >
                            {retry}
                          </button>
                        </div>
                      ) : branch.items.length === 0 ? (
                        <p className={styles.note}>
                          {t(
                            "memory.topicBrowser.branchEmpty",
                            "此主题暂无记忆。",
                          )}
                        </p>
                      ) : (
                        <ul className={styles.atoms}>
                          {branch.items.map((atom) => (
                            <li key={atom.id} className={styles.atom}>
                              <button
                                type="button"
                                className={styles.atomButton}
                                onClick={() => setSelectedAtom(atom)}
                              >
                                <span
                                  className={styles.assertion}
                                  data-deprecated={isAtomDeprecated(atom)}
                                >
                                  {atom.assertion}
                                </span>
                                <span className={styles.metadata}>
                                  {[
                                    atom.kind && kindLabel(atom.kind),
                                    !compact &&
                                      confidenceLabel(atom.confidence),
                                    !compact &&
                                      formatRelativeTime(atom.created_at),
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                              </button>
                              {editable && !isAtomDeprecated(atom) && (
                                <div className={styles.atomActions}>
                                  <Button
                                    type="text"
                                    size="small"
                                    aria-label={t(
                                      "memory.edit.tooltip",
                                      "编辑这条记忆",
                                    )}
                                    title={t(
                                      "memory.edit.tooltip",
                                      "编辑这条记忆",
                                    )}
                                    icon={<Pencil size={13} />}
                                    onClick={() => editAtom(atom)}
                                  />
                                  <Button
                                    type="text"
                                    size="small"
                                    danger
                                    aria-label={t(
                                      "memory.tree.deprecateTooltip",
                                    )}
                                    title={t("memory.tree.deprecateTooltip")}
                                    icon={<Trash2 size={13} />}
                                    onClick={() => forgetAtom(atom)}
                                  />
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {compact && (
                        <button
                          type="button"
                          className={styles.link}
                          onClick={() => onOpenLibrary?.(entity.id)}
                        >
                          {t(
                            "memory.topicBrowser.openTopic",
                            "在记忆树中查看此主题",
                          )}{" "}
                          <ArrowRight size={13} />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <AtomDetailDrawer
        open={!!selectedAtom}
        atom={selectedAtom}
        agentId={agentId}
        isActive={isActive}
        readOnly={!editable}
        onClose={() => setSelectedAtom(null)}
        onDeprecated={(atom) => {
          setSelectedAtom(null);
          refreshTopic(atom.entity_id);
        }}
        onReplaced={(next) => {
          setSelectedAtom(next);
          refreshTopic(next.entity_id);
        }}
      />
      <EntitySummaryDrawer
        agentId={agentId}
        entity={summaryEntity}
        onClose={() => setSummaryEntity(null)}
      />
      {editable && (
        <CreateAtomModal
          open={!!create}
          agentId={agentId}
          entities={topics}
          isActive={isActive}
          presetEntityId={create?.entityId}
          onClose={() => setCreate(null)}
          onSuccess={(atom) => {
            setExpanded((old) => new Set(old).add(atom.entity_id));
            refreshTopic(atom.entity_id);
          }}
        />
      )}
    </section>
  );
}

export function AtomDetailDrawer({
  open,
  atom,
  agentId,
  onClose,
  onDeprecated,
  onReplaced,
  readOnly,
  isActive,
}: {
  readOnly: boolean;
  isActive?: () => boolean;
  open: boolean;
  atom: AtomItem | null;
  agentId: string;
  onClose: () => void;
  onDeprecated?: (atom: AtomItem) => void;
  onReplaced?: (atom: AtomItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <Drawer
      rootClassName={ui.detailDrawer}
      title={t("memory.atomDetail", "记忆详情")}
      open={open}
      onClose={onClose}
      width={520}
    >
      {atom ? (
        <div>
          <Space size={4} wrap style={{ marginBottom: 12 }}>
            {atom.kind ? <Tag>{kindLabel(atom.kind)}</Tag> : null}
            <Tag>重要程度：{importanceLabel(atom.importance)}</Tag>
            <Tag>可信度：{confidenceLabel(atom.confidence)}</Tag>
            <Tag color={isAtomDeprecated(atom) ? "red" : "green"}>
              {isAtomDeprecated(atom) ? "已忘记" : "在用"}
            </Tag>
          </Space>
          <LineageStrip agentId={agentId} atom={atom} />
          <Typography.Title level={5}>记忆内容</Typography.Title>
          <Typography.Paragraph>{atom.assertion}</Typography.Paragraph>
          {(atom.search_terms ?? []).length > 0 ? (
            <>
              <Typography.Title level={5}>关联关键词</Typography.Title>
              <Space size={4} wrap>
                {(atom.search_terms ?? []).map((s) => (
                  <Tag key={s}>{s}</Tag>
                ))}
              </Space>
            </>
          ) : null}
          <Typography.Paragraph
            type="secondary"
            style={{ fontSize: 12, marginTop: 16 }}
          >
            首次记录于 {formatRelativeTime(atom.created_at)}
            {atom.occurred_at
              ? ` · 发生于 ${formatRelativeTime(atom.occurred_at)}`
              : ""}
          </Typography.Paragraph>

          {/* Actions, shown only for active atoms */}
          {!readOnly && !isAtomDeprecated(atom) ? (
            <>
              <Typography.Title level={5} style={{ marginTop: 12 }}>
                {t("memory.tree.actions")}
              </Typography.Title>
              <Space>
                <Button
                  onClick={() =>
                    confirmEditAtom({
                      agentId,
                      atom,
                      isActive,
                      onSuccess: onReplaced,
                    })
                  }
                >
                  {t("memory.edit.action", "编辑这条记忆")}
                </Button>
                <Button
                  danger
                  onClick={() =>
                    confirmDeprecateAtom({
                      agentId,
                      atom,
                      isActive,
                      onSuccess: () => onDeprecated?.(atom),
                    })
                  }
                >
                  {t("memory.tree.deprecate")}
                </Button>
              </Space>
            </>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Entity summary (L3 page) drawer
// ---------------------------------------------------------------------------

function EntitySummaryDrawer({
  agentId,
  entity,
  onClose,
}: {
  agentId: string;
  entity: EntityItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<EntityDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!entity) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setDetail(null);
    memoryDashboardApi
      .getEntity(agentId, entity.id)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, entity]);

  const page = detail?.page ?? null;
  const aliases = entity ? topicAliases(entity) : [];

  return (
    <Drawer
      title={t("memory.entitySummary", "主题摘要")}
      open={!!entity}
      onClose={onClose}
      width={560}
      styles={{ wrapper: { maxWidth: "100vw" } }}
    >
      {entity ? (
        <div>
          <Space size={4} wrap style={{ marginBottom: 4 }}>
            <BookOpen size={16} aria-hidden />
            <span style={{ fontSize: 16, fontWeight: 600 }}>
              {entity.canonical_name}
            </span>
            <Tag>{entityTypeLabel(entity.entity_type)}</Tag>
            <Tag color="blue">{entity.atom_count} 条记忆</Tag>
            {page?.dirty ? <Tag color="orange">待刷新</Tag> : null}
          </Space>
          {aliases.length > 0 ? (
            <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
              也叫 {aliases.join("、")}
            </Typography.Paragraph>
          ) : null}

          <EntitySummaryBody loading={loading} failed={failed} page={page} />
        </div>
      ) : null}
    </Drawer>
  );
}

function EntitySummaryBody({
  loading,
  failed,
  page,
}: {
  loading: boolean;
  failed: boolean;
  page: EntityPage | null;
}) {
  if (loading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (failed) {
    return (
      <Typography.Paragraph type="danger">
        摘要加载失败，请稍后重试。
      </Typography.Paragraph>
    );
  }
  if (!page || !page.summary_markdown.trim()) {
    return (
      <div style={{ marginTop: 12 }}>
        <Typography.Paragraph type="secondary">
          这个主题的摘要还没有生成。
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          新建主题或有新记忆改动后，系统会在后台自动整理出一份长文摘要，稍后回来即可查看。
        </Typography.Paragraph>
      </div>
    );
  }
  return (
    <>
      {page.headline ? (
        <Typography.Paragraph
          style={{
            fontSize: 13,
            color: "var(--fn-text-secondary)",
            background: "var(--fn-bg-hover, #fafafa)",
            borderRadius: 6,
            padding: "8px 12px",
          }}
        >
          {page.headline}
        </Typography.Paragraph>
      ) : null}
      <div style={{ marginTop: 4 }}>
        <Markdown content={page.summary_markdown} />
      </div>
      <Typography.Paragraph
        type="secondary"
        style={{ fontSize: 12, marginTop: 16 }}
      >
        版本 v{page.summary_version} · 更新于{" "}
        {formatRelativeTime(page.updated_at)}
        {page.dirty ? " · 有新记忆改动，后台稍后会自动刷新这份摘要" : ""}
      </Typography.Paragraph>
    </>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function kindLabel(k: string): string {
  switch (k) {
    case "Fact":
      return "事实";
    case "Decision":
      return "决定";
    case "Task":
      return "任务";
    case "Preference":
      return "偏好";
    case "ConflictCandidate":
      return "可能矛盾";
    default:
      return k;
  }
}

function entityTypeLabel(t: string): string {
  switch ((t || "").toLowerCase()) {
    case "person":
      return "人物";
    case "place":
      return "地点";
    case "project":
      return "项目";
    case "tool":
      return "工具";
    case "concept":
      return "概念";
    case "organization":
      return "组织";
    case "event":
      return "事件";
    default:
      return t || "其它";
  }
}

function importanceLabel(v: string): string {
  return v === "high" ? "非常重要" : v === "medium" ? "重要" : "一般";
}

function confidenceLabel(v: string): string {
  return v === "high" ? "很有把握" : v === "medium" ? "一般把握" : "不太确定";
}

function formatRelativeTime(iso: string): string {
  try {
    const then = new Date(iso).getTime();
    const now = Date.now();
    const diffSec = Math.max(0, Math.floor((now - then) / 1000));
    if (diffSec < 60) return "刚刚";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay} 天前`;
    const diffMonth = Math.floor(diffDay / 30);
    if (diffMonth < 12) return `${diffMonth} 个月前`;
    return `${Math.floor(diffMonth / 12)} 年前`;
  } catch {
    return iso;
  }
}
