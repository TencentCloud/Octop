/**
 * ProfileOverview.tsx — user profile overview.
 *
 * Single-column dossier with real stats from statsCounts, grouped profile
 * sections, optional review action, and no fabricated backend-unsupported data.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Skeleton, Space, Tag, Tooltip } from "@/ui";
import {
  ChevronRight,
  Crosshair,
  Loader2,
  MessageSquare,
  RefreshCw,
  Tags,
  User,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import {
  calendarDaysAgo,
  formatServerYmd,
} from "../../../utils/formatMessageTime";
import type { TFunction } from "i18next";
import { cn } from "@octop/ui";

import {
  memoryDashboardApi,
  type AtomItem,
  type EntityItem,
  type StatsCounts,
} from "../../../api/modules/memoryDashboard";
import { MEMORY_COLOR_VARS } from "./memoryStyles";

const STAT_ITEM_CLASS =
  "flex min-w-0 flex-1 flex-col items-center gap-0.5 px-3 [&+&]:border-l [&+&]:border-border";
const GROUP_TITLE_CLASS =
  "text-sm font-semibold text-foreground";

interface Props {
  agentId: string;
  summaryIds?: ReadonlySet<string>;
  overviewCounts?: StatsCounts | null;
  /** Jump to the review tab when the profile-review action is clicked. */
  onReview?: () => void;
  /** Jump to the memory tree; entityId can auto-expand the corresponding topic. */
  onViewAll?: (entityId?: string) => void;
}

interface PageState {
  aboutMe: AtomItem[];
  focus: AtomItem[];
  toldMe: AtomItem[];
  entities: EntityItem[];
  counts: StatsCounts | null;
  firstLoading: boolean;
  refreshing: boolean;
}

const INITIAL_STATE: PageState = {
  aboutMe: [],
  focus: [],
  toldMe: [],
  entities: [],
  counts: null,
  firstLoading: true,
  refreshing: false,
};

/** Number of rows fetched per section. */
const SECTION_FETCH = 12;

/** Maximum visible rows per section before moving overflow behind view-all. */
const SECTION_VISIBLE = 6;

type TFn = TFunction;

interface ConceptItem {
  id: string;
  /** Owning entity_id used to auto-expand the topic when jumping to the memory library. */
  entityId: string;
  title: string;
  meta?: React.ReactNode;
}

export default function ProfileOverview({
  agentId,
  summaryIds,
  overviewCounts,
  onReview,
  onViewAll,
}: Props) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [state, setState] = useState<PageState>(INITIAL_STATE);

  const embedded = summaryIds !== undefined;
  const loadAll = useCallback(async () => {
    if (!agentId) return;
    setState((s) => ({ ...s, refreshing: true }));

    const results = await Promise.allSettled([
      memoryDashboardApi.terminalAboutMe(agentId, SECTION_FETCH),
      memoryDashboardApi.terminalCurrentFocus(agentId, SECTION_FETCH),
      memoryDashboardApi.terminalThingsYouToldMe(agentId, SECTION_FETCH),
      memoryDashboardApi.terminalEntities(agentId, SECTION_FETCH),
      embedded
        ? Promise.resolve(null)
        : memoryDashboardApi.statsCounts(agentId),
    ]);

    const [aboutMe, focus, toldMe, entities, counts] = results;

    setState({
      aboutMe: aboutMe.status === "fulfilled" ? aboutMe.value.items : [],
      focus: focus.status === "fulfilled" ? focus.value.items : [],
      toldMe: toldMe.status === "fulfilled" ? toldMe.value.items : [],
      entities: entities.status === "fulfilled" ? entities.value.items : [],
      counts: counts.status === "fulfilled" ? counts.value : null,
      firstLoading: false,
      refreshing: false,
    });
  }, [agentId, embedded]);

  useEffect(() => {
    if (!agentId) return;
    void loadAll();
  }, [agentId, loadAll]);

  const { firstLoading, refreshing } = state;
  const counts = embedded ? overviewCounts : state.counts;
  function additional(atoms: AtomItem[]) {
    return atoms.filter((atom) => !summaryIds?.has(atom.id));
  }
  const pending = counts?.candidates_pending ?? 0;

  return (
    <section
      className={cn(
        MEMORY_COLOR_VARS,
        embedded ? "flex flex-col gap-0 p-0" : "flex flex-col gap-4 pt-1",
      )}
    >
      {/* Dossier header: avatar, title, actions, and stats */}
      {(!embedded || (onReview && pending > 0)) && (
        <header
          className={
            embedded
              ? "flex items-end border-0 bg-transparent p-0 pb-[9px]"
              : "flex flex-col gap-3.5 rounded-xl border border-border bg-[linear-gradient(135deg,color-mix(in_srgb,var(--primary)_6%,transparent),transparent_46%)] px-[18px] py-4 dark:bg-[linear-gradient(135deg,rgba(240,139,154,0.1),transparent_46%)]"
          }
        >
          <div className="flex items-center gap-3.5 max-md:flex-wrap">
            {!summaryIds && (
              <>
                <div
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,var(--primary),color-mix(in srgb, var(--primary) 80%, var(--foreground)))] text-[22px] text-primary-foreground shadow-[0_4px_12px_color-mix(in_srgb,var(--primary)_28%,transparent)]"
                  aria-hidden
                >
                  <User size={16} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                  <h2 className="m-0 text-[17px] font-semibold tracking-[-0.01em] text-foreground">
                    {t("memory.overview.heroTitle", "用户画像")}
                  </h2>
                  <div className="text-xs leading-[1.5] text-muted-foreground">
                    {t(
                      "memory.overview.profileSubtitle",
                      "AI 当前对你的结构化理解，只展示高价值结论，并非完整记忆库。",
                    )}
                  </div>
                </div>
              </>
            )}
            <div className="inline-flex shrink-0 items-center gap-2">
              {onReview && pending > 0 ? (
                <Button size="small" onClick={onReview}>
                  {t("memory.overview.reviewAction", "整理画像")}
                  <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[11px] leading-4 tabular-nums text-primary-foreground">
                    {pending}
                  </span>
                </Button>
              ) : null}
              {!embedded && (
                <Tooltip title={t("common.refresh", "刷新")}>
                  <Button
                    size="small"
                    icon={
                      refreshing ? (
                        <Loader2 size={14} />
                      ) : (
                        <RefreshCw size={14} />
                      )
                    }
                    aria-label={t("common.refresh", "刷新")}
                    onClick={() => void loadAll()}
                    disabled={refreshing}
                  />
                </Tooltip>
              )}
            </div>
          </div>

          {!embedded && (
            <div className="flex items-stretch gap-0 rounded-[10px] border border-border bg-card px-3.5 py-2.5 shadow-[0_2px_8px_rgba(0,0,0,0.03)]">
              {firstLoading ? (
                <Skeleton.Input
                  active
                  size="small"
                  style={{ width: 300, height: 20, minHeight: 20 }}
                />
              ) : counts ? (
                <>
                  <Stat
                    value={counts.atoms}
                    label={t("memory.overview.memories", "条记忆")}
                  />
                  <Stat
                    value={counts.episodes}
                    label={t("memory.overview.episodesShort", "段对话片段")}
                  />
                  <Stat
                    value={counts.entities}
                    label={t("memory.overview.entitiesShort", "个人物/事物")}
                  />
                  <Stat
                    value={counts.atoms_delta_7d}
                    label={t(
                      "memory.overview.atomsDelta7dShort",
                      "条近7天新增",
                    )}
                  />
                </>
              ) : null}
            </div>
          )}
        </header>
      )}

      {/* Body: one white card with vertical internal groups */}
      <div
        className={
          embedded
            ? "block rounded-none border-0 bg-transparent"
            : "flex flex-col overflow-hidden rounded-xl border border-border bg-card"
        }
      >
        <ProfileGroup
          embedded={embedded}
          icon={<User size={14} />}
          title={
            embedded
              ? t("memory.summary.morePrefs", "已记录的偏好")
              : t("memory.terminal.aboutMe", "关于你")
          }
          subtitle={
            embedded
              ? t("memory.summary.topicPrefs", "来自各个记忆主题")
              : t("memory.terminal.aboutMeDesc", "长期稳定的偏好与事实")
          }
          loading={firstLoading}
          total={state.aboutMe.length}
          items={additional(state.aboutMe).map((a) =>
            atomToConceptItem(a, t, timeZone, embedded),
          )}
          emptyHint={t(
            "memory.terminal.emptyAboutMe",
            "Octop 还在了解你，多聊几次就会补上",
          )}
          onViewAll={onViewAll}
        />
        <ProfileGroup
          embedded={embedded}
          icon={<Crosshair size={14} />}
          title={t("memory.terminal.currentFocus", "当前重点")}
          subtitle={t(
            "memory.terminal.currentFocusDesc",
            "进行中的任务和最近的决定",
          )}
          loading={firstLoading}
          total={state.focus.length}
          items={additional(state.focus).map((a) =>
            atomToConceptItem(a, t, timeZone, embedded),
          )}
          emptyHint={t("memory.terminal.emptyFocus", "暂时没有进行中的任务")}
          onViewAll={onViewAll}
        />
        <ProfileGroup
          embedded={embedded}
          icon={<MessageSquare size={14} />}
          title={t("memory.terminal.toldMe", "你提到的事实")}
          subtitle={t(
            "memory.terminal.toldMeDesc",
            "最近被 Octop 记下的关键内容",
          )}
          loading={firstLoading}
          total={state.toldMe.length}
          items={additional(state.toldMe).map((a) =>
            atomToConceptItem(a, t, timeZone, embedded),
          )}
          emptyHint={t("memory.terminal.emptyToldMe", "还没有记下明确事实")}
          onViewAll={onViewAll}
        />
        <EntityGroup
          embedded={embedded}
          loading={firstLoading}
          entities={state.entities}
          t={t}
        />
      </div>
    </section>
  );
}

function Stat({
  value,
  label,
  warn,
}: {
  value: React.ReactNode;
  label: string;
  warn?: boolean;
}) {
  return (
    <div className={STAT_ITEM_CLASS}>
      <span
        className={cn(
          "text-[19px] leading-[1.1] font-[650] tracking-[-0.02em] tabular-nums text-foreground",
          warn && "text-[#f59e0b]",
        )}
      >
        {value}
      </span>
      <span className="text-center text-[11px] leading-[1.3] text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

function atomToConceptItem(
  a: AtomItem,
  t: TFn,
  timeZone: string,
  compact: boolean,
): ConceptItem {
  const time = relTime(a.occurred_at, t, timeZone);
  return {
    id: a.id,
    entityId: a.entity_id,
    title: a.assertion,
    meta: compact ? (
      <span className="text-[11px] leading-[1.5] text-[var(--mem-muted)]">
        {[
          a.kind && kindLabel(a.kind, t),
          confidenceLabel(a.confidence, t),
          importanceLabel(a.importance, t),
          time,
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    ) : (
      <Space size={6}>
        {a.kind ? (
          <Tag color={kindColor(a.kind)} style={{ marginRight: 0 }}>
            {kindLabel(a.kind, t)}
          </Tag>
        ) : null}
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {confidenceLabel(a.confidence, t)}
          {time ? ` · ${time}` : ""}
        </span>
        <ImportanceStars importance={a.importance} t={t} />
      </Space>
    ),
  };
}

/**
 * One profile group: icon, title, subtitle, and a list of rows.
 * Shows at most SECTION_VISIBLE rows, then routes overflow to the memory tree.
 */
function ProfileGroup({
  embedded,
  icon,
  title,
  subtitle,
  loading,
  items,
  emptyHint,
  total,
  onViewAll,
}: {
  embedded: boolean;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  loading: boolean;
  items: ConceptItem[];
  emptyHint: string;
  total: number;
  onViewAll?: (entityId?: string) => void;
}) {
  const { t } = useTranslation();
  const visible = items.slice(0, SECTION_VISIBLE);
  const hasMore = total > SECTION_VISIBLE;
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (!loading && !items.length && total > 0) return null;

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="pl-[34px]">
        <Skeleton paragraph={{ rows: 2 }} active title={false} />
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <div
        className={
          embedded
            ? "pt-0.5 ps-[25px] text-xs text-[var(--mem-muted)]"
            : "py-0.5 pl-[34px] text-xs text-muted-foreground"
        }
      >
        {emptyHint}
      </div>
    );
  } else {
    body = (
      <>
        <div className="m-0 list-none p-0">
          {visible.map((it) => (
            <Tooltip
              key={it.id}
              title={
                onViewAll
                  ? t(
                      "memory.overview.rowHintToLibrary",
                      "如有误，可在记忆树中弃用",
                    )
                  : undefined
              }
              placement="top"
              mouseEnterDelay={0.4}
            >
              {onViewAll ? (
                <button
                  type="button"
                  className={cn(
                    embedded
                      ? "flex w-full cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[6px] border-0 bg-transparent py-1.5 ps-[25px] pe-0 text-left transition-colors duration-150 hover:bg-accent @max-[621px]/memory:ps-1"
                      : "mx-[-8px] flex w-full cursor-pointer items-start justify-between gap-3 rounded-[6px] border-0 bg-transparent py-2 pr-2 pl-[42px] text-left transition-colors duration-150 hover:bg-accent [&+&]:border-t [&+&]:border-dashed [&+&]:border-border",
                  )}
                  onMouseEnter={() => setHoveredId(it.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onViewAll(it.entityId)}
                >
                  <span
                    className={
                      embedded
                        ? "min-w-0 flex-[1_1_240px] text-[13px] leading-[1.5] break-words text-foreground"
                        : "min-w-0 flex-1 text-[13px] leading-[1.5] break-words text-foreground"
                    }
                  >
                    {it.title}
                  </span>
                  <span
                    className={
                      embedded
                        ? "flex flex-[0_1_auto] items-center gap-1.5 pt-px"
                        : "flex shrink-0 items-center gap-1.5 pt-px"
                    }
                  >
                    {it.meta}
                    <span
                      className={cn(
                        embedded
                          ? "hidden"
                          : "pointer-events-none text-[11px] whitespace-nowrap text-primary opacity-0 transition-opacity duration-150",
                        !embedded && hoveredId === it.id && "opacity-100",
                      )}
                    >
                      {t("memory.overview.rowGoLibrary", "去记忆树 →")}
                    </span>
                  </span>
                </button>
              ) : (
                <div
                  className={
                    embedded
                      ? "flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[6px] border-0 bg-transparent py-1.5 ps-[25px] pe-0 text-left transition-colors duration-150 @max-[621px]/memory:ps-1"
                      : "flex w-full items-start justify-between gap-3 rounded-[6px] border-0 bg-transparent py-2 pr-0 pl-[34px] text-left transition-colors duration-150 [&+&]:border-t [&+&]:border-dashed [&+&]:border-border"
                  }
                >
                  <span
                    className={
                      embedded
                        ? "min-w-0 flex-[1_1_240px] text-[13px] leading-[1.5] break-words text-foreground"
                        : "min-w-0 flex-1 text-[13px] leading-[1.5] break-words text-foreground"
                    }
                  >
                    {it.title}
                  </span>
                  <span
                    className={
                      embedded
                        ? "flex flex-[0_1_auto] items-center gap-1.5 pt-px"
                        : "flex shrink-0 items-center gap-1.5 pt-px"
                    }
                  >
                    {it.meta}
                  </span>
                </div>
              )}
            </Tooltip>
          ))}
        </div>
        {hasMore && onViewAll ? (
          <button
            type="button"
            className="mt-2 mr-0 mb-0 ml-[34px] inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-xs text-primary transition-opacity duration-200 hover:opacity-75"
            onClick={() => onViewAll()}
          >
            {t("memory.overview.viewAll", "查看全部")}
            <ChevronRight className="text-[10px]" size={14} />
          </button>
        ) : null}
      </>
    );
  }

  return (
    <div
      className={
        embedded
          ? "border-t border-[var(--mem-line)] px-0 py-2.5"
          : "px-[18px] py-4 [&+&]:border-t [&+&]:border-border"
      }
    >
      <div
        className={
          embedded
            ? "mt-0 mb-1 flex flex-wrap items-center gap-[7px]"
            : "mb-2 flex items-center gap-2"
        }
      >
        <span
          className={
            embedded
              ? "flex h-[22px] w-[18px] shrink-0 items-center justify-center rounded-lg bg-transparent text-sm text-[var(--mem-accent)]"
              : "flex size-[26px] shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-sm text-primary"
          }
          aria-hidden
        >
          {icon}
        </span>
        <span className={GROUP_TITLE_CLASS}>{title}</span>
        <span
          className={
            embedded
              ? "text-xs text-[var(--mem-muted)]"
              : "text-xs text-muted-foreground"
          }
        >
          {subtitle}
        </span>
      </div>
      {body}
    </div>
  );
}

/** Key people/things rendered as a bottom chip row. */
function EntityGroup({
  embedded,
  loading,
  entities,
  t,
}: {
  embedded: boolean;
  loading: boolean;
  entities: EntityItem[];
  t: TFn;
}) {
  return (
    <div
      className={
        embedded
          ? "border-t border-[var(--mem-line)] px-0 py-2.5"
          : "px-[18px] py-4 [&+&]:border-t [&+&]:border-border"
      }
    >
      <div
        className={
          embedded
            ? "mt-0 mb-1 flex flex-wrap items-center gap-[7px]"
            : "mb-2 flex items-center gap-2"
        }
      >
        <span
          className={
            embedded
              ? "flex h-[22px] w-[18px] shrink-0 items-center justify-center rounded-lg bg-transparent text-sm text-[var(--mem-accent)]"
              : "flex size-[26px] shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-sm text-primary"
          }
          aria-hidden
        >
          <Tags size={16} />
        </span>
        <span className={GROUP_TITLE_CLASS}>
          {t("memory.terminal.entities", "关键人事物")}
        </span>
        <span
          className={
            embedded
              ? "text-xs text-[var(--mem-muted)]"
              : "text-xs text-muted-foreground"
          }
        >
          {t("memory.terminal.entitiesDesc", "记忆中出现最频繁的主题")}
        </span>
      </div>
      {loading ? (
        <div className="pl-[34px]">
          <Skeleton paragraph={{ rows: 1 }} active title={false} />
        </div>
      ) : entities.length === 0 ? (
        <div
          className={
            embedded
              ? "pt-0.5 ps-[25px] text-xs text-[var(--mem-muted)]"
              : "py-0.5 pl-[34px] text-xs text-muted-foreground"
          }
        >
          {t("memory.terminal.emptyEntities", "暂时还没有高频人事物")}
        </div>
      ) : (
        <div
          className={
            embedded
              ? "ml-[25px] flex flex-wrap gap-2 pl-0"
              : "flex flex-wrap gap-2 pl-[34px]"
          }
        >
          {entities.map((e) => (
            <span
              key={e.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-xs text-muted-foreground transition-colors duration-200 hover:border-primary"
              title={entityTypeLabel(e.entity_type, t)}
            >
              <span className="font-medium text-foreground">
                {e.canonical_name}
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {e.atom_count}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function kindColor(k: string): string {
  switch (k) {
    case "Fact":
      return "default";
    case "Decision":
      return "geekblue";
    case "Task":
      return "orange";
    case "Preference":
      return "default";
    case "ConflictCandidate":
      return "red";
    default:
      return "default";
  }
}

function kindLabel(k: string, t: TFn): string {
  switch (k) {
    case "Fact":
      return t("memory.kind.fact", "事实");
    case "Decision":
      return t("memory.kind.decision", "决定");
    case "Task":
      return t("memory.kind.task", "任务");
    case "Preference":
      return t("memory.kind.preference", "偏好");
    case "ConflictCandidate":
      return t("memory.kind.conflict", "可能矛盾");
    default:
      return k;
  }
}

function confidenceLabel(c: string, t: TFn): string {
  switch (c) {
    case "high":
      return t("memory.confidence.high", "高置信");
    case "medium":
      return t("memory.confidence.medium", "中置信");
    default:
      return t("memory.confidence.low", "低置信");
  }
}

/** Format occurred_at as today, yesterday, N days ago, or yyyy-MM-dd; returns null when absent. */
function relTime(
  s: string | null | undefined,
  t: TFn,
  timeZone: string,
): string | null {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const diff = calendarDaysAgo(d, timeZone);
  if (Number.isNaN(diff)) return null;
  if (diff <= 0) return t("memory.time.today", "今天");
  if (diff === 1) return t("memory.time.yesterday", "昨天");
  if (diff < 7)
    return t("memory.time.daysAgo", "{{n}} 天前").replace(
      "{{n}}",
      String(diff),
    );
  return formatServerYmd(d, timeZone);
}

function entityTypeLabel(raw: string, t: TFn): string {
  switch ((raw || "").toLowerCase()) {
    case "person":
      return t("memory.entityType.person", "人物");
    case "place":
      return t("memory.entityType.place", "地点");
    case "project":
      return t("memory.entityType.project", "项目");
    case "tool":
      return t("memory.entityType.tool", "工具");
    case "concept":
      return t("memory.entityType.concept", "概念");
    case "organization":
      return t("memory.entityType.organization", "组织");
    case "event":
      return t("memory.entityType.event", "事件");
    default:
      return raw || t("memory.entityType.other", "其它");
  }
}

function importanceLabel(importance: string, t: TFn) {
  return importance === "high"
    ? t("memory.importance.high", "非常重要")
    : importance === "medium"
    ? t("memory.importance.medium", "重要")
    : t("memory.importance.low", "一般");
}

function ImportanceStars({ importance, t }: { importance: string; t: TFn }) {
  const n = importance === "high" ? 3 : importance === "medium" ? 2 : 1;
  const label = importanceLabel(importance, t);
  return (
    <span
      title={`${t("memory.importance.title", "重要程度")}：${label}`}
      style={{
        color: "var(--warning)",
        fontSize: 13,
        letterSpacing: 1,
      }}
    >
      {"★".repeat(n)}
      <span style={{ color: "var(--border)" }}>
        {"★".repeat(3 - n)}
      </span>
    </span>
  );
}
