import {
  Button,
  Drawer,
  Descriptions,
  Badge,
  Tag,
  Typography,
  Divider,
  Alert,
  Collapse,
} from "antd";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { MessageSquare } from "lucide-react";
import type { CronJobSpecOutput } from "../../../../api/types";
import { setPendingPrefillText } from "../../../Chat/hooks/chatStore";
import {
  channelFromSessionKey,
  extractPromptFromJob,
  formatCronTimestamp,
  pinnedThreadId,
  readGuardResult,
  readGuardScript,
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
}

export function JobDetailDrawer({
  open,
  job,
  timeZone,
  onClose,
}: JobDetailDrawerProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  if (!job) return null;

  const meta = (job.meta as Record<string, unknown> | undefined) ?? {};
  const sessionKey =
    typeof meta.octop_session_key === "string" ? meta.octop_session_key : "";
  const pinned = pinnedThreadId(sessionKey);
  const scriptPath = readGuardScript(meta).path;
  const supervisor = meta.octop_supervisor as
    | {
        max_queue?: number;
        max_batch_events?: number;
        max_batch_chars?: number;
        max_event_chars?: number;
      }
    | null
    | undefined;
  const supervisorState = meta.octop_supervisor_state as
    | {
        status?: string;
        pid?: number | null;
        queue?: number;
        runs?: number;
        dropped?: number;
        restarts?: number;
        last_error?: string;
        stderr_tail?: string;
        logs?: Array<{ at?: number; level?: string; message?: string }>;
      }
    | null
    | undefined;
  const extraTargets = Array.isArray(meta.octop_extra_targets)
    ? (meta.octop_extra_targets as unknown[]).map(String)
    : [];
  const guardResult = readGuardResult(meta);
  const channel = pinned
    ? t("cronJobs.form.sessionKeyHistory")
    : sessionKey
    ? channelFromSessionKey(sessionKey)
    : String(job.dispatch?.channel || "—");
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
    <Drawer
      title={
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
      }
      open={open}
      onClose={onClose}
      width={520}
      destroyOnHidden
      footer={
        agentPrompt ? (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Button
              type="primary"
              icon={<MessageSquare size={14} />}
              onClick={handleGoToChat}
            >
              {t("cronJobs.goToChat", "发送到聊天")}
            </Button>
          </div>
        ) : null
      }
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
        labelStyle={{ color: "var(--fn-text-tertiary)", width: 120 }}
      >
        <Descriptions.Item label={t("cronJobs.col.id")}>
          <Text copyable style={{ fontSize: 12, fontFamily: "monospace" }}>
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
        labelStyle={{ color: "var(--fn-text-tertiary)", width: 120 }}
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
        {supervisorState && (
          <Descriptions.Item label="Supervisor">
            <Tag
              color={
                supervisorState.status === "running"
                  ? "success"
                  : supervisorState.status === "failed"
                  ? "error"
                  : "default"
              }
            >
              {supervisorState.status ?? "—"}
            </Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {`queue ${supervisorState.queue ?? 0} · runs ${
                supervisorState.runs ?? 0
              } · dropped ${supervisorState.dropped ?? 0} · restarts ${
                supervisorState.restarts ?? 0
              }`}
            </Text>
            {supervisorState.last_error ? (
              <div>
                <Text
                  type="danger"
                  style={{ fontSize: 12, whiteSpace: "pre-wrap" }}
                >
                  {supervisorState.last_error}
                </Text>
              </div>
            ) : null}
            {supervisorState.stderr_tail ? (
              <pre
                style={{
                  fontSize: 11,
                  maxHeight: 160,
                  overflow: "auto",
                  marginTop: 6,
                }}
              >
                {supervisorState.stderr_tail}
              </pre>
            ) : null}
            {supervisorState.logs && supervisorState.logs.length > 0 ? (
              <Collapse
                size="small"
                ghost
                style={{ marginTop: 4 }}
                items={[
                  {
                    key: "logs",
                    label: (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {`${t("cronJobs.supervisorLogs")} (${
                          supervisorState.logs.length
                        })`}
                      </Text>
                    ),
                    children: (
                      <pre
                        style={{
                          fontSize: 11,
                          maxHeight: 220,
                          overflow: "auto",
                          margin: 0,
                        }}
                      >
                        {supervisorState.logs
                          .map((entry) =>
                            [
                              formatCronTimestamp(entry.at, timeZone),
                              (entry.level || "info").toUpperCase(),
                              entry.message || "",
                            ].join(" "),
                          )
                          .join("\n")}
                      </pre>
                    ),
                  },
                ]}
              />
            ) : null}
          </Descriptions.Item>
        )}
        {supervisor && job.schedule?.cron?.trim() === "supervisor" && (
          <Descriptions.Item label={t("cronJobs.form.scheduleModeSupervisor")}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {`queue ${supervisor.max_queue ?? "—"} · batch ${
                supervisor.max_batch_events ?? "—"
              } events / ${supervisor.max_batch_chars ?? "—"} chars`}
            </Text>
          </Descriptions.Item>
        )}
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
        labelStyle={{ color: "var(--fn-text-tertiary)", width: 120 }}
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
        {scriptPath && (
          <Descriptions.Item label={t("cronJobs.form.scriptPath")}>
            <Text style={{ fontFamily: "monospace", fontSize: 12 }}>
              {scriptPath}
            </Text>
          </Descriptions.Item>
        )}
        {guardResult && (
          <Descriptions.Item label={t("cronJobs.form.scriptLastRun")}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {`${guardResult.status || "?"} · exit ${
                  guardResult.code
                } · ${formatCronTimestamp(guardResult.at, timeZone)}`}
              </Text>
              {guardResult.stdout && (
                <pre
                  style={{
                    margin: 0,
                    padding: 8,
                    maxHeight: 200,
                    overflow: "auto",
                    borderRadius: 6,
                    fontSize: 12,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-all",
                    background: "rgba(127,127,127,0.08)",
                  }}
                >
                  {guardResult.stdout}
                </pre>
              )}
              {guardResult.stderr && (
                <pre
                  style={{
                    margin: 0,
                    padding: 8,
                    maxHeight: 120,
                    overflow: "auto",
                    borderRadius: 6,
                    fontSize: 12,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-all",
                    background: "rgba(255,77,79,0.08)",
                  }}
                >
                  {guardResult.stderr}
                </pre>
              )}
              {!guardResult.stdout &&
                !guardResult.stderr &&
                guardResult.detail && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {guardResult.detail}
                  </Text>
                )}
            </div>
          </Descriptions.Item>
        )}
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
        labelStyle={{ color: "var(--fn-text-tertiary)", width: 120 }}
      >
        <Descriptions.Item label={t("cronJobs.col.dispatchChannel")}>
          {channel}
        </Descriptions.Item>
        {sessionKey && (
          <Descriptions.Item label={t("cronJobs.col.sessionKey")}>
            {pinned ? (
              `${t("cronJobs.form.sessionKeyHistory")} · ${pinned.slice(-6)}`
            ) : (
              <Text copyable style={{ fontSize: 12, fontFamily: "monospace" }}>
                {sessionKey}
              </Text>
            )}
          </Descriptions.Item>
        )}
        {extraTargets.length > 0 && (
          <Descriptions.Item label={t("cronJobs.form.extraTargets")}>
            {extraTargets.map((key) => channelFromSessionKey(key)).join(" · ")}
          </Descriptions.Item>
        )}
      </Descriptions>
    </Drawer>
  );
}
