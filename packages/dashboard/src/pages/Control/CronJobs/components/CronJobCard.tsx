import { Dropdown, Switch, Tooltip } from "@/ui";
import type { MenuProps } from "@/ui";
import {
  Pencil,
  Play,
  Trash2,
  MoreHorizontal,
  Clock,
  History,
  AlertCircle,
  CircleHelp,
  MessageSquare,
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
  extractPromptFromJob,
  formatCronTimestamp,
  jobDisplayChannel,
  pinnedThreadId,
} from "../cronDisplay";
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
  onOpenRuns: (job: CronJob) => void;
  onEdit: (job: CronJob) => void;
  onDelete: (jobId: string) => void;
}

export function CronJobCard({
  job,
  timeZone,
  onToggleEnabled,
  onExecuteNow,
  onOpenRuns,
  onEdit,
  onDelete,
}: CronJobCardProps) {
  const { t } = useTranslation();
  const meta = (job.meta as Record<string, unknown> | undefined) ?? {};
  const sessionKey =
    typeof meta.octop_session_key === "string" ? meta.octop_session_key : "";
  const pinned = pinnedThreadId(sessionKey);
  const channel = jobDisplayChannel(job);
  const icon = CHANNEL_ICONS[channel as keyof typeof CHANNEL_ICONS];
  const channelName = CHANNEL_LABEL_KEYS[
    channel as keyof typeof CHANNEL_LABEL_KEYS
  ]
    ? t(CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS])
    : channel;
  const label =
    channelName ||
    (pinned ? t("cronJobs.form.sessionKeyHistory") : channelName);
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
      key: "edit",
      label: t("common.edit"),
      icon: <Pencil size={13} />,
      disabled: job.enabled,
      onClick: () => onEdit(job),
    },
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
          <OctopCardIcon
            style={{
              background: "transparent",
              color:
                channel === "dashboard"
                  ? "var(--fn-text-secondary)"
                  : undefined,
            }}
          >
            {channel === "dashboard" ? (
              <MessageSquare size={28} strokeWidth={1.75} aria-label={label} />
            ) : icon ? (
              <img
                src={icon}
                alt={label}
                className={
                  channel === "dashboard"
                    ? "block h-9 w-9 object-contain"
                    : undefined
                }
                style={
                  channel === "dashboard"
                    ? undefined
                    : {
                        width: "100%",
                        height: "100%",
                        objectFit: "contain",
                        display: "block",
                        borderRadius: "inherit",
                      }
                }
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

      <div className="mx-5 mt-2 mb-0 flex min-w-0 flex-col gap-1">
        <div className="flex min-h-5 max-w-full min-w-0 items-center gap-2">
          <span className="min-w-0 flex-[0_0_4.5em] text-xs leading-[18px] text-muted-foreground">
            {t("cronJobs.cardMessageType")}
          </span>
          <span
            className="min-w-0 flex-1 truncate text-xs leading-[18px] text-muted-foreground"
            title={taskTypeLabel}
          >
            {taskTypeLabel}
          </span>
        </div>
        <div
          className="flex min-h-5 max-w-full min-w-0 items-center gap-1"
          title={scheduleDisplay}
        >
          <span className="shrink-0 text-xs leading-[18px] text-muted-foreground">
            {t("cronJobs.cardSchedule")}:
          </span>
          <span className="min-w-0 truncate [font-family:ui-monospace,SFMono-Regular,Menlo,monospace] text-xs leading-[18px] text-muted-foreground">
            {scheduleDisplay}
          </span>
          <Tooltip
            title={<span className="whitespace-pre-line">{scheduleHelp}</span>}
          >
            <button
              type="button"
              className="inline-flex h-[18px] w-[18px] shrink-0 cursor-help items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground hover:text-muted-foreground"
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
          {lastRunHint ? (
            <OctopCardHint title={lastRunHint} className="inline-flex min-w-0 items-center gap-1">
              <Clock size={11} className="shrink-0" />
              <span className="truncate">{lastRunHint}</span>
            </OctopCardHint>
          ) : null}
          {lastStatus === "error" && lastError ? (
            <Tooltip title={lastError}>
              <AlertCircle size={13} color="#ff4d4f" />
            </Tooltip>
          ) : null}
        </OctopCardFooterStart>
        <OctopCardFooterRight>
          <Tooltip title={t("cronJobs.runs.open")} mouseEnterDelay={0.5}>
            <OctopCardIconBtn
              onClick={() => onOpenRuns(job)}
              aria-label={t("cronJobs.runs.open")}
            >
              <History size={13} />
            </OctopCardIconBtn>
          </Tooltip>
          <OctopCardOutlineBtn onClick={() => onExecuteNow(job)}>
            <Play size={13} />
            {t("cronJobs.executeNow")}
          </OctopCardOutlineBtn>
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}
