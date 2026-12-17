import { libraryStyles as ui } from "./memoryStyles";
/**
 * AtomsList.tsx — paginated list of memories with a detail drawer.
 *
 * Uses a combined user-facing view: type filters instead of technical kind tags,
 * star importance, percentage confidence, relative timestamps, and no raw metadata IDs.
 */

import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Progress, Select, Space, Tag, Typography } from "@/ui";
import { Layers, Plus, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDate } from "@/utils/formatMessageTime";

import {
  memoryDashboardApi,
  isAtomDeprecated,
  type AtomItem,
  type AtomKind,
  type EntityItem,
  type Importance,
  type ListAtomsBody,
} from "../../../api/modules/memoryDashboard";
import { readMemoryTopics } from "./memoryTopicDirectory";
import KindBreakdown from "./KindBreakdown";
import MemoryLayerView from "./shared/MemoryLayerView";
import LineageStrip from "./shared/LineageStrip";
import MemoryPipelineEmpty from "./shared/MemoryPipelineEmpty";
import { confirmDeprecateAtom } from "./shared/deprecateAtom";
import { confirmEditAtom } from "./shared/editAtom";
import CreateAtomModal from "./shared/createAtom";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";

const PAGE_SIZE = 20;

// Type filter: map backend enum values to user-facing labels.
const KIND_OPTIONS: { value: AtomKind | ""; label: string }[] = [
  { value: "", label: "全部类型" },
  { value: "Fact", label: "事实" },
  { value: "Decision", label: "决定" },
  { value: "Task", label: "任务" },
  { value: "Preference", label: "偏好" },
  { value: "ConflictCandidate", label: "可能矛盾" },
];

const IMPORTANCE_OPTIONS: { value: Importance | ""; label: string }[] = [
  { value: "", label: "全部" },
  { value: "low", label: "一般" },
  { value: "medium", label: "重要" },
  { value: "high", label: "非常重要" },
];

export type MemoryTopic = { id: string; name: string; aliases?: string[] };
interface Props {
  agentId: string;
  query?: string;
  topic?: MemoryTopic | null;
  directory?: EntityItem[];
  listLayout?: ReactNode;
  showCreate?: boolean;
  version?: number;
  onPickTopic?: (topic: MemoryTopic) => void;
  onChange?: () => void;
}

export default function AtomsList({
  agentId,
  query = "",
  topic,
  directory,
  listLayout,
  showCreate = true,
  version = 0,
  onPickTopic,
  onChange,
}: Props) {
  const { t, i18n } = useTranslation();
  const timeZone = useServerTimezone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [items, setItems] = useState<AtomItem[]>([]);
  const [revision, setRevision] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<AtomKind | "">("");
  const [importance, setImportance] = useState<Importance | "">("");
  const [selected, setSelected] = useState<AtomItem | null>(null);
  const [loadedEntities, setEntities] = useState<EntityItem[]>([]);
  const entities = directory ?? loadedEntities;
  const [createOpen, setCreateOpen] = useState(false);
  const names = useMemo(
    () => new Map(entities.map((e) => [e.id, e])),
    [entities],
  );
  const needle = query.toLocaleLowerCase();
  const matchesName = (name: string, aliases: string[] = []) =>
    [name, ...aliases].some((value) =>
      value.toLocaleLowerCase().includes(needle),
    );
  const matches =
    needle && onPickTopic && !topic
      ? entities.filter((e) => matchesName(e.canonical_name, e.aliases))
      : [];
  const bodyQuery =
    topic && matchesName(topic.name, topic.aliases) ? "" : query;
  const entityId = topic?.id;
  const listGate = useMemoryRequestGate(
    JSON.stringify([agentId, page, kind, importance, bodyQuery, entityId]),
  );
  const entityGate = useMemoryRequestGate(agentId);
  const actionModal = useRef<{ destroy: () => void } | null>(null);

  useLayoutEffect(() => {
    setItems([]);
    setTotal(0);
    setPage(1);
    setLoading(Boolean(agentId));
    setSelected(null);
    setEntities([]);
    setCreateOpen(false);
    return () => {
      actionModal.current?.destroy();
      actionModal.current = null;
    };
  }, [agentId]);

  useLayoutEffect(() => {
    setPage(1);
    setItems([]);
    setTotal(0);
    setLoading(true);
  }, [bodyQuery, entityId]);

  const load = useCallback(async () => {
    const isCurrent = listGate.begin();
    if (!isCurrent) return;
    setFailed(false);
    setLoading(true);
    const body: ListAtomsBody = {
      offset: (page - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
    };
    if (bodyQuery) body.query = bodyQuery;
    if (entityId) body.entity_id = entityId;
    if (kind) body.candidate_type = kind;
    if (importance) body.importance_min = importance;
    try {
      const r = await memoryDashboardApi.listAtoms(agentId, body);
      if (!isCurrent()) return;
      if (page > 1 && r.total <= (page - 1) * PAGE_SIZE) {
        setPage(Math.max(1, Math.ceil(r.total / PAGE_SIZE)));
        return;
      }
      setItems(r.items);
      setTotal(r.total);
    } catch {
      if (isCurrent()) {
        setFailed(true);
        setItems([]);
        setTotal(0);
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [agentId, page, kind, importance, listGate, bodyQuery, entityId]);
  const reload = useRef(load);
  useLayoutEffect(() => {
    reload.current = load;
  }, [load]);

  const loadEntities = useCallback(
    async (clearOnError: boolean) => {
      const isCurrent = entityGate.begin();
      if (!isCurrent || entityId || directory) return;
      try {
        const result = await readMemoryTopics(agentId, isCurrent);
        if (isCurrent()) setEntities(result);
      } catch {
        if (isCurrent() && clearOnError) setEntities([]);
      }
    },
    [agentId, entityGate, entityId, directory],
  );

  useEffect(() => {
    if (!agentId) return;
    void load();
  }, [agentId, load, version]);

  useEffect(() => {
    if (agentId) void loadEntities(true);
  }, [agentId, loadEntities, version]);

  const handleDeprecate = (atom: AtomItem) => {
    actionModal.current = confirmDeprecateAtom({
      agentId,
      atom,
      isActive: entityGate.isActive,
      onSuccess: () => {
        if (!entityGate.isActive()) return;
        setSelected(null);
        onChange?.();
        setRevision((n) => n + 1);
        void reload.current();
      },
    });
  };

  const handleEdit = (atom: AtomItem) => {
    actionModal.current = confirmEditAtom({
      agentId,
      atom,
      isActive: entityGate.isActive,
      onSuccess: (next) => {
        if (!entityGate.isActive()) return;
        setSelected(next);
        setRevision((n) => n + 1);
        void reload.current();
      },
    });
  };

  const filters = (
    <div className={ui.atomFilters}>
      <label>
        <span>{t("memory.list.kind", "类型")}</span>
        <Select
          aria-label={t("memory.list.kind", "类型")}
          value={kind}
          onChange={(v) => {
            setKind(v);
            setPage(1);
          }}
          options={KIND_OPTIONS}
        />
      </label>
      <label>
        <span>{t("memory.list.importanceMin", "重要程度不低于")}</span>
        <Select
          aria-label={t("memory.list.importanceMin", "重要程度不低于")}
          value={importance}
          onChange={(v) => {
            setImportance(v);
            setPage(1);
          }}
          options={IMPORTANCE_OPTIONS}
        />
      </label>
    </div>
  );
  const filterCount = Number(Boolean(kind)) + Number(Boolean(importance));
  const toolbar = (
    <div className={ui.atomTools}>
      <Button
        size="small"
        icon={<SlidersHorizontal size={14} />}
        aria-expanded={filtersOpen}
        onClick={() => setFiltersOpen(!filtersOpen)}
      >
        {t("memory.list.filters", "筛选")}
        {filterCount > 0 && ` · ${filterCount}`}
      </Button>
      {showCreate && (
        <Button
          size="small"
          icon={<Plus size={14} />}
          onClick={() => setCreateOpen(true)}
        >
          {entityId
            ? t("memory.create.titleInTopic", "在此主题下添加记忆")
            : t("memory.create.title", "新建记忆")}
        </Button>
      )}
    </div>
  );

  // Guided empty only when no filter is active — a filtered-out list must
  // keep the plain empty so it doesn't read as "distillation pending".
  const noFilterActive = !kind && !importance && !entityId && !query;

  function sourceText(atom: AtomItem) {
    const quote = atom.verbatim_quote?.trim();
    if (!quote) return t("memory.list.quoteMissing", "未提供");
    if (quote === atom.assertion.trim())
      return t("memory.list.quoteMatches", "同正文");
    return quote;
  }

  return (
    <>
      <MemoryLayerView<AtomItem>
        icon={Layers}
        title={topic?.name ?? t("memory.workspace.all", "全部记忆")}
        embedded
        headerControl={listLayout}
        belowToolbar={
          <>
            {filtersOpen && (
              <>
                {filters}
                <KindBreakdown
                  key={agentId}
                  agentId={agentId}
                  revision={revision + version}
                  label={kindLabel}
                />
              </>
            )}
            {onPickTopic && matches.length > 0 && (
              <div className={ui.topicMatches}>
                <span>{t("memory.list.matchingTopics", "匹配的主题")}</span>
                {matches.length <= 4 ? (
                  matches.map((match) => (
                    <Button
                      key={match.id}
                      size="small"
                      onClick={() =>
                        onPickTopic({
                          id: match.id,
                          name: match.canonical_name,
                          aliases: match.aliases,
                        })
                      }
                    >
                      {match.canonical_name}
                    </Button>
                  ))
                ) : (
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={null}
                    aria-label={t("memory.list.matchingTopics", "匹配的主题")}
                    placeholder={t("memory.tree.entityCount", "{{n}} 个主题", {
                      n: matches.length,
                    })}
                    options={matches.map((match) => ({
                      value: match.id,
                      label: match.canonical_name,
                    }))}
                    onChange={(id: string) => {
                      const match = names.get(id);
                      if (match)
                        onPickTopic({
                          id,
                          name: match.canonical_name,
                          aliases: match.aliases,
                        });
                    }}
                  />
                )}
              </div>
            )}
          </>
        }
        toolbar={toolbar}
        items={items}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        hideSinglePage
        onPageChange={setPage}
        loading={loading}
        emptyText={t("memory.list.noMatches", "没有符合条件的记忆")}
        emptyContent={
          failed ? (
            <Button onClick={load}>{t("common.retry", "重试")}</Button>
          ) : noFilterActive ? (
            <MemoryPipelineEmpty agentId={agentId} />
          ) : undefined
        }
        keyOf={(a) => a.id}
        selected={selected}
        onItemClick={setSelected}
        onCloseDrawer={() => setSelected(null)}
        drawerTitle={t("memory.atomDetail", "记忆详情")}
        drawerWidth={560}
        renderItem={(a) => (
          <span className={ui.atomEntry}>
            <span className={ui.atomText}>{a.assertion}</span>
            <span className={ui.atomContext}>
              {isAtomDeprecated(a) && (
                <span>{t("memory.catalog.forgotten", "已忘记")}</span>
              )}
              <span>
                {topic && a.kind
                  ? kindLabel(a.kind)
                  : (names.get(a.entity_id)?.canonical_name ??
                    topic?.name ??
                    t("memory.list.unnamedTopic", "未命名主题"))}
              </span>
            </span>
            <span className={ui.atomQuote}>
              <span className={ui.quoteLabel}>
                {t("memory.list.quoteLabel", "原文")}
              </span>{" "}
              {sourceText(a)}
            </span>
            <time className={ui.atomDate} dateTime={a.created_at}>
              {formatServerDate(a.created_at, timeZone, i18n.language)}
            </time>
          </span>
        )}
        renderDrawer={(atom) => (
          <div>
            <Space size={8} wrap style={{ marginBottom: 12 }}>
              {atom.kind ? <Tag>{kindLabel(atom.kind)}</Tag> : null}
              <ImportanceStars importance={atom.importance} />
              <Tag color={isAtomDeprecated(atom) ? "red" : "default"}>
                {isAtomDeprecated(atom) ? "已忘记" : "在用"}
              </Tag>
            </Space>

            <LineageStrip agentId={agentId} atom={atom} />

            <Typography.Title level={5}>记忆内容</Typography.Title>
            <Typography.Paragraph>{atom.assertion}</Typography.Paragraph>

            <Typography.Title level={5}>
              {t("memory.list.quoteLabel", "原文")}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {sourceText(atom)}
            </Typography.Paragraph>

            <Typography.Title level={5}>可信度</Typography.Title>
            <ConfidenceBar confidence={atom.confidence} />

            {(atom.search_terms ?? []).length > 0 ? (
              <>
                <Typography.Title level={5} style={{ marginTop: 12 }}>
                  关联关键词
                </Typography.Title>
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

            {!isAtomDeprecated(atom) ? (
              <>
                <Typography.Title level={5} style={{ marginTop: 12 }}>
                  {t("memory.tree.actions", "操作")}
                </Typography.Title>
                <Space>
                  <Button onClick={() => handleEdit(atom)}>
                    {t("memory.edit.action", "编辑这条记忆")}
                  </Button>
                  <Button danger onClick={() => handleDeprecate(atom)}>
                    {t("memory.tree.deprecate", "弃用这条记忆")}
                  </Button>
                </Space>
              </>
            ) : null}
          </div>
        )}
      />
      <CreateAtomModal
        open={createOpen}
        agentId={agentId}
        entities={entities}
        presetEntityId={entityId}
        isActive={entityGate.isActive}
        onClose={() => {
          if (entityGate.isActive()) setCreateOpen(false);
        }}
        onSuccess={() => {
          if (!entityGate.isActive()) return;
          setRevision((n) => n + 1);
          void reload.current();
          void loadEntities(false);
          onChange?.();
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Visual helpers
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

function ImportanceStars({ importance }: { importance: string }) {
  const n = importance === "high" ? 3 : importance === "medium" ? 2 : 1;
  return (
    <span
      title={`重要程度：${
        importance === "high"
          ? "非常重要"
          : importance === "medium"
            ? "重要"
            : "一般"
      }`}
      style={{
        color: "var(--fn-color-warning)",
        fontSize: 13,
        letterSpacing: 1,
      }}
    >
      {"★".repeat(n)}
      <span style={{ color: "var(--fn-border-strong)" }}>
        {"★".repeat(3 - n)}
      </span>
    </span>
  );
}

function ConfidenceBar({ confidence }: { confidence: string }) {
  const pct = confidence === "high" ? 90 : confidence === "medium" ? 60 : 30;
  const label =
    confidence === "high"
      ? "很有把握"
      : confidence === "medium"
        ? "一般把握"
        : "不太确定";
  return (
    <div style={{ maxWidth: 320 }}>
      <Progress
        percent={pct}
        size="small"
        strokeColor={
          confidence === "high"
            ? "var(--fn-text-brand)"
            : confidence === "medium"
              ? "var(--fn-color-warning)"
              : "var(--fn-color-danger)"
        }
        format={() => label}
      />
    </div>
  );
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
