import { Dropdown, Switch, Tooltip } from "antd";
import type { MenuProps } from "antd";
import {
  Pencil,
  Play,
  Trash2,
  MoreHorizontal,
  Clock,
  AlertCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CronJobSpecOutput } from "../../../../api/types";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFlag,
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
import {
  formatTriggerText,
  lastRunStatusTag,
  oneShotPhase,
  oneShotPhaseLabelKey,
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
  const triggerLabel = formatTriggerText(job.schedule?.cron, {
    mail: t("cronJobs.form.agentlyNewMail"),
    once: t("cronJobs.form.scheduleModeOnce"),
  });

  const taskType =
    job.task_type === "text" || job.task_type === "script"
      ? job.task_type
      : "agent";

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

  const infoHint = [
    triggerLabel,
    lastRunAt
      ? `${t("cronJobs.col.lastRunAt")}: ${formatCronTimestamp(
          lastRunAt,
          timeZone,
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <OctopCard style={{ "--cron-accent": accent } as React.CSSProperties}>
      <OctopCardHeader>
        <Tooltip title={label}>
          <OctopCardIcon style={{ color: accent, background: `${accent}1a` }}>
            {icon ? (
              <img src={icon} alt={label} style={{ width: 22, height: 22 }} />
            ) : (
              <Clock size={22} />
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
            <OctopCardFlag>
              {taskType === "text"
                ? t("cronJobs.form.taskTypeText")
                : taskType === "script"
                ? t("cronJobs.form.taskTypeScriptShort")
                : t("cronJobs.form.taskTypeAgent")}
            </OctopCardFlag>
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
        </OctopCardHeaderActions>
      </OctopCardHeader>

      <OctopCardDesc title={prompt || undefined}>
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
          <Dropdown
            menu={{ items: moreMenuItems }}
            placement="bottomLeft"
            trigger={["click"]}
          >
            <Tooltip title={t("common.more", "更多")} mouseEnterDelay={0.5}>
              <OctopCardMoreBtn aria-label={t("common.more", "更多")}>
                <MoreHorizontal size={13} />
              </OctopCardMoreBtn>
            </Tooltip>
          </Dropdown>
          {infoHint ? (
            <OctopCardHint title={infoHint}>
              <Clock size={11} style={{ marginRight: 4 }} />
              {infoHint}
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
