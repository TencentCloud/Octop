import { useEffect, useState } from "react";
import { Drawer, Empty, Pagination, Spin } from "antd";
import { ArrowUpRight, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { CronJobSpecOutput } from "../../../../api/types";
import { octopCronApi, type CronRunRow } from "../../../../api/modules/cronjob";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
  type OctopCardStateTone,
} from "../../../../components/OctopCard";
import { formatCronTimestamp } from "../cronDisplay";
import styles from "./RunHistoryDrawer.module.less";

type CronJob = CronJobSpecOutput;

interface RunHistoryDrawerProps {
  open: boolean;
  job: CronJob | null;
  agentId: string | null;
  timeZone: string;
  onClose: () => void;
}

const PAGE_SIZE = 10;

const STATUS_KEYS: Record<string, string> = {
  queued: "cronJobs.runs.statusQueued",
  running: "cronJobs.runs.statusRunning",
  waiting_approval: "cronJobs.runs.statusWaiting",
  succeeded: "cronJobs.runs.statusSucceeded",
  failed: "cronJobs.runs.statusFailed",
  cancelled: "cronJobs.runs.statusCancelled",
  timed_out: "cronJobs.runs.statusTimedOut",
};

function statusTone(status: string): OctopCardStateTone {
  switch (status) {
    case "succeeded":
      return "success";
    case "failed":
    case "timed_out":
      return "danger";
    case "waiting_approval":
    case "queued":
      return "warning";
    case "running":
      return "info";
    default:
      return "neutral";
  }
}

export function RunHistoryDrawer({
  open,
  job,
  agentId,
  timeZone,
  onClose,
}: RunHistoryDrawerProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [runs, setRuns] = useState<CronRunRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setPage(1);
    setRuns([]);
    setTotal(0);
  }, [job?.id]);

  useEffect(() => {
    if (!open || !agentId || !job) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const result = await octopCronApi.listRuns(
          agentId,
          job.id,
          page,
          PAGE_SIZE,
        );
        if (!cancelled) {
          setRuns(result.items);
          setTotal(result.total);
        }
      } catch {
        if (!cancelled) {
          setRuns([]);
          setTotal(0);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, agentId, job, page]);

  const openThread = (threadId: string) => {
    if (!agentId || !threadId) return;
    onClose();
    navigate(`/chat/${agentId}/${threadId}`);
  };

  return (
    <Drawer
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <History size={16} />
          {t("cronJobs.runs.title")}
        </span>
      }
      open={open}
      onClose={onClose}
      width={640}
      destroyOnHidden
    >
      {loading && runs.length === 0 ? (
        <div className={styles.loading}>
          <Spin />
        </div>
      ) : runs.length === 0 ? (
        <Empty description={t("cronJobs.runs.empty")} />
      ) : (
        <div className={styles.list}>
          {runs.map((row) => {
            const statusKey = STATUS_KEYS[row.status];
            const result = (row.error || row.summary || "").trim();
            const hasSummary = Boolean(result);
            return (
              <OctopCard
                key={row.run_id}
                className={styles.runCard}
                clickable={Boolean(row.thread_id)}
                onClick={
                  row.thread_id ? () => openThread(row.thread_id) : undefined
                }
              >
                <OctopCardHeader
                  className={
                    hasSummary ? undefined : styles.runCardHeaderCompact
                  }
                >
                  <OctopCardTitleBlock>
                    <OctopCardNameRow>
                      <OctopCardName>
                        {formatCronTimestamp(row.created_at, timeZone)}
                      </OctopCardName>
                      <OctopCardState tone={statusTone(row.status)}>
                        {statusKey ? t(statusKey) : row.status}
                      </OctopCardState>
                    </OctopCardNameRow>
                    {row.thread_id ? (
                      <OctopCardId
                        value={row.thread_id}
                        label={t("cronJobs.runs.thread")}
                        copyable={false}
                      />
                    ) : null}
                  </OctopCardTitleBlock>
                </OctopCardHeader>
                {hasSummary ? (
                  <OctopCardDesc compact className={styles.runDesc}>
                    {result}
                  </OctopCardDesc>
                ) : null}
                {row.thread_id ? (
                  <OctopCardFooter className={styles.runFooter}>
                    <OctopCardFooterStart />
                    <OctopCardFooterRight>
                      <OctopCardOutlineBtn
                        onClick={(event) => {
                          event.stopPropagation();
                          openThread(row.thread_id);
                        }}
                      >
                        {t("cronJobs.runs.openThread")}
                        <ArrowUpRight size={13} />
                      </OctopCardOutlineBtn>
                    </OctopCardFooterRight>
                  </OctopCardFooter>
                ) : null}
              </OctopCard>
            );
          })}
          {total > PAGE_SIZE ? (
            <div className={styles.pager}>
              <Pagination
                size="small"
                current={page}
                pageSize={PAGE_SIZE}
                total={total}
                showSizeChanger={false}
                showTotal={(count) =>
                  t("cronJobs.runs.total", { total: count })
                }
                onChange={(next) => setPage(next)}
              />
            </div>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}
