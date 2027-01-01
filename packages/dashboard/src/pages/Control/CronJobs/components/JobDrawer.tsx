import { useEffect, useMemo, useState } from "react";
import {
  Form,
  Input,
  Select,
  Switch,
  Button,
  Divider,
  Typography,
  Alert,
  DatePicker,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  type FormInstance,
} from "@octop/ui";
import dayjs, { type Dayjs } from "dayjs";
import { useTranslation } from "react-i18next";
import { providerApi } from "@/api/modules/provider";
import { connectorsApi } from "@/api/modules/connectors";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import { isBridgeAgentId } from "@/utils/remoteExpert";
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
import { CHANNEL_LABEL_KEYS } from "@/constants/channels";
import ExpertComposerDefaultsFields from "@/components/ExpertComposerDefaultsFields";
import { LATEST_SESSION_TARGET, channelFromSessionKey } from "../cronDisplay";
import { defaultOnceRunAt, isFutureWallClock } from "../onceSchedule";
import type { CronJobFormValues } from "../useCronJobs";
import {
  buildModelSelectOptions,
  defaultModelToForm,
  MODEL_AUTO_VALUE,
  type ModelPickerOption,
} from "@/utils/modelOptions";
const { Text } = Typography;

interface JobDrawerProps {
  open: boolean;
  editingJob: CronJobFormValues | null;
  activeAgentId: string | null;
  scriptSupported?: boolean;
  cronTimezone: string;
  form: FormInstance<CronJobFormValues>;
  onClose: () => void;
  onSubmit: (values: CronJobFormValues) => void;
}

const fieldHintStyle = {
  fontSize: 12,
  lineHeight: 1.5,
  color: "var(--fn-text-tertiary)",
} as const;

function FieldHint({ children }: { children: string }) {
  return <span style={fieldHintStyle}>{children}</span>;
}

function SectionHeader({
  title,
  description,
  first = false,
}: {
  title: string;
  description?: string;
  first?: boolean;
}) {
  return (
    <div className="mb-2">
      <Divider
        orientation="left"
        style={{
          marginTop: first ? 0 : undefined,
          marginBottom: 4,
          fontSize: 14,
          fontWeight: 600,
        }}
      >
        {title}
      </Divider>
      {description && (
        <Text
          style={{
            fontSize: 12,
            lineHeight: 1.5,
            display: "block",
            marginBottom: 0,
            color: "var(--muted-foreground)",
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
  scriptSupported = true,
  cronTimezone,
  form,
  onClose,
  onSubmit,
}: JobDrawerProps) {
  const { t } = useTranslation();
  const remote = isBridgeAgentId(activeAgentId);
  const scheduleMode = Form.useWatch("_scheduleMode", form);
  const freshThread = Form.useWatch("fresh_thread", form);
  const refresh = editingJob?.session_key?.startsWith("artifact:");
  const sessionTarget = Form.useWatch("session_target", form);
  const taskType = Form.useWatch("task_type", form);
  const scriptSource = Form.useWatch("script_source", form);
  const scriptLang = Form.useWatch("script_lang", form);
  const scriptFile = taskType === "script" && scriptSource === "file";
  const promptMax =
    taskType === "script" ? CRON_SCRIPT_MAX_LEN : CRON_PROMPT_MAX_LEN;

  const [models, setModels] = useState<ModelPickerOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [historyOptions, setHistoryOptions] = useState<
    Array<{ label: string; value: string }>
  >([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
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

  const sessionSelectOptions = useMemo(() => {
    const history = [...historyOptions];
    if (
      sessionTarget &&
      sessionTarget !== LATEST_SESSION_TARGET &&
      !history.some((option) => option.value === sessionTarget)
    ) {
      history.unshift({
        value: sessionTarget,
        label: `${t("cronJobs.form.sessionKeyHistory")} · ${sessionTarget.slice(-6)}`,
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
  }, [historyOptions, sessionTarget, t]);

  useEffect(() => {
    if (!open) return;
    if (editingJob) {
      const matchedPreset = cronToPreset(editingJob.schedule?.cron || "");
      const mode =
        editingJob._scheduleMode === "once" ||
        editingJob._scheduleMode === "agently"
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
        const options: Array<{ label: string; value: string }> = [];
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

  useEffect(() => {
    if (!open) {
      setMailOptions([]);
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
      })
      .catch(() => {
        setMailOptions([]);
      })
      .finally(() => setConnectorsLoading(false));
  }, [open, activeAgentId, remote]);

  const modelOptions = buildModelSelectOptions(
    models,
    t("experts.defaultModelAuto"),
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="gap-0 sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {editingJob ? t("cronJobs.editJob") : t("cronJobs.createJob")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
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
            className="gap-4"
            onFinish={onSubmit}
            initialValues={buildDefaultFormValues(cronTimezone)}
          >
            <SectionHeader
              first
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

            {/* Register the original channel key so form submission retains it on edit. */}
            <Form.Item name="session_key" hidden>
              <Input />
            </Form.Item>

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
              </Select>
            </Form.Item>

            {scheduleMode === "once" ? (
              <Form.Item
                name="run_at"
                label={t("cronJobs.form.onceAt")}
                dependencies={["enabled"]}
                rules={[
                  {
                    required: true,
                    message: t("cronJobs.form.pleaseSelectOnceTime"),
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
                extra={<FieldHint>{t("cronJobs.form.onceHint")}</FieldHint>}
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
                extra={<FieldHint>{t("cronJobs.form.agentlyHint")}</FieldHint>}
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
                  extra={
                    <FieldHint>{t("cronJobs.form.cronExamples")}</FieldHint>
                  }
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
              rules={[
                { required: true, message: t("cronJobs.pleaseSelectTaskType") },
              ]}
            >
              <Select disabled={refresh}>
                <Select.Option value="agent">
                  {t("cronJobs.form.taskTypeAgent")}
                </Select.Option>
                <Select.Option value="text">
                  {t("cronJobs.form.taskTypeText")}
                </Select.Option>
                <Select.Option value="script" disabled={!scriptSupported}>
                  {t("cronJobs.form.taskTypeScript")}
                </Select.Option>
              </Select>
            </Form.Item>

            {!scriptSupported && taskType === "script" ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 16 }}
                message={t("cronJobs.form.scriptBackendUnsupported")}
              />
            ) : null}

            {taskType === "agent" ? (
              <Form.Item
                name="allow_all"
                label={t("cronJobs.form.allowAll")}
                valuePropName="checked"
                tooltip={t("cronJobs.form.allowAllTooltip")}
              >
                <Switch disabled={refresh} />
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

                <ExpertComposerDefaultsFields
                  agentId={remote ? activeAgentId : undefined}
                  knowledgeTooltip={t("cronJobs.form.knowledgeBasesTooltip")}
                  connectorsTooltip={t("cronJobs.form.connectorsTooltip")}
                />
              </>
            ) : null}

            <Form.Item
              name="fresh_thread"
              label={t("cronJobs.form.freshThread")}
              valuePropName="checked"
              tooltip={t("cronJobs.form.freshThreadTooltip")}
            >
              <Switch disabled={refresh} />
            </Form.Item>

            {!freshThread && (
              <>
                <SectionHeader
                  title={t("cronJobs.form.sectionRouting")}
                  description={t("cronJobs.form.sectionRoutingDesc")}
                />

                <Form.Item
                  name="session_target"
                  label={t("cronJobs.form.sessionKey")}
                  tooltip={t("cronJobs.form.sessionKeyTooltip")}
                  initialValue={LATEST_SESSION_TARGET}
                  extra={
                    <FieldHint>
                      {t(
                        refresh
                          ? "genui.refreshConsent"
                          : "cronJobs.form.sessionKeyDefault",
                      )}
                    </FieldHint>
                  }
                >
                  <Select
                    disabled={refresh}
                    showSearch
                    loading={sessionsLoading}
                    options={sessionSelectOptions}
                    optionFilterProp="label"
                  />
                </Form.Item>
              </>
            )}
          </Form>
        </div>
        <div className="shrink-0 border-t border-border px-4 pt-2 pb-2.5">
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="primary" onClick={() => form.submit()}>
              {t("common.save")}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
