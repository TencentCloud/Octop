import SectionIcon from "./shared/SectionIcon";
import { useCallback, useContext, useEffect, useState } from "react";
import { Button, Card, Popover, Skeleton, Tooltip, cn as cx } from "@octop/ui";
import { Loader2, RefreshCw, Settings2, Workflow, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import {
  ManagedMemoryContext,
  managedMemoryDescription,
} from "./shared/managedMemory";
import MigrateMemory from "./MigrateMemory";
import LastExtractionStatus from "./LastExtractionStatus";
import {
  memoryDashboardApi,
  type ExtractConfig,
  type AtomItem,
  type StatsCounts,
  type StatsGrowthResponse,
} from "@/api/modules/memoryDashboard";
import RecentMemories from "./RecentMemories";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import { memoryOverviewStyles as styles } from "./memoryOverviewStyles";

import { AtomDetailDrawer } from "./MemoryTree";
import ProfileSummary, {
  readUserPreferences,
  type Judgment,
  type ProfilePage,
} from "./ProfileSummary";
import ProfileOverview from "./ProfileOverview";
import WeeklyActivity from "./WeeklyActivity";

interface Props {
  revision?: number;
  onProfilePage?: (view: ProfilePage) => void;
  readOnly?: boolean;
  profileExpanded?: boolean;
  onProfileToggle?: (expanded: boolean) => void;
  onReviewProfile?: () => void;
  onJudgment?: (status: Judgment) => void;
  onViewAll?: () => void;
  onBrowseEntities?: (id?: string) => void;
  agentId: string;
  onViewConversations?: () => void;
  onReviewCandidates?: () => void;
  onOpenSettings?: () => void;
}

interface PageState {
  counts: StatsCounts | null;
  recent: AtomItem[] | null;
  growth: StatsGrowthResponse | null;
  config: ExtractConfig | null;
  firstLoading: boolean;
  refreshing: boolean;
}

const INITIAL_STATE: PageState = {
  counts: null,
  recent: null,
  growth: null,
  config: null,
  firstLoading: true,
  refreshing: false,
};

export default function Overview({
  agentId,
  onViewConversations,
  onReviewCandidates,
  onOpenSettings,
  onBrowseEntities,
  onViewAll,
  onProfilePage,
  profileExpanded,
  onProfileToggle,
  onReviewProfile,
  readOnly = false,
  revision = 0,
  onJudgment,
}: Props) {
  const { t } = useTranslation();
  const managed = useContext(ManagedMemoryContext);
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = profileExpanded ?? localExpanded;
  const [profileRevision, setProfileRevision] = useState(0);
  const gate = useMemoryRequestGate(agentId);
  const summaryGate = useMemoryRequestGate(agentId);
  const [selected, setSelected] = useState<AtomItem | null>(null);
  const [summary, setSummary] = useState<{
    prefs: AtomItem[] | null;
    task?: AtomItem | null;
    needsReview: number;
    conflicts: number;
    loading: boolean;
  }>({ prefs: null, needsReview: 0, conflicts: 0, loading: true });
  const loadSummary = useCallback(async () => {
    const current = summaryGate.begin();
    if (!current || !agentId) return;
    const [prefs, focus, reviews, conflicts] = await Promise.allSettled([
      readUserPreferences(agentId),
      memoryDashboardApi.terminalCurrentFocus(agentId, 5),
      memoryDashboardApi.listCandidates(agentId, {
        status: "needs_review",
        limit: 1,
      }),
      memoryDashboardApi.listCandidates(agentId, {
        status: "conflict",
        limit: 1,
      }),
    ]);
    if (current())
      setSummary({
        prefs: prefs.status === "fulfilled" ? prefs.value : null,
        task:
          focus.status === "fulfilled"
            ? focus.value?.items.find(
                (item) =>
                  item.kind === "Task" &&
                  !item.deprecated_at &&
                  item.confidence !== "low" &&
                  item.assertion.trim(),
              )
            : null,
        needsReview:
          reviews.status === "fulfilled" ? (reviews.value?.total ?? 0) : 0,
        conflicts:
          conflicts.status === "fulfilled" ? (conflicts.value?.total ?? 0) : 0,
        loading: false,
      });
  }, [agentId, summaryGate]);

  const [state, setState] = useState<PageState>(INITIAL_STATE);
  // Older running API processes do not return this newly-added field.  Match
  // the backend default and only show the disabled state for an explicit false.
  const memoryEnabled = state.config?.memory_enabled !== false;

  const statusLabel = managed
    ? memoryEnabled
      ? t("memory.managed.toolsOnly", "仅记忆工具")
      : t("memory.managed.toolsOff", "记忆工具已关闭")
    : memoryEnabled
      ? t("memory.overview.memoryOn", "记忆运行中")
      : t("memory.overview.memoryOff", "记忆已关闭");

  const loadAll = useCallback(async () => {
    const isCurrent = gate.begin();
    if (!agentId || !isCurrent) return;
    setState((current) => ({ ...current, refreshing: true }));
    const results = await Promise.allSettled([
      memoryDashboardApi.statsCounts(agentId),
      memoryDashboardApi.listAtoms(agentId, {
        limit: 6,
        order_by: "created_at",
        order: "desc",
        include_deprecated: false,
      }),
      memoryDashboardApi.statsGrowth(agentId, 7),
      memoryDashboardApi.getExtractConfig(agentId),
    ]);
    if (!isCurrent()) return;
    const [counts, recent, growth, config] = results;
    setState({
      counts: counts.status === "fulfilled" ? counts.value : null,
      recent: recent.status === "fulfilled" ? recent.value.items : null,
      growth: growth.status === "fulfilled" ? growth.value : null,
      config: config.status === "fulfilled" ? config.value : null,
      firstLoading: false,
      refreshing: false,
    });
  }, [agentId, gate]);

  useEffect(() => {
    void loadAll();
    void loadSummary();
  }, [loadAll, loadSummary, revision]);

  function refresh() {
    setProfileRevision((value) => value + 1);
    void loadAll();
    void loadSummary();
  }
  const summaryIds = new Set((summary.prefs ?? []).map((atom) => atom.id));
  if (summary.task) summaryIds.add(summary.task.id);
  // Three additional records cover the two profile preferences and one task already shown.
  const recent =
    state.recent?.filter((atom) => !summaryIds.has(atom.id)).slice(0, 3) ??
    null;
  for (const atom of recent ?? []) summaryIds.add(atom.id);

  return (
    <div className={styles.overview}>
      <ProfileSummary
        items={summary.prefs}
        task={summary.task}
        loading={summary.loading}
        counts={state.counts}
        onOpen={setSelected}
        onNavigate={onProfilePage}
        onRetry={loadSummary}
        expanded={expanded}
        onToggle={onProfileToggle ?? setLocalExpanded}
        recent={
          <RecentMemories
            items={recent}
            covered={Boolean(state.recent?.length)}
            onOpen={setSelected}
            loading={state.firstLoading || summary.loading}
            onViewAll={onViewAll}
            onRetry={loadAll}
          />
        }
      >
        {expanded && (
          <ProfileOverview
            key={profileRevision + revision}
            agentId={agentId}
            summaryIds={summaryIds}
            overviewCounts={state.counts}
            onReview={onReviewProfile}
            onViewAll={onBrowseEntities}
          />
        )}
      </ProfileSummary>

      <Card className={styles.pipelineCard}>
        <header className={styles.overviewHero}>
          <div className={styles.overviewTitleRow}>
            <span className={styles.srOnly}>
              {t("memory.overview.dashboardTitle", "记忆概览")}
            </span>
            <h2>
              <SectionIcon icon={Workflow} />{" "}
              {t("memory.pipeline.title", "记忆处理进度")}
            </h2>
            {Boolean(
              !managed && state.counts?.raw_events && state.counts.atoms,
            ) && (
              <Popover
                trigger="click"
                placement="bottom"
                content={
                  <div className={styles.pipelineInfoText}>
                    {t(
                      "memory.pipeline.hintNormal",
                      "对话记忆会自动提炼为候选内容，确认后成为可召回的长期记忆。",
                    )}
                  </div>
                }
              >
                <button
                  type="button"
                  className={styles.pipelineInfo}
                  aria-label={t("memory.summary.pipelineHelp", "处理流程说明")}
                >
                  <Info size={14} aria-hidden />
                </button>
              </Popover>
            )}
            {!state.firstLoading && state.config ? (
              <span
                className={
                  memoryEnabled ? styles.memoryStatusOn : styles.memoryStatusOff
                }
              >
                <i />
                {statusLabel}
              </span>
            ) : null}
          </div>
          <div className={styles.overviewActions}>
            {onOpenSettings ? (
              <Button icon={<Settings2 size={14} />} onClick={onOpenSettings}>
                {t("memory.tabs.settings", "设置")}
              </Button>
            ) : null}
            <Tooltip title={t("common.refresh", "刷新")}>
              <Button
                aria-label={t("common.refresh", "刷新")}
                icon={
                  state.refreshing ? (
                    <Loader2 className={styles.spinning} size={14} />
                  ) : (
                    <RefreshCw size={14} />
                  )
                }
                onClick={refresh}
                disabled={state.refreshing}
              />
            </Tooltip>
            <MigrateMemory agentId={agentId} />
          </div>
        </header>
        <PipelineCard
          loading={state.firstLoading}
          counts={state.counts}
          onViewConversations={onViewConversations}
          onReviewCandidates={onReviewCandidates}
          t={t}
        />
        {onJudgment && (summary.needsReview > 0 || summary.conflicts > 0) && (
          <div className={styles.judgment}>
            <strong>{t("memory.summary.judge", "需要你判断")}</strong>
            {summary.needsReview > 0 && (
              <button
                type="button"
                className={styles.moreLink}
                onClick={() => onJudgment("needs_review")}
              >
                {t("memory.summary.review", "{{n}} 条待复核", {
                  n: summary.needsReview,
                })}{" "}
                ›
              </button>
            )}
            {summary.conflicts > 0 && (
              <button
                type="button"
                data-status="conflict"
                className={styles.moreLink}
                onClick={() => onJudgment("conflict")}
              >
                {t("memory.summary.conflict", "{{n}} 条可能冲突", {
                  n: summary.conflicts,
                })}{" "}
                ›
              </button>
            )}
          </div>
        )}
      </Card>
      <WeeklyActivity
        series={state.growth?.series ?? []}
        loading={state.firstLoading}
      />
      {selected && (
        <AtomDetailDrawer
          open
          readOnly={readOnly}
          agentId={agentId}
          atom={selected}
          isActive={gate.isActive}
          onClose={() => setSelected(null)}
          onDeprecated={() => {
            setSelected(null);
            refresh();
          }}
          onReplaced={(next) => {
            setSelected(next);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function PipelineCard({
  loading,
  counts,
  onViewConversations,
  onReviewCandidates,
  t,
}: {
  loading: boolean;
  counts: StatsCounts | null;
  onViewConversations?: () => void;
  onReviewCandidates?: () => void;
  t: TFunction;
}) {
  const managed = useContext(ManagedMemoryContext);
  if (loading && !counts) {
    return <Skeleton active paragraph={{ rows: 2 }} title={false} />;
  }
  if (!counts)
    return (
      <p className={styles.pipelineHint}>
        {t("memory.overview.pipelineUnavailable", "暂时无法读取记忆流水线。")}
      </p>
    );

  const raw = counts.raw_events ?? 0;
  const pending = counts.candidates_pending ?? 0;
  const atoms = counts.atoms ?? 0;
  const hint =
    raw === 0
      ? t(
          "memory.pipeline.hintNoRaw",
          "开始对话后，系统会自动捕获素材并提炼记忆。",
        )
      : t(
          "memory.pipeline.hintDistilling",
          "已捕获 {{n}} 条对话记忆，首批长期记忆通常会在几轮对话后出现。",
          { n: raw },
        );

  return (
    <>
      <div className={styles.pipelineRow}>
        <PipelineStage
          label={t("memory.pipeline.stageRaw", "对话记忆")}
          value={raw}
          onClick={onViewConversations}
        />
        <span className={styles.pipelineConnector} />
        <PipelineStage
          label={t("memory.pipeline.stagePending", "待处理")}
          value={pending}
          onClick={onReviewCandidates}
          warn={pending > 0}
        />
        <span className={styles.pipelineConnector} />
        <PipelineStage
          label={t("memory.pipeline.stageAtoms", "长期记忆")}
          value={atoms}
          note={
            counts.atoms_delta_7d != null
              ? t("memory.summary.weekDelta", "7 天 +{{n}}", {
                  n: counts.atoms_delta_7d,
                })
              : undefined
          }
        />
      </div>
      {(managed || raw === 0 || atoms === 0) && (
        <p className={styles.pipelineHint}>
          {managed ? managedMemoryDescription(t) : hint}
        </p>
      )}
      {(counts.last_extract_run || counts.last_codex_review) && (
        <div className={styles.reminders}>
          <LastExtractionStatus
            run={counts.last_extract_run}
            codex={counts.last_codex_review}
            flat
          />
        </div>
      )}
    </>
  );
}

function PipelineStage({
  label,
  value,
  onClick,
  warn,
  note,
}: {
  label: string;
  value: number;
  onClick?: () => void;
  warn?: boolean;
  note?: string;
}) {
  return (
    <button
      type="button"
      className={cx(
        styles.pipelineStage,
        onClick && styles.pipelineStageClickable,
        warn && styles.pipelineStageWarn,
      )}
      onClick={onClick}
      disabled={!onClick}
    >
      <strong>{value}</strong>
      <span>{label}</span>
      {note && <small className={styles.stageNote}>{note}</small>}
    </button>
  );
}
