import SectionIcon from "./shared/SectionIcon";
import { useEffect, useRef, useState, useId } from "react";
import { Button, Skeleton } from "@/ui";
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
} from "../../../api/modules/memoryDashboard";
import MemoryPipelineEmpty from "./shared/MemoryPipelineEmpty";
import { confirmDeprecateAtom } from "./shared/deprecateAtom";
import { confirmEditAtom } from "./shared/editAtom";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import CreateAtomModal from "./shared/createAtom";
import { memoryTopicsStyles as styles } from "./memoryTopicsStyles";
import { memoryTopicIcon } from "./memoryTopicIcon";
import MemoryAtlas from "./MemoryAtlas";
import {
  AtomDetailDrawer,
  EntitySummaryDrawer,
  confidenceLabel,
  entityTypeLabel,
  formatRelativeTime,
  kindLabel,
  topicAliases,
} from "./MemoryTreeDrawers";
export { AtomDetailDrawer };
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
                    {
                      n: topics.length,
                      total,
                    },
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

