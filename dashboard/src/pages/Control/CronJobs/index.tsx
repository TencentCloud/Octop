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
} from "antd";
import { LayoutGrid, List, RefreshCw } from "lucide-react";
import type { CronJobSpecOutput } from "../../../api/types";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import cx from "classnames";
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
import { useCardTableView } from "../../../hooks/useCardTableView";
import { showConfirmModal } from "../../../utils/confirmModal";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import { ResizableTable } from "../../../components/ResizableTable";
import PageShell from "../../../layouts/PageShell";
import { isSharedAutomationExpert } from "../../../utils/sharedExpert";
import { useAgent } from "../../../context/AgentContext";
import { taskExampleColumns } from "./taskExamples";
import { useTaskExamples } from "./useTaskExamples";
import styles from "./index.module.less";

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
    <div className={styles.emptyState}>
      <div className={styles.emptyStateIcon}>
        <OctopEmptyMascot />
      </div>
      <h2 className={styles.emptyStateTitle}>{t("cronJobs.noJobs")}</h2>
      <p className={styles.emptyStateDesc}>{t("cronJobs.noJobsDesc")}</p>
      {suggestions.length > 0 ? (
        <div
          className={cx(
            styles.emptyStateSuggestions,
            taskExampleColumns(suggestions.length) === 2 &&
              styles.emptyStateSuggestionsCols2,
          )}
        >
          {suggestions.map((text, i) => (
            <button
              key={i}
              type="button"
              className={styles.emptyStateSuggestionItem}
              title={text}
              onClick={() => onSuggestionClick(text)}
            >
              <span className={styles.emptyStateSuggestionText}>{text}</span>
              <span className={styles.emptyStateSuggestionArrow}>→</span>
            </button>
          ))}
        </div>
      ) : null}
      <Button
        type="primary"
        onClick={onCreate}
        className={styles.emptyStateCreateBtn}
      >
        + {t("cronJobs.createJob")}
      </Button>
    </div>
  );
}

function CronJobsPage() {
  const { t } = useTranslation();
  const { isMobile, viewMode, setViewMode, showCardView } =
    useCardTableView("card");
  const navigate = useNavigate();
  const { activeAgentId, activeAgent } = useAgent();
  const sharedScope = isSharedAutomationExpert(activeAgent);
  const canManageJobs = activeAgent?.is_owner === true || sharedScope;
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

  if (!activeAgentId || !canManageJobs) {
    return (
      <PageShell
        title={t("pageShell.tasks.title")}
        subtitle={t("pageShell.tasks.subtitle")}
        agentScoped
        showTeams
        showSharedExperts
      >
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
      showSharedExperts
    >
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
        <div className={styles.gridToolbar}>
          <div className={styles.gridToolbarLeft}>
            <span className={styles.gridCount}>
              {t("cronJobs.totalItems", { count: filteredJobs.length })}
              {contentBusy ? (
                <span className={styles.refreshHint}>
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
          <div className={styles.gridToolbarRight}>
            <Segmented
              size="small"
              value={viewMode}
              onChange={(v) => setViewMode(v as "table" | "card")}
              options={[
                {
                  value: "table",
                  label: (
                    <span className={styles.viewModeLabel}>
                      <List size={14} />
                      {t("cronJobs.viewTable")}
                    </span>
                  ),
                },
                {
                  value: "card",
                  label: (
                    <span className={styles.viewModeLabel}>
                      <LayoutGrid size={14} />
                      {t("cronJobs.viewCard")}
                    </span>
                  ),
                },
              ]}
            />
            <Tooltip title={t("common.refresh")}>
              <Button
                icon={<RefreshCw size={15} />}
                loading={refreshing || listRefreshing || listStale}
                onClick={() => void handleRefresh()}
              />
            </Tooltip>
            <Button type="primary" onClick={handleCreate} disabled={listStale}>
              + {t("cronJobs.createJob")}
            </Button>
          </div>
        </div>
      ) : null}

      {showBodySpinner ? (
        <div className={styles.firstLoad}>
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
          className={cx(styles.listShell, contentBusy && styles.listShellBusy)}
        >
          {contentBusy ? (
            <div className={styles.listBusyBar} aria-hidden>
              <Spin size="small" />
            </div>
          ) : null}
          {filteredJobs.length === 0 ? (
            <div className={styles.filterEmpty}>
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("cronJobs.filterEmpty")}
              />
            </div>
          ) : showCardView ? (
            <div className={styles.cardGrid}>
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
            </div>
          ) : (
            <ResizableTable
              className={styles.cronTable}
              columns={columns}
              dataSource={filteredJobs}
              rowKey="id"
              size="middle"
              tableLayout="fixed"
              scroll={{ x: 1562 }}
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
        sharedScope={sharedScope}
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
