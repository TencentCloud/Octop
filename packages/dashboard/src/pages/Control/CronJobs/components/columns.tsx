import {
  Button,
  Dropdown,
  Tag,
  Tooltip,
  type ColumnsType,
  type MenuProps,
} from "@octop/ui";
import type { CronJobSpecOutput } from "@/api/types";
import { History, MessageSquare, MoreHorizontal, Play } from "lucide-react";
import { TFunction } from "i18next";
import { CHANNEL_ICONS, CHANNEL_LABEL_KEYS } from "@/constants/channels";
import {
  extractPromptFromJob,
  formatCronTimestamp,
  jobDisplayChannel,
  pinnedThreadId,
  truncatePromptPreview,
} from "../cronDisplay";
import {
  lastRunStatusTag,
  oneShotPhase,
  oneShotPhaseLabelKey,
  resolveScheduleDisplay,
} from "../onceSchedule";

type CronJob = CronJobSpecOutput;

interface ColumnHandlers {
  onDetail: (job: CronJob) => void;
  onToggleEnabled: (job: CronJob) => void;
  onExecuteNow: (job: CronJob) => void;
  onOpenRuns: (job: CronJob) => void;
  onEdit: (job: CronJob) => void;
  onDelete: (jobId: string) => void;
  t: TFunction;
  timeZone: string;
  /** Pin leading/trailing columns (disable on narrow screens). */
  stickyColumns?: boolean;
}

function channelLabel(channel: string, t: TFunction): string {
  const key = CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS];
  return key ? t(key) : channel;
}

export const createColumns = (
  handlers: ColumnHandlers,
): ColumnsType<CronJob> => {
  const sticky = handlers.stickyColumns !== false;
  return [
    {
      title: handlers.t("cronJobs.col.id"),
      dataIndex: "id",
      key: "id",
      width: 104,
      fixed: sticky ? "left" : undefined,
      ellipsis: true,
      render: (id: string, record: CronJob) => {
        const meta = (record.meta as Record<string, unknown> | undefined) ?? {};
        const sessionKey =
          typeof meta.octop_session_key === "string"
            ? meta.octop_session_key
            : "";
        const pinned = pinnedThreadId(sessionKey);
        const channel = jobDisplayChannel(record);
        const icon = CHANNEL_ICONS[channel as keyof typeof CHANNEL_ICONS];
        const named = channelLabel(channel, handlers.t);
        const label =
          named ||
          (pinned ? handlers.t("cronJobs.form.sessionKeyHistory") : named);
        return (
          <Tooltip title={id}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                maxWidth: "100%",
                overflow: "hidden",
                cursor: "pointer",
              }}
              onClick={() => handlers.onDetail(record)}
            >
              <Tooltip title={label}>
                {channel === "dashboard" ? (
                  <MessageSquare
                    size={12}
                    strokeWidth={1.75}
                    style={{
                      flexShrink: 0,
                      color: "var(--fn-text-secondary)",
                    }}
                    aria-label={label}
                  />
                ) : icon ? (
                  <img
                    src={icon}
                    alt={label}
                    style={{ width: 16, height: 16, flexShrink: 0 }}
                  />
                ) : (
                  <span
                    style={{
                      flexShrink: 0,
                      fontSize: 12,
                      color: "var(--muted-foreground)",
                    }}
                  >
                    {label}
                  </span>
                )}
              </Tooltip>
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: "var(--muted-foreground)",
                  fontSize: 13,
                  fontFamily: "monospace",
                }}
              >
                {id}
              </span>
            </div>
          </Tooltip>
        );
      },
    },
    {
      title: handlers.t("cronJobs.col.name"),
      dataIndex: "name",
      key: "name",
      width: 136,
      fixed: sticky ? "left" : undefined,
      ellipsis: true,
      render: (name: string, record: CronJob) => {
        const text = name?.trim() || record.id;
        return (
          <Tooltip title={text}>
            <button
              type="button"
              className="block max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] leading-[1.4] font-normal text-foreground"
              onClick={() => handlers.onDetail(record)}
            >
              {text}
            </button>
          </Tooltip>
        );
      },
    },
    {
      title: handlers.t("common.enabled"),
      dataIndex: "enabled",
      key: "enabled",
      width: 84,
      render: (enabled: boolean, record: CronJob) => {
        const meta = (record.meta as Record<string, unknown> | undefined) ?? {};
        const lastStatus =
          typeof meta.octop_last_status === "string"
            ? meta.octop_last_status
            : null;
        const phase = oneShotPhase(record.schedule?.cron, enabled, lastStatus);
        const label = phase
          ? handlers.t(oneShotPhaseLabelKey(phase))
          : enabled
            ? handlers.t("common.enabled")
            : handlers.t("common.disabled");
        const dot =
          phase === "failed"
            ? "var(--destructive)"
            : phase === "missed"
              ? "#d97706"
              : phase === "pending" || (!phase && enabled)
                ? "var(--success)"
                : "var(--input)";
        return (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                backgroundColor: dot,
              }}
            />
            {label}
          </span>
        );
      },
    },
    {
      title: handlers.t("cronJobs.col.trigger"),
      dataIndex: ["schedule", "cron"],
      key: "trigger",
      width: 130,
      render: (trigger: string) => {
        const { display, title, isRawCron } = resolveScheduleDisplay(
          trigger,
          handlers.t,
        );
        return isRawCron ? (
          <code style={{ fontSize: 12 }} title={title}>
            {display}
          </code>
        ) : (
          <span style={{ fontSize: 12 }} title={title}>
            {display}
          </span>
        );
      },
    },
    {
      title: handlers.t("cronJobs.col.taskType"),
      key: "task_type",
      width: 84,
      render: (_: unknown, record: CronJob) => {
        const taskType =
          record.task_type === "text" || record.task_type === "script"
            ? record.task_type
            : "agent";
        const shortLabel =
          taskType === "text"
            ? handlers.t("cronJobs.filterText")
            : taskType === "script"
              ? handlers.t("cronJobs.filterScript")
              : handlers.t("cronJobs.filterAgent");
        const fullLabel =
          taskType === "text"
            ? handlers.t("cronJobs.form.taskTypeText")
            : taskType === "script"
              ? handlers.t("cronJobs.form.taskTypeScriptShort")
              : handlers.t("cronJobs.form.taskTypeAgent");
        return (
          <Tooltip title={fullLabel}>
            <Tag style={{ fontSize: 12, whiteSpace: "nowrap" }}>
              {shortLabel}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: handlers.t("cronJobs.col.prompt"),
      key: "prompt",
      width: 180,
      ellipsis: true,
      render: (_: unknown, record: CronJob) => {
        const content = extractPromptFromJob(record);
        if (!content) {
          return <span style={{ color: "var(--muted-foreground)" }}>—</span>;
        }
        const preview = truncatePromptPreview(content);
        const truncated = preview !== content.trim();
        return (
          <Tooltip title={truncated ? content : undefined}>
            <span className="block max-w-70 truncate text-[13px] leading-[1.4] text-muted-foreground">
              {preview}
            </span>
          </Tooltip>
        );
      },
    },
    {
      title: handlers.t("cronJobs.col.lastRunAt"),
      key: "last_run_at",
      width: 152,
      render: (_: unknown, record: CronJob) => {
        const meta = (record.meta as Record<string, unknown> | undefined) ?? {};
        const ts = meta.octop_last_run_at;
        return (
          <span
            style={{
              fontSize: 12,
              color: "var(--muted-foreground)",
              whiteSpace: "nowrap",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {formatCronTimestamp(
              typeof ts === "number" ? ts : null,
              handlers.timeZone,
            )}
          </span>
        );
      },
    },
    {
      title: handlers.t("cronJobs.col.lastStatus"),
      key: "last_status",
      width: 80,
      render: (_: unknown, record: CronJob) => {
        const meta = (record.meta as Record<string, unknown> | undefined) ?? {};
        const status = meta.octop_last_status;
        const lastError =
          typeof meta.octop_last_error === "string"
            ? meta.octop_last_error
            : null;
        if (typeof status !== "string" || !status) {
          return <span style={{ color: "var(--muted-foreground)" }}>—</span>;
        }
        const known = lastRunStatusTag(status);
        const tag = (
          <Tag color={known?.color ?? "default"} style={{ fontSize: 12 }}>
            {known ? handlers.t(known.labelKey) : status}
          </Tag>
        );
        if (status === "error" && lastError) {
          return <Tooltip title={lastError}>{tag}</Tooltip>;
        }
        return tag;
      },
    },
    {
      title: handlers.t("cronJobs.col.freshThread"),
      key: "fresh_thread",
      width: 76,
      render: (_: unknown, record: CronJob) => {
        const meta = (record.meta as Record<string, unknown> | undefined) ?? {};
        const fresh = Boolean(meta.octop_fresh_thread);
        return (
          <Tag style={{ fontSize: 12 }}>
            {fresh
              ? handlers.t("cronJobs.col.freshThreadOn")
              : handlers.t("cronJobs.col.freshThreadOff")}
          </Tag>
        );
      },
    },
    {
      title: handlers.t("cronJobs.action"),
      key: "action",
      width: 118,
      fixed: sticky ? "right" : undefined,
      className: "overflow-hidden",
      render: (_: unknown, record: CronJob) => {
        const menuItems: MenuProps["items"] = [
          {
            key: "toggle",
            label: record.enabled
              ? handlers.t("common.disable")
              : handlers.t("common.enable"),
            onClick: () => handlers.onToggleEnabled(record),
          },
          {
            key: "edit",
            label: handlers.t("common.edit"),
            disabled: record.enabled,
            onClick: () => handlers.onEdit(record),
          },
          {
            key: "delete",
            label: handlers.t("common.delete"),
            disabled: record.enabled,
            danger: true,
            onClick: () => handlers.onDelete(record.id),
          },
        ];

        return (
          <div className="flex items-center gap-1 whitespace-nowrap">
            <Tooltip title={handlers.t("cronJobs.runs.open")}>
              <Button
                type="text"
                size="small"
                className="size-7! p-0!"
                icon={<History size={14} />}
                aria-label={handlers.t("cronJobs.runs.open")}
                onClick={() => handlers.onOpenRuns(record)}
              />
            </Tooltip>
            <Tooltip title={handlers.t("cronJobs.executeNow")}>
              <Button
                type="text"
                size="small"
                className="size-7! p-0!"
                icon={<Play size={14} />}
                aria-label={handlers.t("cronJobs.executeNow")}
                onClick={() => handlers.onExecuteNow(record)}
              />
            </Tooltip>
            <Dropdown
              menu={{ items: menuItems }}
              trigger={["click"]}
              placement="bottomRight"
            >
              <button
                type="button"
                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12"
                aria-label={handlers.t("common.more")}
              >
                <MoreHorizontal size={14} />
              </button>
            </Dropdown>
          </div>
        );
      },
    },
  ];
};
