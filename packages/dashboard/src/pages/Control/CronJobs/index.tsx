import { useState, useEffect, useMemo } from "react";
import {
  Button,
  Card,
  Empty,
  Form,
  Segmented,
  Spin,
  Tooltip,
  Alert,
  cn,
} from "@octop/ui";
import { LayoutGrid, List, Plus, RefreshCw } from "lucide-react";
import type { CronJobSpecOutput } from "@/api/types";
import { useTranslation } from "react-i18next";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { userCan } from "@/utils/permissions";
import { useNavigate } from "react-router-dom";
import { setPendingPrefillText } from "../../Chat/hooks/chatStore";
import {
  createColumns,
  CronJobCard,
  ExecuteNowModal,
  JobDrawer,
  JobDetailDrawer,
  RunHistoryDrawer,
  useCronJobs,
} from "./components";
import type { CronJobFormValues } from "./useCronJobs";
import { useCardTableView } from "@/hooks/useCardTableView";
import { showConfirmModal } from "@/utils/confirmModal";
import { OctopEmptyMascot } from "@/components/EmptyState";
import { OctopCardGrid } from "@/components/OctopCard";
import { ResizableTable } from "@/components/ResizableTable";
import PageShell from "@/layouts/PageShell";
import { useAgent } from "@/context/AgentContext";
import { taskExampleColumns } from "./taskExamples";
import { useTaskExamples } from "./useTaskExamples";

const VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1";
const CRON_TABLE_CLASS =
  "w-full min-w-0 max-w-full [&_.octop-table]:bg-transparent [&_.octop-table-cell-fix-left]:z-2 [&_.octop-table-cell-fix-left]:bg-(--background)! [&_.octop-table-cell-fix-left.octop-table-cell-row-hover]:[background:linear-gradient(var(--accent),var(--accent)),var(--background)]! [&_.octop-table-cell-fix-right]:z-2 [&_.octop-table-cell-fix-right]:bg-(--background)! [&_.octop-table-cell-fix-right.octop-table-cell-row-hover]:[background:linear-gradient(var(--accent),var(--accent)),var(--background)]! [&_.octop-table-container]:overflow-hidden [&_.octop-table-container]:rounded-lg [&_.octop-table-container]:border [&_.octop-table-container]:border-border [&_.octop-table-row:hover>.octop-table-cell-fix-left]:[background:linear-gradient(var(--accent),var(--accent)),var(--background)]! [&_.octop-table-row:hover>.octop-table-cell-fix-right]:[background:linear-gradient(var(--accent),var(--accent)),var(--background)]! [&_.octop-table-tbody>tr>td]:overflow-hidden [&_.octop-table-tbody>tr>td]:px-3 [&_.octop-table-tbody>tr>td]:py-2.5 [&_.octop-table-tbody>tr>td]:align-middle [&_.octop-table-thead_.octop-table-cell-fix-left]:bg-(--muted)! [&_.octop-table-thead_.octop-table-cell-fix-right]:bg-(--muted)! [&_.octop-table-thead>tr>th]:bg-muted [&_.octop-table-thead>tr>th]:px-3 [&_.octop-table-thead>tr>th]:py-2.5 [&_.octop-table-thead>tr>th]:text-xs [&_.octop-table-thead>tr>th]:font-semibold [&_.octop-table-thead>tr>th]:whitespace-nowrap [&_.octop-table-thead>tr>th]:text-muted-foreground [&_.octop-table-wrapper]:max-w-full";

type CronJob = CronJobSpecOutput;
type TaskTypeFilter = "all" | "agent" | "text" | "script";

interface CronJobsEmptyStateProps {
  onCreate: () => void;
  onSuggestionClick: (text: string) => void;
  suggestions: string[];
}

function CronJobsEmptyState({
  onCreate,
  onSuggestionClick,
  suggestions,
}: CronJobsEmptyStateProps) {
  const { t } = useTranslation();

  return (
    <div className="px-6 pt-7 pb-10 text-center max-md:px-4 max-md:pt-3 max-md:pb-6 flex flex-col items-center">
      <div className="mb-3 leading-none">
        <OctopEmptyMascot />
      </div>
      <h2 className="mx-0 mt-0 mb-1.5 text-[18px] font-semibold text-foreground">
        {t("cronJobs.noJobs")}
      </h2>
      <p className="mx-0 mt-0 mb-6 text-[13px] text-muted-foreground">
        {t("cronJobs.noJobsDesc")}
      </p>
      {suggestions.length > 0 ? (
        <div
          className={cn(
            "mb-6 flex w-full max-w-140 flex-col gap-2.5",
            taskExampleColumns(suggestions.length) === 2 &&
              "grid max-w-190 grid-cols-2 max-sm:flex max-sm:max-w-140 max-sm:flex-col",
          )}
        >
          {suggestions.map((text, i) => (
            <button
              key={i}
              type="button"
              className="group flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-background px-4.5 py-3.5 text-left transition-[border-color,background,box-shadow] duration-180 ease-in-out hover:border-primary hover:bg-accent hover:shadow-[0_2px_8px_rgba(0,0,0,0.06)] active:bg-accent"
              title={text}
              onClick={() => onSuggestionClick(text)}
            >
              <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-normal text-muted-foreground">
                {text}
              </span>
              <span className="shrink-0 text-sm text-muted-foreground transition-[color,transform] duration-180 ease-in-out group-hover:translate-x-0.5 group-hover:text-primary">
                →
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <Button
        type="primary"
        icon={<Plus size={15} />}
        onClick={onCreate}
        className="h-9 min-w-30"
      >
        {t("cronJobs.createJob")}
      </Button>
    </div>
  );
}

function CronJobsPage() {
  const { t } = useTranslation();
  const { isMobile, viewMode, setViewMode, showCardView } =
    useCardTableView("card");
  const navigate = useNavigate();
  const user = useCurrentUser();
  const { activeAgentId, activeAgent } = useAgent((state) => ({
    activeAgentId: state.activeAgentId,
    activeAgent: state.activeAgent,
  }));
  const canManageJobs = activeAgent?.is_owner === true;
  const taskExamples = useTaskExamples(activeAgentId);
  const {
    jobs,
    loading,
    listRefreshing,
    listStale,
    cronTimezone,
    createJob,
    updateJob,
    deleteJob,
    toggleEnabled,
    executeNow,
    jobToFormValues,
    refetchJobs,
  } = useCronJobs();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<CronJobFormValues | null>(null);
  const [form] = Form.useForm<CronJobFormValues>();
  const [refreshing, setRefreshing] = useState(false);

  // Detail drawer state
  const [detailDrawerOpen, setDetailDrawerOpen] = useState(false);
  const [detailJob, setDetailJob] = useState<CronJob | null>(null);
  const [runsJob, setRunsJob] = useState<CronJob | null>(null);

  // Execute-now confirmation
  const [executingJob, setExecutingJob] = useState<CronJob | null>(null);
  const [executing, setExecuting] = useState(false);
  const [taskTypeFilter, setTaskTypeFilter] = useState<TaskTypeFilter>("all");

  // Close transient UI when switching experts — avoid dangling drawers
  // tied to the previous agent's jobs.
  useEffect(() => {
    setDrawerOpen(false);
    setEditingJob(null);
    setDetailDrawerOpen(false);
    setDetailJob(null);
    setRunsJob(null);
    setExecutingJob(null);
    setTaskTypeFilter("all");
  }, [activeAgentId]);

  const filteredJobs = useMemo(() => {
    if (taskTypeFilter === "all") return jobs;
    return jobs.filter((job) => {
      const normalized =
        job.task_type === "text" || job.task_type === "script"
          ? job.task_type
          : "agent";
      return normalized === taskTypeFilter;
    });
  }, [jobs, taskTypeFilter]);

  const handleDetail = (job: CronJob) => {
    setDetailJob(job);
    setDetailDrawerOpen(true);
  };

  const handleDetailClose = () => {
    setDetailDrawerOpen(false);
    setDetailJob(null);
  };

  // Keep detail drawer in sync after list refresh (e.g. run-now).
  useEffect(() => {
    if (!detailDrawerOpen || !detailJob) return;
    const fresh = jobs.find((j) => j.id === detailJob.id);
    if (fresh) setDetailJob(fresh);
  }, [jobs, detailDrawerOpen, detailJob]);

  const handleCreate = () => {
    setEditingJob(null);
    form.resetFields();
    setDrawerOpen(true);
  };

  const handleSuggestionClick = (text: string) => {
    setPendingPrefillText(text);
    navigate("/chat", { state: { prefillInput: text } });
  };

  const handleEdit = (job: CronJob) => {
    setEditingJob(jobToFormValues(job, cronTimezone));
    setDrawerOpen(true);
  };

  const handleDelete = (jobId: string) => {
    showConfirmModal(
      {
        title: t("cronJobs.confirmDelete"),
        content: t("cronJobs.deleteConfirm"),
        okText: t("common.delete"),
        okType: "primary",
        cancelText: t("common.cancel"),
        onOk: async () => {
          await deleteJob(jobId);
        },
      },
      { isMobile },
    );
  };

  const handleToggleEnabled = async (job: CronJob) => {
    await toggleEnabled(job);
  };

  const handleExecuteNow = async (job: CronJob) => {
    setExecutingJob(job);
  };

  const handleExecuteNowConfirm = async () => {
    if (!executingJob) return;
    setExecuting(true);
    try {
      await executeNow(executingJob.id);
      setExecutingJob(null);
    } finally {
      setExecuting(false);
    }
  };

  const handleExecuteNowCancel = () => {
    if (executing) return;
    setExecutingJob(null);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refetchJobs(true);
    } finally {
      setRefreshing(false);
    }
  };

  const handleDrawerClose = () => {
    setDrawerOpen(false);
    setEditingJob(null);
  };

  const handleSubmit = async (values: CronJobFormValues) => {
    let success = false;
    if (editingJob?.id) {
      success = await updateJob(editingJob.id, values);
    } else {
      success = await createJob(values);
    }
    if (success) {
      setDrawerOpen(false);
      setEditingJob(null);
    }
  };

  const columns = createColumns({
    onDetail: handleDetail,
    onToggleEnabled: handleToggleEnabled,
    onExecuteNow: handleExecuteNow,
    onOpenRuns: setRunsJob,
    onEdit: handleEdit,
    onDelete: handleDelete,
    t,
    timeZone: cronTimezone,
    stickyColumns: !isMobile,
  });

  const collaboration = userCan(user, "experts") ? (
    <div className="mb-3">
      <Button onClick={() => navigate("/experts?tab=a2a&view=tasks")}>
        {t("a2a.taskTab")}
      </Button>
    </div>
  ) : null;
  // Shared experts are not a task scope. Non-owners should see the same
  // "pick an agent" empty as if nothing were selected — no shared-expert copy.
  if (!activeAgentId || !canManageJobs) {
    return (
      <PageShell
        title={t("pageShell.tasks.title")}
        subtitle={t("pageShell.tasks.subtitle")}
        agentScoped
        showTeams
      >
        {collaboration}
        <Card>
          <Empty description={t("cronJobs.noAgentSelected")} />
        </Card>
      </PageShell>
    );
  }

  // Keep list shell stable across expert switches, but do NOT show the
  // table/card toolbar when there's nothing to manage (empty already has CTAs).
  const contentBusy = listRefreshing || refreshing || listStale;
  const showList = jobs.length > 0;
  const showEmpty = !loading && !listStale && jobs.length === 0;
  const showBodySpinner = loading || (contentBusy && !showList && !showEmpty);
  const showToolbar = showList;

  return (
    <PageShell
      title={t("pageShell.tasks.title")}
      subtitle={t("pageShell.tasks.subtitle")}
      agentScoped
      showTeams
    >
      {collaboration}
      {activeAgent?.bridge ? (
        <Alert
          type="info"
          showIcon
          message={t("chat.remoteExpert.editBanner")}
          description={t("chat.remoteExpert.editTasks")}
          style={{ marginBottom: 12 }}
        />
      ) : null}
      {showToolbar ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-0 pt-0 pb-0">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] text-muted-foreground">
              {t("cronJobs.totalItems", { count: filteredJobs.length })}
              {contentBusy ? (
                <span className="text-xs text-muted-foreground">
                  {" · "}
                  {listStale
                    ? t("cronJobs.loadingJobs")
                    : t("cronJobs.syncing")}
                </span>
              ) : null}
            </span>
            <Segmented
              size="small"
              value={taskTypeFilter}
              onChange={(v) => setTaskTypeFilter(v as TaskTypeFilter)}
              options={[
                { value: "all", label: t("cronJobs.filterAll") },
                { value: "agent", label: t("cronJobs.filterAgent") },
                { value: "text", label: t("cronJobs.filterText") },
                { value: "script", label: t("cronJobs.filterScript") },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:justify-between">
            <Segmented
              size="small"
              value={viewMode}
              onChange={(v) => setViewMode(v as "table" | "card")}
              options={[
                {
                  value: "table",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <List size={14} />
                      {t("cronJobs.viewTable")}
                    </span>
                  ),
                },
                {
                  value: "card",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <LayoutGrid size={14} />
                      {t("cronJobs.viewCard")}
                    </span>
                  ),
                },
              ]}
            />
            <div className="flex items-center gap-2">
              <Tooltip title={t("common.refresh")}>
                <Button
                  icon={<RefreshCw size={15} />}
                  loading={refreshing || listRefreshing || listStale}
                  onClick={() => void handleRefresh()}
                />
              </Tooltip>
              <Button
                type="primary"
                icon={<Plus size={15} />}
                onClick={handleCreate}
                disabled={listStale}
              >
                {t("cronJobs.createJob")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {showBodySpinner ? (
        <div className="flex min-h-50 items-center justify-center px-0 py-8">
          <Spin />
        </div>
      ) : showEmpty ? (
        <CronJobsEmptyState
          onCreate={handleCreate}
          onSuggestionClick={handleSuggestionClick}
          suggestions={taskExamples}
        />
      ) : (
        <div
          className={cn(
            "relative w-full max-w-full min-w-0 transition-opacity duration-150 ease-in-out",
            contentBusy && "pointer-events-none opacity-72",
          )}
        >
          {contentBusy ? (
            <div
              className="absolute top-2 right-2 z-2 flex h-7 w-7 items-center justify-center rounded-full bg-card shadow-[0_1px_6px_rgba(0,0,0,0.08)]"
              aria-hidden
            >
              <Spin size="small" />
            </div>
          ) : null}
          {filteredJobs.length === 0 ? (
            <div className="py-12">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("cronJobs.filterEmpty")}
              />
            </div>
          ) : showCardView ? (
            <OctopCardGrid>
              {filteredJobs.map((job) => (
                <CronJobCard
                  key={job.id}
                  job={job}
                  timeZone={cronTimezone}
                  onToggleEnabled={handleToggleEnabled}
                  onExecuteNow={handleExecuteNow}
                  onOpenRuns={setRunsJob}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                />
              ))}
            </OctopCardGrid>
          ) : (
            <ResizableTable
              className={CRON_TABLE_CLASS}
              columns={columns}
              dataSource={filteredJobs}
              rowKey="id"
              size="middle"
              tableLayout="fixed"
              scroll={{ x: 1144 }}
              storageKey="cron-jobs-table-widths"
              minWidth={72}
              pagination={{
                pageSize: 10,
                showSizeChanger: false,
                showTotal: (total) =>
                  t("cronJobs.totalItems", { count: total }),
              }}
            />
          )}
        </div>
      )}

      <JobDrawer
        open={drawerOpen}
        editingJob={editingJob}
        activeAgentId={activeAgentId}
        scriptSupported={
          activeAgent?.script_cron_supported ??
          (activeAgent?.kind !== "managed" && activeAgent?.kind !== "team")
        }
        cronTimezone={cronTimezone}
        form={form}
        onClose={handleDrawerClose}
        onSubmit={handleSubmit}
      />

      <JobDetailDrawer
        open={detailDrawerOpen}
        job={detailJob}
        timeZone={cronTimezone}
        onClose={handleDetailClose}
        onOpenRuns={setRunsJob}
      />

      <RunHistoryDrawer
        open={runsJob !== null}
        job={runsJob}
        agentId={activeAgentId}
        timeZone={cronTimezone}
        onClose={() => setRunsJob(null)}
      />

      <ExecuteNowModal
        open={executingJob !== null}
        job={executingJob}
        loading={executing}
        onCancel={handleExecuteNowCancel}
        onConfirm={handleExecuteNowConfirm}
      />
    </PageShell>
  );
}

export default CronJobsPage;
