import {
  Button,
  Descriptions,
  Badge,
  Tag,
  Typography,
  Divider,
  Alert,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { MessageSquare } from "lucide-react";
import type { CronJobSpecOutput } from "@/api/types";
import { setPendingPrefillText } from "@/pages/Chat/hooks/chatStore";
import { CHANNEL_LABEL_KEYS } from "@/constants/channels";
import {
  extractPromptFromJob,
  formatCronTimestamp,
  jobDisplayChannel,
  pinnedThreadId,
} from "../cronDisplay";
import {
  formatTriggerText,
  lastRunStatusTag,
  oneShotPhase,
  oneShotPhaseLabelKey,
} from "../onceSchedule";

const { Text } = Typography;

type CronJob = CronJobSpecOutput;

interface JobDetailDrawerProps {
  open: boolean;
  job: CronJob | null;
  timeZone: string;
  onClose: () => void;
  onOpenRuns?: (job: CronJob) => void;
}

export function JobDetailDrawer({
  open,
  job,
  timeZone,
  onClose,
  onOpenRuns: _onOpenRuns,
}: JobDetailDrawerProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  if (!job) return null;

  const meta = (job.meta as Record<string, unknown> | undefined) ?? {};
  const sessionKey =
    typeof meta.octop_session_key === "string" ? meta.octop_session_key : "";
  const pinned = pinnedThreadId(sessionKey);
  const channelId = jobDisplayChannel(job);
  const channelKey =
    CHANNEL_LABEL_KEYS[channelId as keyof typeof CHANNEL_LABEL_KEYS];
  const channel =
    (channelKey ? t(channelKey) : channelId) ||
    (pinned ? t("cronJobs.form.sessionKeyHistory") : "—");
  const agentPrompt = extractPromptFromJob(job) || null;
  const lastStatus =
    typeof meta.octop_last_status === "string" ? meta.octop_last_status : "";
  const phase = oneShotPhase(
    job.schedule?.cron,
    Boolean(job.enabled),
    lastStatus,
  );
  const statusTag = lastStatus ? lastRunStatusTag(lastStatus) : null;
  const triggerLabel = formatTriggerText(job.schedule?.cron, {
    mail: t("cronJobs.form.agentlyNewMail"),
    once: t("cronJobs.form.scheduleModeOnce"),
  });
  const lastError =
    typeof meta.octop_last_error === "string" && meta.octop_last_error.trim()
      ? meta.octop_last_error
      : null;

  const handleGoToChat = () => {
    onClose();
    setPendingPrefillText(agentPrompt ?? "");
    navigate("/chat", { state: { prefillInput: agentPrompt ?? "" } });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Badge
                status={job.enabled ? "success" : "default"}
                text={
                  <span style={{ fontWeight: 600, fontSize: 15 }}>
                    {job.name || job.id}
                  </span>
                }
              />
            </div>
          </SheetTitle>
        </SheetHeader>
        <div
          className={`min-h-0 flex-1 overflow-y-auto px-4 text-sm${agentPrompt ? "" : " pb-4"}`}
        >
          {/* Basic information */}
          <Divider
            orientation="left"
            orientationMargin={0}
            style={{ fontSize: 13, fontWeight: 600, marginTop: 0 }}
          >
            {t("cronJobs.form.sectionBasic")}
          </Divider>
          <Descriptions
            column={1}
            size="small"
            labelStyle={{ color: "var(--muted-foreground)", width: 120 }}
          >
            <Descriptions.Item label={t("cronJobs.col.id")}>
              <Text
                copyable
                className="break-all"
                style={{ fontSize: 12, fontFamily: "monospace" }}
              >
                {job.id}
              </Text>
            </Descriptions.Item>
            <Descriptions.Item label={t("cronJobs.col.name")}>
              {job.name || "—"}
            </Descriptions.Item>
            <Descriptions.Item label={t("common.enabled")}>
              {phase ? (
                <Tag
                  color={
                    phase === "pending"
                      ? "success"
                      : phase === "failed"
                        ? "error"
                        : phase === "missed"
                          ? "warning"
                          : "default"
                  }
                >
                  {t(oneShotPhaseLabelKey(phase))}
                </Tag>
              ) : job.enabled ? (
                <Tag color="success">{t("common.enabled")}</Tag>
              ) : (
                <Tag color="default">{t("common.disabled")}</Tag>
              )}
            </Descriptions.Item>
          </Descriptions>

          {/* Schedule settings */}
          <Divider
            orientation="left"
            orientationMargin={0}
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            {t("cronJobs.form.sectionSchedule")}
          </Divider>
          <Descriptions
            column={1}
            size="small"
            labelStyle={{ color: "var(--muted-foreground)", width: 120 }}
          >
            <Descriptions.Item label={t("cronJobs.col.trigger")}>
              <Text code style={{ fontSize: 12 }}>
                {triggerLabel}
              </Text>
            </Descriptions.Item>
            <Descriptions.Item label={t("cronJobs.form.timezone")}>
              {job.schedule?.timezone || "—"}
            </Descriptions.Item>
            <Descriptions.Item label={t("cronJobs.col.lastRunAt")}>
              {formatCronTimestamp(
                typeof meta.octop_last_run_at === "number"
                  ? meta.octop_last_run_at
                  : null,
                timeZone,
              )}
            </Descriptions.Item>
            <Descriptions.Item label={t("cronJobs.col.lastStatus")}>
              {lastStatus ? (
                <Tag color={statusTag?.color ?? "default"}>
                  {statusTag ? t(statusTag.labelKey) : lastStatus}
                </Tag>
              ) : (
                "—"
              )}
            </Descriptions.Item>
            {lastError && (
              <Descriptions.Item label={t("cronJobs.col.lastError")}>
                <Alert
                  type="error"
                  showIcon
                  message={
                    <Text style={{ fontSize: 12, whiteSpace: "pre-wrap" }}>
                      {lastError}
                    </Text>
                  }
                  style={{ padding: "8px 12px" }}
                />
              </Descriptions.Item>
            )}
          </Descriptions>

          <Divider
            orientation="left"
            orientationMargin={0}
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            {t("cronJobs.form.sectionTask")}
          </Divider>
          <Descriptions
            column={1}
            size="small"
            labelStyle={{ color: "var(--muted-foreground)", width: 120 }}
          >
            <Descriptions.Item label={t("cronJobs.col.taskType")}>
              {job.task_type === "text"
                ? t("cronJobs.form.taskTypeText")
                : job.task_type === "script"
                  ? t("cronJobs.form.taskTypeScript")
                  : t("cronJobs.form.taskTypeAgent")}
            </Descriptions.Item>
            {job.task_type === "agent" ? (
              <Descriptions.Item label={t("cronJobs.form.allowAll")}>
                {meta.octop_allow_all
                  ? t("cronJobs.col.freshThreadOn")
                  : t("cronJobs.col.freshThreadOff")}
              </Descriptions.Item>
            ) : null}
            {job.task_type === "script" ? (
              <Descriptions.Item label={t("cronJobs.form.scriptLang")}>
                {String(meta.octop_script_lang || "python")}
              </Descriptions.Item>
            ) : null}
            {agentPrompt && (
              <Descriptions.Item label={t("cronJobs.col.prompt")}>
                <Text style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>
                  {agentPrompt}
                </Text>
              </Descriptions.Item>
            )}
            {job.model || meta.octop_model ? (
              <Descriptions.Item label={t("cronJobs.form.model")}>
                {String(job.model || meta.octop_model)}
              </Descriptions.Item>
            ) : null}
            <Descriptions.Item label={t("cronJobs.col.freshThread")}>
              {meta.octop_fresh_thread
                ? t("cronJobs.col.freshThreadOn")
                : t("cronJobs.col.freshThreadOff")}
            </Descriptions.Item>
          </Descriptions>

          <Divider
            orientation="left"
            orientationMargin={0}
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            {t("cronJobs.form.sectionRouting")}
          </Divider>
          <Descriptions
            column={1}
            size="small"
            labelStyle={{ color: "var(--muted-foreground)", width: 120 }}
          >
            <Descriptions.Item label={t("cronJobs.col.dispatchChannel")}>
              {channel}
            </Descriptions.Item>
            {sessionKey && (
              <Descriptions.Item label={t("cronJobs.col.sessionKey")}>
                {pinned ? (
                  `${t("cronJobs.form.sessionKeyHistory")} · ${pinned.slice(-6)}`
                ) : (
                  <Text
                    copyable
                    className="break-all"
                    style={{ fontSize: 12, fontFamily: "monospace" }}
                  >
                    {sessionKey}
                  </Text>
                )}
              </Descriptions.Item>
            )}
          </Descriptions>
        </div>
        {agentPrompt ? (
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button
              type="primary"
              icon={<MessageSquare size={14} />}
              onClick={handleGoToChat}
            >
              {t("cronJobs.goToChat", "发送到聊天")}
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
