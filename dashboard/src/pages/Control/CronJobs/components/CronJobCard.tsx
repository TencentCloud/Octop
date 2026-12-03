import { Dropdown, Switch, Tooltip } from "antd";
import type { MenuProps } from "antd";
import {
  Pencil,
  Play,
  Trash2,
  MoreHorizontal,
  Clock,
  AlertCircle,
  CircleHelp,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CronJobSpecOutput } from "../../../../api/types";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardMoreBtn,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../../components/OctopCard";
import {
  CHANNEL_ICONS,
  CHANNEL_LABEL_KEYS,
} from "../../../Agent/Channels/components/constants";
import {
  channelFromSessionKey,
  extractPromptFromJob,
  formatCronTimestamp,
  pinnedThreadId,
} from "../cronDisplay";
import styles from "../index.module.less";
import {
  formatTriggerText,
  isOnceTrigger,
  lastRunStatusTag,
  oneShotPhase,
  oneShotPhaseLabelKey,
  scheduleFieldFromTrigger,
} from "../onceSchedule";

type CronJob = CronJobSpecOutput;

const ENABLED_ACCENT = "#22c55e";
const DISABLED_ACCENT = "#8c8c8c";

interface CronJobCardProps {
  job: CronJob;
  timeZone: string;
  onToggleEnabled: (job: CronJob) => void;
  onExecuteNow: (job: CronJob) => void;
  onEdit: (job: CronJob) => void;
  onDelete: (jobId: string) => void;
}

export function CronJobCard({
  job,
  timeZone,
  onToggleEnabled,
  onExecuteNow,
  onEdit,
  onDelete,
}: CronJobCardProps) {
  const { t } = useTranslation();
  const meta = (job.meta as Record<string, unknown> | undefined) ?? {};
  const sessionKey =
    typeof meta.octop_session_key === "string" ? meta.octop_session_key : "";
  const pinned = pinnedThreadId(sessionKey);
  const channel = pinned
    ? ""
    : sessionKey
    ? channelFromSessionKey(sessionKey)
    : Array.isArray(job.dispatch?.channel)
    ? job.dispatch.channel[0]
    : job.dispatch?.channel || "dashboard";
  const icon = CHANNEL_ICONS[channel as keyof typeof CHANNEL_ICONS];
  const label = pinned
    ? t("cronJobs.form.sessionKeyHistory")
    : CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS]
    ? t(CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS])
    : channel;
  const prompt = extractPromptFromJob(job);

  const lastStatus =
    typeof meta.octop_last_status === "string" ? meta.octop_last_status : null;
  const lastError =
    typeof meta.octop_last_error === "string" ? meta.octop_last_error : null;
  const lastRunAt =
    typeof meta.octop_last_run_at === "number" ? meta.octop_last_run_at : null;

  const accent = job.enabled ? ENABLED_ACCENT : DISABLED_ACCENT;
  const phase = oneShotPhase(
    job.schedule?.cron,
    Boolean(job.enabled),
    lastStatus,
  );
  const pillColor =
    phase === "failed"
      ? "#ef4444"
      : phase === "missed"
      ? "#d97706"
      : phase === "pending"
      ? ENABLED_ACCENT
      : phase
      ? DISABLED_ACCENT
      : accent;
  const statusLabel = phase
    ? t(oneShotPhaseLabelKey(phase))
    : job.enabled
    ? t("common.enabled")
    : t("common.disabled");
  const statusTag = lastStatus ? lastRunStatusTag(lastStatus) : null;
  const rawTrigger = job.schedule?.cron ?? "";
  const triggerLabel = formatTriggerText(rawTrigger, {
    mail: t("cronJobs.form.agentlyNewMail"),
    once: t("cronJobs.form.scheduleModeOnce"),
  });
  const scheduleDisplay =
    rawTrigger &&
    !rawTrigger.startsWith("agently:") &&
    !isOnceTrigger(rawTrigger)
      ? scheduleFieldFromTrigger(rawTrigger)
      : triggerLabel;
  const scheduleHelp = `${t("cronJobs.form.cronTooltip")}\n${t(
    "cronJobs.form.cronExamples",
  )}`;

  const taskType =
    job.task_type === "text" || job.task_type === "script"
      ? job.task_type
      : "agent";
  const taskTypeLabel =
    taskType === "text"
      ? t("cronJobs.form.taskTypeText")
      : taskType === "script"
      ? t("cronJobs.form.taskTypeScriptShort")
      : t("cronJobs.form.taskTypeAgent");

  const moreMenuItems: MenuProps["items"] = [
    {
      key: "delete",
      label: t("common.delete"),
      icon: <Trash2 size={13} />,
      disabled: job.enabled,
      danger: true,
      onClick: () => onDelete(job.id),
    },
  ];

  const lastRunHint = lastRunAt
    ? `${t("cronJobs.col.lastRunAt")}: ${formatCronTimestamp(
        lastRunAt,
        timeZone,
      )}`
    : null;

  return (
    <OctopCard>
      <OctopCardHeader>
        <Tooltip title={label}>
          <OctopCardIcon style={{ background: "transparent" }}>
            {icon ? (
              <img
                src={icon}
                alt={label}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  display: "block",
                  borderRadius: "inherit",
                }}
              />
            ) : (
              <Clock size={26} />
            )}
          </OctopCardIcon>
        </Tooltip>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>{job.name || job.id}</OctopCardName>
            <OctopCardState
              style={{ color: pillColor, background: `${pillColor}1a` }}
            >
              {statusLabel}
            </OctopCardState>
          </OctopCardNameRow>
          <OctopCardId
            value={job.id}
            label={t("skills.idLabel")}
            copyTitle={t("skills.copyId")}
          />
        </OctopCardTitleBlock>
        <OctopCardHeaderActions>
          <Tooltip
            title={job.enabled ? t("common.disable") : t("common.enable")}
          >
            <Switch
              size="small"
              checked={job.enabled}
              onChange={() => onToggleEnabled(job)}
              aria-label={
                job.enabled ? t("common.disable") : t("common.enable")
              }
            />
          </Tooltip>
          <Dropdown
            menu={{ items: moreMenuItems }}
            placement="bottomRight"
            trigger={["click"]}
          >
            <Tooltip title={t("common.more", "更多")} mouseEnterDelay={0.5}>
              <OctopCardMoreBtn aria-label={t("common.more", "更多")}>
                <MoreHorizontal size={13} />
              </OctopCardMoreBtn>
            </Tooltip>
          </Dropdown>
        </OctopCardHeaderActions>
      </OctopCardHeader>

      <div className={styles.cardMetaTop}>
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>
            {t("cronJobs.cardMessageType")}
          </span>
          <span className={styles.infoValue} title={taskTypeLabel}>
            {taskTypeLabel}
          </span>
        </div>
        <div className={styles.scheduleLine} title={scheduleDisplay}>
          <span className={styles.scheduleLabel}>
            {t("cronJobs.cardSchedule")}:
          </span>
          <span className={styles.scheduleValue}>{scheduleDisplay}</span>
          <Tooltip
            title={
              <span className={styles.scheduleHelpTip}>{scheduleHelp}</span>
            }
          >
            <button
              type="button"
              className={styles.scheduleHelpBtn}
              aria-label={t("cronJobs.form.cronTooltip")}
            >
              <CircleHelp size={13} />
            </button>
          </Tooltip>
        </div>
      </div>

      <OctopCardDesc compact title={prompt || undefined}>
        {prompt || "\u00a0"}
        {lastStatus === "error" && lastError
          ? ` · ${lastError}`
          : lastStatus
          ? ` · ${statusTag ? t(statusTag.labelKey) : lastStatus}`
          : ""}
      </OctopCardDesc>

      <OctopCardFooter>
        <OctopCardFooterStart>
          <Tooltip title={t("common.edit")} mouseEnterDelay={0.5}>
            <OctopCardIconBtn
              disabled={job.enabled}
              onClick={() => onEdit(job)}
              aria-label={t("common.edit")}
            >
              <Pencil size={13} />
            </OctopCardIconBtn>
          </Tooltip>
          {lastRunHint ? (
            <OctopCardHint title={lastRunHint}>
              <Clock size={11} style={{ marginRight: 4 }} />
              {lastRunHint}
            </OctopCardHint>
          ) : null}
          {lastStatus === "error" && lastError ? (
            <Tooltip title={lastError}>
              <AlertCircle size={13} color="#ff4d4f" />
            </Tooltip>
          ) : null}
        </OctopCardFooterStart>
        <OctopCardFooterRight>
          <OctopCardOutlineBtn onClick={() => onToggleEnabled(job)}>
            {job.enabled ? t("common.disable") : t("common.enable")}
          </OctopCardOutlineBtn>
          <OctopCardOutlineBtn onClick={() => onExecuteNow(job)}>
            <Play size={13} />
            {t("cronJobs.executeNow")}
          </OctopCardOutlineBtn>
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}
