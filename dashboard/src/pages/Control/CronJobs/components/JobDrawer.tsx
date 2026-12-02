import { useEffect, useMemo, useState } from "react";
import {
  Drawer,
  Form,
  Input,
  Select,
  Switch,
  Button,
  Divider,
  Typography,
  Alert,
  DatePicker,
  InputNumber,
  Collapse,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useTranslation } from "react-i18next";
import type { FormInstance } from "antd";
import { message } from "../../../../utils/antdMessage";
import { providerApi } from "../../../../api/modules/provider";
import { connectorsApi } from "../../../../api/modules/connectors";
import { octopThreadsApi } from "../../../../api/modules/octopThreads";
import { isBridgeAgentId } from "../../../../utils/remoteExpert";
import {
  buildDefaultFormValues,
  SCHEDULE_PRESETS,
  cronToPreset,
  presetToCron,
} from "./constants";
import { ScriptPathSelect } from "./ScriptPathSelect";
import {
  CRON_NAME_MAX_LEN,
  CRON_PROMPT_MAX_LEN,
  CRON_SCRIPT_MAX_LEN,
} from "../constants";
import { CHANNEL_LABEL_KEYS } from "../../../Agent/Channels/components/constants";
import { LATEST_SESSION_TARGET, channelFromSessionKey } from "../cronDisplay";
import { defaultOnceRunAt, isFutureWallClock } from "../onceSchedule";
import type { CronJobFormValues } from "../useCronJobs";
import {
  buildModelSelectOptions,
  defaultModelToForm,
  MODEL_AUTO_VALUE,
  type ModelPickerOption,
} from "../../../../utils/modelOptions";
const { Text } = Typography;

const SCRIPT_CODE_STYLE = {
  margin: "6px 0 10px",
  padding: "8px 10px",
  borderRadius: 6,
  fontSize: 12,
  lineHeight: 1.6,
  whiteSpace: "pre-wrap" as const,
  wordBreak: "break-all" as const,
  background: "rgba(127,127,127,0.08)",
};

const SCRIPT_STDIN_SAMPLE = `{
  "cron_id": "01J...",
  "cron_name": "mail-triage",
  "agent_id": "01J...",
  "user_id": 1,
  "session_key": "agent:telegram:...:dm",
  "task_type": "agent"
}`;

const SCRIPT_DECISION_SAMPLE = `{"action": "skip"}
{"action": "notify", "text": "3 封新邮件，已整理好摘要"}
{"action": "agent",  "text": "把下面的邮件按紧急度排序……", "meta": {"count": 3}}`;

const SCRIPT_PY_SAMPLE = `import json, sys

payload = json.load(sys.stdin)
items = fetch_new(payload["cron_id"])

if not items:
    print(json.dumps({"action": "skip"}))
    sys.exit(0)

print(json.dumps({"action": "agent", "text": summarize(items)}))`;

interface JobDrawerProps {
  open: boolean;
  editingJob: CronJobFormValues | null;
  activeAgentId: string | null;
  cronTimezone: string;
  form: FormInstance<CronJobFormValues>;
  onClose: () => void;
  onSubmit: (values: CronJobFormValues) => void;
}

function SectionHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div style={{ marginBottom: 16 }}>
      <Divider
        orientation="left"
        orientationMargin={0}
        style={{ marginBottom: 4, fontSize: 14, fontWeight: 600 }}
      >
        {title}
      </Divider>
      {description && (
        <Text
          style={{
            fontSize: 12,
            lineHeight: 1.5,
            display: "block",
            marginBottom: 4,
            color: "var(--fn-text-tertiary)",
          }}
        >
          {description}
        </Text>
      )}
    </div>
  );
}

export function JobDrawer({
  open,
  editingJob,
  activeAgentId,
  cronTimezone,
  form,
  onClose,
  onSubmit,
}: JobDrawerProps) {
  const { t } = useTranslation();
  const remote = isBridgeAgentId(activeAgentId);
  const scheduleMode = Form.useWatch("_scheduleMode", form);
  const freshThread = Form.useWatch("fresh_thread", form);
  const sessionTarget = Form.useWatch("session_target", form);
  const sessionKeyValue = Form.useWatch("session_key", form) as
    | string
    | null
    | undefined;
  const taskType = Form.useWatch("task_type", form);
  const scriptSource = Form.useWatch("script_source", form);
  const scriptLang = Form.useWatch("script_lang", form);
  const scriptFile = taskType === "script" && scriptSource === "file";
  const promptMax =
    taskType === "script" ? CRON_SCRIPT_MAX_LEN : CRON_PROMPT_MAX_LEN;
  const guardKeys: string[] =
    Form.useWatch("_guard_script_env_keys", form) ?? [];
  const primarySession = Form.useWatch("session_key", form) as
    | string
    | null
    | undefined;

  const [models, setModels] = useState<ModelPickerOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [historyOptions, setHistoryOptions] = useState<
    Array<{ label: string; value: string; sessionKey: string }>
  >([]);
  const [targetSessionOptions, setTargetSessionOptions] = useState<
    Array<{ label: string; value: string }>
  >([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [connectorOptions, setConnectorOptions] = useState<
    Array<{ label: string; value: string }>
  >([]);
  const [connectorsLoading, setConnectorsLoading] = useState(false);
  const [mailOptions, setMailOptions] = useState<
    Array<{ label: string; value: string }>
  >([]);

  const presetOptions = useMemo(
    () =>
      SCHEDULE_PRESETS.map((p) => ({
        value: p.value,
        label: `${t(p.labelKey)} (${p.cron})`,
      })),
    [t],
  );

  const channelSessionKey = (sessionKeyValue ?? "").trim();

  /** Channel sessions the job can deliver to; empty means the Dashboard. */
  const sessionChannelOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const option of historyOptions) {
      if (channelFromSessionKey(option.sessionKey) === "dashboard") continue;
      if (!seen.has(option.sessionKey)) {
        seen.set(option.sessionKey, option.label);
      }
    }
    // A stored key that no visible thread references (for example an explicit
    // dashboard key from the API) still needs a label in the select.
    if (channelSessionKey && !seen.has(channelSessionKey)) {
      const channel = channelFromSessionKey(channelSessionKey);
      const labelKey =
        CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS];
      seen.set(channelSessionKey, labelKey ? t(labelKey) : channel);
    }
    return [
      { value: "", label: t("cronJobs.form.sessionChannelDefault") },
      ...[...seen.entries()].map(([value, label]) => ({ value, label })),
    ];
  }, [channelSessionKey, historyOptions, t]);

  const sessionSelectOptions = useMemo(() => {
    // No channel picked keeps the original "any history" list, so pinning a
    // conversation from another channel still works.
    const history = channelSessionKey
      ? historyOptions.filter(
          (option) => option.sessionKey === channelSessionKey,
        )
      : [...historyOptions];
    if (
      sessionTarget &&
      sessionTarget !== LATEST_SESSION_TARGET &&
      !history.some((option) => option.value === sessionTarget)
    ) {
      history.unshift({
        value: sessionTarget,
        sessionKey: "",
        label: `${t("cronJobs.form.sessionKeyHistory")} · ${sessionTarget.slice(
          -6,
        )}`,
      });
    }
    const latest = {
      value: LATEST_SESSION_TARGET,
      label: t("cronJobs.form.sessionKeyLatest"),
    };
    if (history.length === 0) return [latest];
    return [
      latest,
      { label: t("cronJobs.form.sessionKeyHistory"), options: history },
    ];
  }, [channelSessionKey, historyOptions, sessionTarget, t]);

  useEffect(() => {
    if (!open) return;
    if (editingJob) {
      const matchedPreset = cronToPreset(editingJob.schedule?.cron || "");
      const mode =
        editingJob._scheduleMode === "once" ||
        editingJob._scheduleMode === "agently" ||
        editingJob._scheduleMode === "supervisor"
          ? editingJob._scheduleMode
          : matchedPreset
          ? "preset"
          : "custom";
      form.setFieldsValue({
        ...editingJob,
        model: defaultModelToForm(editingJob.model),
        _scheduleMode: mode,
        _preset: matchedPreset || editingJob._preset || "daily_9am",
        run_at: editingJob.run_at ? dayjs(editingJob.run_at) : undefined,
      });
    } else {
      form.resetFields();
      form.setFieldsValue(buildDefaultFormValues(cronTimezone));
    }
  }, [open, editingJob, cronTimezone, form]);

  useEffect(() => {
    if (!open) return;
    setModelsLoading(true);
    void providerApi
      .listResolvedModels(activeAgentId)
      .then((data) => setModels((data || []) as ModelPickerOption[]))
      .catch(() => setModels([]))
      .finally(() => setModelsLoading(false));
  }, [open, activeAgentId]);

  useEffect(() => {
    if (!open || !activeAgentId) {
      setHistoryOptions([]);
      return;
    }
    setSessionsLoading(true);
    octopThreadsApi
      .list(activeAgentId, 100)
      .then((threads) => {
        const options: Array<{
          label: string;
          value: string;
          sessionKey: string;
        }> = [];
        for (const th of threads || []) {
          if (th.owned === false) continue;
          const title = th.title?.trim();
          if (!title && !(th.last_active > 0)) continue;
          const channel = channelFromSessionKey(th.session_key);
          const labelKey =
            CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS];
          const channelName = labelKey ? t(labelKey) : channel;
          options.push({
            value: th.thread_id,
            sessionKey: th.session_key,
            label: title
              ? `${channelName} · ${title}`
              : `${channelName} · ${th.thread_id.slice(-6)}`,
          });
        }
        setHistoryOptions(options);
      })
      .catch(() => setHistoryOptions([]))
      .finally(() => setSessionsLoading(false));
  }, [open, activeAgentId, t]);

  // A pinned job stores only ``thread:{id}``; resolve and show its channel
  // once the history list knows which session owns that conversation.
  useEffect(() => {
    if (!open || !editingJob) return;
    if (form.getFieldValue("session_key")) return;
    const target = form.getFieldValue("session_target");
    if (!target || target === LATEST_SESSION_TARGET) return;
    const owner = historyOptions.find((option) => option.value === target);
    if (owner) form.setFieldValue("session_key", owner.sessionKey);
  }, [editingJob, form, historyOptions, open]);

  useEffect(() => {
    if (!open || !activeAgentId) {
      setTargetSessionOptions([]);
      return;
    }
    void octopThreadsApi
      .list(activeAgentId, 100)
      .then((threads) => {
        const seen = new Set<string>();
        const options: Array<{ label: string; value: string }> = [];
        for (const th of threads || []) {
          if (!th.session_key || seen.has(th.session_key)) continue;
          seen.add(th.session_key);
          const channel = channelFromSessionKey(th.session_key);
          const labelKey =
            CHANNEL_LABEL_KEYS[channel as keyof typeof CHANNEL_LABEL_KEYS];
          options.push({
            value: th.session_key,
            label: labelKey ? t(labelKey) : channel,
          });
        }
        setTargetSessionOptions(options);
      })
      .catch(() => setTargetSessionOptions([]));
  }, [open, activeAgentId, t]);

  useEffect(() => {
    if (!open) {
      setConnectorOptions([]);
      return;
    }
    setConnectorsLoading(true);
    void connectorsApi
      .listInstances(remote ? activeAgentId : undefined)
      .then((instances) => {
        setMailOptions(
          (instances || [])
            .filter(
              (i) =>
                i.kind === "agently-cli" &&
                i.status === "active" &&
                i.has_credentials &&
                i.usable !== false,
            )
            .map((i) => ({
              value: i.instance_id,
              label: i.display_name || i.instance_id,
            })),
        );
        setConnectorOptions(
          (instances || [])
            .filter(
              (i) =>
                i.status === "active" &&
                i.has_credentials &&
                i.usable !== false,
            )
            .map((i) => ({
              value: i.mcp_server_name,
              label: i.display_name?.trim()
                ? `${i.display_name}${
                    i.shared && i.owner_display_name
                      ? ` · ${i.owner_display_name}`
                      : ""
                  } (${i.mcp_server_name})`
                : i.mcp_server_name,
            })),
        );
      })
      .catch(() => {
        setConnectorOptions([]);
        setMailOptions([]);
      })
      .finally(() => setConnectorsLoading(false));
  }, [open, activeAgentId, remote]);

  const modelOptions = buildModelSelectOptions(
    models,
    t("experts.defaultModelAuto"),
  );

  return (
    <Drawer
      width={520}
      placement="right"
      title={editingJob ? t("cronJobs.editJob") : t("cronJobs.createJob")}
      open={open}
      onClose={onClose}
      destroyOnHidden
    >
      {remote ? (
        <Alert
          type="info"
          showIcon
          message={t("chat.remoteExpert.editBanner")}
          description={t("chat.remoteExpert.editTasks")}
          style={{ marginBottom: 16 }}
        />
      ) : null}
      <Form
        form={form}
        layout="vertical"
        onFinish={(values) => {
          if (
            values._scheduleMode === "supervisor" &&
            !values.guard_script_path
          ) {
            void message.error(t("cronJobs.form.supervisorNeedsScript"));
            return;
          }
          onSubmit(values);
        }}
        initialValues={buildDefaultFormValues(cronTimezone)}
      >
        <SectionHeader
          title={t("cronJobs.form.sectionBasic")}
          description={t("cronJobs.form.sectionBasicDesc")}
        />

        {editingJob?.id && (
          <Form.Item
            name="id"
            label={t("cronJobs.form.id")}
            tooltip={t("cronJobs.form.idTooltip")}
          >
            <Input disabled />
          </Form.Item>
        )}

        <Form.Item
          name="name"
          label={t("cronJobs.form.name")}
          rules={[
            { required: true, message: t("cronJobs.pleaseInputName") },
            {
              max: CRON_NAME_MAX_LEN,
              message: t("cronJobs.form.nameTooLong", {
                max: CRON_NAME_MAX_LEN,
              }),
            },
          ]}
          tooltip={t("cronJobs.form.nameTooltip")}
        >
          <Input
            maxLength={CRON_NAME_MAX_LEN}
            showCount
            placeholder={t("cronJobs.jobNamePlaceholder")}
          />
        </Form.Item>

        <Form.Item
          name="enabled"
          label={t("cronJobs.form.enabled")}
          valuePropName="checked"
          tooltip={t("cronJobs.form.enabledTooltip")}
        >
          <Switch />
        </Form.Item>

        <SectionHeader
          title={t("cronJobs.form.sectionSchedule")}
          description={t("cronJobs.form.sectionScheduleDesc")}
        />

        <Form.Item name={["schedule", "type"]} hidden>
          <Input />
        </Form.Item>

        <Form.Item
          name="_scheduleMode"
          label={t("cronJobs.form.scheduleMode")}
          tooltip={t("cronJobs.form.scheduleModeTooltip")}
        >
          <Select
            onChange={(mode) => {
              if (mode === "once" && !form.getFieldValue("run_at")) {
                form.setFieldValue(
                  "run_at",
                  dayjs(defaultOnceRunAt(cronTimezone)),
                );
              }
            }}
          >
            <Select.Option value="once">
              {t("cronJobs.form.scheduleModeOnce")}
            </Select.Option>
            <Select.Option value="preset">
              {t("cronJobs.form.scheduleModePreset")}
            </Select.Option>
            <Select.Option value="custom">
              {t("cronJobs.form.scheduleModeCustom")}
            </Select.Option>
            {(mailOptions.length > 0 || scheduleMode === "agently") && (
              <Select.Option value="agently">
                {t("cronJobs.form.agentlyNewMail")}
              </Select.Option>
            )}
            <Select.Option value="supervisor">
              {t("cronJobs.form.scheduleModeSupervisor")}
            </Select.Option>
          </Select>
        </Form.Item>

        {scheduleMode === "supervisor" ? (
          <>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={t("cronJobs.form.supervisorHint")}
            />
            <Form.Item
              name={["supervisor", "max_queue"]}
              label={t("cronJobs.form.supervisorQueue")}
              tooltip={t("cronJobs.form.supervisorQueueTooltip")}
            >
              <InputNumber min={1} max={512} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name={["supervisor", "max_batch_events"]}
              label={t("cronJobs.form.supervisorBatchEvents")}
              tooltip={t("cronJobs.form.supervisorBatchEventsTooltip")}
            >
              <InputNumber min={1} max={100} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name={["supervisor", "max_batch_chars"]}
              label={t("cronJobs.form.supervisorBatchChars")}
              tooltip={t("cronJobs.form.supervisorBatchCharsTooltip")}
            >
              <InputNumber
                min={10000}
                max={2000000}
                step={10000}
                style={{ width: "100%" }}
              />
            </Form.Item>
            <Form.Item
              name={["supervisor", "max_event_chars"]}
              label={t("cronJobs.form.supervisorEventChars")}
              tooltip={t("cronJobs.form.supervisorEventCharsTooltip")}
            >
              <InputNumber
                min={1000}
                max={2000000}
                step={10000}
                style={{ width: "100%" }}
              />
            </Form.Item>
          </>
        ) : scheduleMode === "once" ? (
          <Form.Item
            name="run_at"
            label={t("cronJobs.form.onceAt")}
            dependencies={["enabled"]}
            rules={[
              {
                validator: (_, value: Dayjs | undefined) => {
                  if (!value || !dayjs.isDayjs(value)) {
                    return Promise.reject(
                      new Error(t("cronJobs.form.pleaseSelectOnceTime")),
                    );
                  }
                  const enabled = Boolean(form.getFieldValue("enabled"));
                  const text = value.format("YYYY-MM-DDTHH:mm:ss");
                  if (enabled && !isFutureWallClock(text, cronTimezone)) {
                    return Promise.reject(
                      new Error(t("cronJobs.form.onceMustBeFuture")),
                    );
                  }
                  return Promise.resolve();
                },
              },
            ]}
            extra={t("cronJobs.form.onceHint")}
          >
            <DatePicker
              showTime={{ format: "HH:mm" }}
              format="YYYY-MM-DD HH:mm"
              style={{ width: "100%" }}
            />
          </Form.Item>
        ) : scheduleMode === "agently" ? (
          <Form.Item
            name="mail_instance_id"
            label={t("cronJobs.form.agentlyMailbox")}
            rules={[
              {
                required: true,
                message: t("cronJobs.form.agentlySelectMailbox"),
              },
            ]}
            extra={t("cronJobs.form.agentlyHint")}
          >
            <Select options={mailOptions} loading={connectorsLoading} />
          </Form.Item>
        ) : scheduleMode === "preset" ? (
          <Form.Item
            name="_preset"
            label={t("cronJobs.form.preset")}
            rules={[
              { required: true, message: t("cronJobs.pleaseSelectPreset") },
            ]}
            tooltip={t("cronJobs.form.presetTooltip")}
          >
            <Select options={presetOptions} />
          </Form.Item>
        ) : (
          <>
            <Form.Item
              label={t("cronJobs.form.cronQuickPick")}
              tooltip={t("cronJobs.form.cronQuickPickTooltip")}
            >
              <Select
                allowClear
                placeholder={t("cronJobs.form.cronQuickPickPlaceholder")}
                options={presetOptions}
                onChange={(value) => {
                  if (!value) return;
                  const cron = presetToCron(value);
                  if (cron) {
                    form.setFieldValue(["schedule", "cron"], cron);
                  }
                }}
              />
            </Form.Item>
            <Form.Item
              name={["schedule", "cron"]}
              label={t("cronJobs.form.cron")}
              rules={[
                { required: true, message: t("cronJobs.pleaseInputCron") },
              ]}
              tooltip={t("cronJobs.form.cronTooltip")}
              extra={t("cronJobs.form.cronExamples")}
            >
              <Input
                placeholder="0 9 * * *"
                style={{ fontFamily: "monospace" }}
              />
            </Form.Item>
          </>
        )}

        <Form.Item
          name={["schedule", "timezone"]}
          label={t("cronJobs.form.timezone")}
          tooltip={t("cronJobs.form.timezoneTooltip")}
        >
          <Input readOnly disabled />
        </Form.Item>

        <SectionHeader
          title={t("cronJobs.form.sectionTask")}
          description={t("cronJobs.form.sectionTaskDesc")}
        />

        <Form.Item
          name="task_type"
          label={t("cronJobs.form.taskType")}
          tooltip={t("cronJobs.form.taskTypeTooltip")}
          extra={
            scheduleMode === "supervisor" ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t("cronJobs.form.supervisorTaskTypeHint")}
              </Text>
            ) : undefined
          }
          rules={[
            { required: true, message: t("cronJobs.pleaseSelectTaskType") },
          ]}
        >
          <Select>
            <Select.Option value="agent">
              {t("cronJobs.form.taskTypeAgent")}
            </Select.Option>
            <Select.Option value="text">
              {t("cronJobs.form.taskTypeText")}
            </Select.Option>
            <Select.Option value="script">
              {t("cronJobs.form.taskTypeScript")}
            </Select.Option>
          </Select>
        </Form.Item>

        {taskType === "agent" ? (
          <Form.Item
            name="allow_all"
            label={t("cronJobs.form.allowAll")}
            valuePropName="checked"
            tooltip={t("cronJobs.form.allowAllTooltip")}
          >
            <Switch />
          </Form.Item>
        ) : null}

        {taskType === "script" ? (
          <>
            <Form.Item
              name="script_lang"
              label={t("cronJobs.form.scriptLang")}
              rules={[
                {
                  required: true,
                  message: t("cronJobs.form.scriptLangRequired"),
                },
              ]}
            >
              <Select>
                <Select.Option value="python">
                  {t("cronJobs.form.scriptLangPython")}
                </Select.Option>
                <Select.Option value="bash">
                  {t("cronJobs.form.scriptLangBash")}
                </Select.Option>
                <Select.Option value="powershell">
                  {t("cronJobs.form.scriptLangPowershell")}
                </Select.Option>
              </Select>
            </Form.Item>
            <Form.Item
              name="script_source"
              label={t("cronJobs.form.scriptSource")}
              initialValue="inline"
            >
              <Select>
                <Select.Option value="inline">
                  {t("cronJobs.form.scriptSourceInline")}
                </Select.Option>
                <Select.Option value="file">
                  {t("cronJobs.form.scriptSourceFile")}
                </Select.Option>
              </Select>
            </Form.Item>
            {scriptFile ? (
              <Form.Item
                name="script_path"
                label={t("cronJobs.form.scriptPath")}
                tooltip={t("cronJobs.form.scriptPathTooltip")}
                rules={[
                  {
                    required: true,
                    message: t("cronJobs.form.scriptPathRequired"),
                  },
                ]}
              >
                <ScriptPathSelect
                  agentId={activeAgentId}
                  lang={scriptLang || "python"}
                />
              </Form.Item>
            ) : null}
          </>
        ) : null}

        <Form.Item
          name="prompt"
          hidden={scriptFile}
          label={
            taskType === "script"
              ? t("cronJobs.form.scriptBody")
              : t("cronJobs.form.agentPrompt")
          }
          rules={
            scriptFile
              ? []
              : [
                  {
                    required: true,
                    message:
                      taskType === "script"
                        ? t("cronJobs.form.scriptBodyRequired")
                        : t("cronJobs.form.agentPromptRequired"),
                  },
                  {
                    max: promptMax,
                    message: t(
                      taskType === "script"
                        ? "cronJobs.form.scriptBodyTooLong"
                        : "cronJobs.form.agentPromptTooLong",
                      { max: promptMax },
                    ),
                  },
                ]
          }
          tooltip={
            taskType === "script"
              ? t("cronJobs.form.scriptBodyTooltip")
              : t("cronJobs.form.agentPromptTooltip")
          }
        >
          <Input.TextArea
            rows={taskType === "script" ? 10 : 4}
            maxLength={promptMax}
            showCount
            placeholder={t("cronJobs.form.agentPromptPlaceholder")}
          />
        </Form.Item>

        {taskType !== "script" ? (
          <>
            <Form.Item
              name="model"
              label={t("cronJobs.form.model")}
              tooltip={t("cronJobs.form.modelTooltip")}
              initialValue={MODEL_AUTO_VALUE}
            >
              <Select
                showSearch
                loading={modelsLoading}
                options={modelOptions}
                filterOption={(input, option) =>
                  (option?.label?.toString() || "")
                    .toLowerCase()
                    .includes(input.toLowerCase())
                }
              />
            </Form.Item>

            <Form.Item
              name="mcp_servers"
              label={t("cronJobs.form.connectors")}
              tooltip={t("cronJobs.form.connectorsTooltip")}
              extra={t("cronJobs.form.connectorsHint")}
            >
              <Select
                mode="multiple"
                allowClear
                showSearch
                loading={connectorsLoading}
                placeholder={t("cronJobs.form.connectorsPlaceholder")}
                options={connectorOptions}
                optionFilterProp="label"
              />
            </Form.Item>
          </>
        ) : null}

        {taskType !== "script" ? (
          <>
            <SectionHeader
              title={
                scheduleMode === "supervisor"
                  ? t("cronJobs.form.scheduleModeSupervisor")
                  : t("cronJobs.form.sectionScript")
              }
              description={
                scheduleMode === "supervisor"
                  ? t("cronJobs.form.supervisorProgramDesc")
                  : t("cronJobs.form.sectionScriptDesc")
              }
            />

            {scheduleMode !== "supervisor" && (
              <Collapse
                size="small"
                ghost
                style={{ marginBottom: 12 }}
                items={[
                  {
                    key: "script-help",
                    label: (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {t("cronJobs.form.scriptHelpTitle")}
                      </Text>
                    ),
                    children: (
                      <div>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {t("cronJobs.form.scriptHelpInput")}
                        </Text>
                        <pre style={SCRIPT_CODE_STYLE}>
                          {SCRIPT_STDIN_SAMPLE}
                        </pre>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {t("cronJobs.form.scriptHelpOutput")}
                        </Text>
                        <pre style={SCRIPT_CODE_STYLE}>
                          {SCRIPT_DECISION_SAMPLE}
                        </pre>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {t("cronJobs.form.scriptHelpFailure")}
                        </Text>
                        <pre style={SCRIPT_CODE_STYLE}>{SCRIPT_PY_SAMPLE}</pre>
                      </div>
                    ),
                  },
                ]}
              />
            )}

            <Form.Item
              name="guard_script_path"
              label={t("cronJobs.form.guardScriptPath")}
              tooltip={t("cronJobs.form.guardScriptPathTooltip")}
              extra={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {t("cronJobs.form.scriptPathHint")}
                </Text>
              }
            >
              <Input placeholder="skills/mail/scripts/poll.sh" allowClear />
            </Form.Item>

            <Form.Item
              name="guard_script_args"
              label={t("cronJobs.form.scriptArgs")}
            >
              <Select
                mode="tags"
                allowClear
                placeholder="--agent test-agent"
                tokenSeparators={["\n"]}
              />
            </Form.Item>

            {scheduleMode !== "supervisor" && (
              <Form.Item
                name="guard_script_text_chars"
                label={t("cronJobs.form.scriptTextChars")}
                tooltip={t("cronJobs.form.scriptTextCharsTooltip")}
              >
                <InputNumber
                  min={1000}
                  max={2000000}
                  step={10000}
                  style={{ width: 180 }}
                  addonAfter={t("cronJobs.form.scriptTextCharsSuffix")}
                />
              </Form.Item>
            )}

            {scheduleMode !== "supervisor" && (
              <Form.Item
                name="guard_script_timeout"
                label={t("cronJobs.form.scriptTimeout")}
              >
                <InputNumber
                  min={1}
                  max={600}
                  style={{ width: 180 }}
                  addonAfter={t("cronJobs.form.scriptTimeoutSuffix")}
                />
              </Form.Item>
            )}

            <Form.Item
              name="guard_script_env_text"
              label={t("cronJobs.form.scriptEnv")}
              tooltip={t("cronJobs.form.scriptEnvTooltip")}
              extra={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {guardKeys.length > 0
                    ? t("cronJobs.form.scriptEnvConfigured", {
                        keys: guardKeys.join(", "),
                      })
                    : t("cronJobs.form.scriptEnvHint")}
                </Text>
              }
              rules={[
                {
                  validator: (_, value: string | undefined) => {
                    const bad = (value ?? "")
                      .split("\n")
                      .map((line) => line.trim())
                      .find(
                        (line) =>
                          line && !line.startsWith("#") && !line.includes("="),
                      );
                    return bad
                      ? Promise.reject(t("cronJobs.form.scriptEnvInvalid"))
                      : Promise.resolve();
                  },
                },
              ]}
            >
              <Input.TextArea
                rows={3}
                placeholder={t("cronJobs.form.scriptEnvPlaceholder")}
              />
            </Form.Item>
          </>
        ) : null}

        <Form.Item
          name="fresh_thread"
          label={t("cronJobs.form.freshThread")}
          valuePropName="checked"
          tooltip={t("cronJobs.form.freshThreadTooltip")}
        >
          <Switch />
        </Form.Item>

        {!freshThread && (
          <>
            <SectionHeader
              title={t("cronJobs.form.sectionRouting")}
              description={t("cronJobs.form.sectionRoutingDesc")}
            />

            <Form.Item
              name="session_key"
              label={t("cronJobs.form.sessionChannel")}
              tooltip={t("cronJobs.form.sessionChannelTooltip")}
              extra={t("cronJobs.form.sessionChannelHint")}
            >
              <Select
                showSearch
                allowClear
                loading={sessionsLoading}
                options={sessionChannelOptions}
                optionFilterProp="label"
                placeholder={t("cronJobs.form.sessionChannelDefault")}
                onChange={(value: string | undefined) => {
                  const target = form.getFieldValue("session_target");
                  if (!target || target === LATEST_SESSION_TARGET) return;
                  // Keep the pin only while it belongs to the chosen channel.
                  const owner = historyOptions.find(
                    (option) => option.value === target,
                  )?.sessionKey;
                  if (owner !== undefined && owner !== (value ?? "")) {
                    form.setFieldValue("session_target", LATEST_SESSION_TARGET);
                  }
                }}
              />
            </Form.Item>

            <Form.Item
              name="session_target"
              label={t("cronJobs.form.sessionKey")}
              tooltip={t("cronJobs.form.sessionKeyTooltip")}
              initialValue={LATEST_SESSION_TARGET}
              extra={t("cronJobs.form.sessionKeyDefault")}
            >
              <Select
                showSearch
                loading={sessionsLoading}
                options={sessionSelectOptions}
                optionFilterProp="label"
              />
            </Form.Item>
          </>
        )}

        <Form.Item
          name="extra_session_keys"
          label={t("cronJobs.form.extraTargets")}
          tooltip={t("cronJobs.form.extraTargetsTooltip")}
          extra={
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("cronJobs.form.extraTargetsHint")}
            </Text>
          }
        >
          <Select
            mode="multiple"
            allowClear
            showSearch
            loading={sessionsLoading}
            placeholder={t("cronJobs.form.extraTargetsPlaceholder")}
            options={targetSessionOptions.filter(
              (option) => option.value !== primarySession,
            )}
            optionFilterProp="label"
          />
        </Form.Item>

        <Form.Item>
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 8,
              marginTop: 16,
            }}
          >
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="primary" htmlType="submit">
              {t("common.save")}
            </Button>
          </div>
        </Form.Item>
      </Form>
    </Drawer>
  );
}
