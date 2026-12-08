import SectionIcon from "./shared/SectionIcon";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Form,
  InputNumber,
  Select,
  Spin,
  Switch,
  TimePicker,
} from "@/ui";
import { Heart, ChevronDown, ChevronUp, NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";
import dayjs, { type Dayjs } from "dayjs";
import api from "../../../api";
import { providerApi } from "../../../api/modules/provider";
import {
  buildModelSelectOptions,
  defaultModelFromForm,
  defaultModelToForm,
  modelOptionValue,
  modelRefLabel,
} from "../../../utils/modelOptions";
import type { ProactiveCareConfig, ResolvedModel } from "../../../api/types";
import { message } from "@/utils/message";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import { memorySettingsStyles as settings } from "./memorySettingsStyles";

const styles = {
  switchRow: "flex items-center gap-3",
  actions: "flex items-center gap-3",
  careHeader:
    "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-2 max-[575px]:grid-cols-[minmax(0,1fr)_auto] [&>:first-child]:max-[575px]:row-span-2 [&_.switchRow]:col-start-3 [&_.switchRow]:max-[575px]:col-start-2 [&_.switchRow]:max-[575px]:justify-self-end [&_.diaryButton]:max-[575px]:col-start-2 [&_.diaryButton]:max-[575px]:justify-self-end",
  diaryButton: "",
  modelSummary: "min-w-0 [overflow-wrap:anywhere]",
  scheduleButton: "px-0",
  scheduleSummary:
    "flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--mem-muted)]",
  schedule: "mt-3 border-t border-[var(--fn-border-primary)] pt-4",
  timeRangeRow: "grid grid-cols-2 gap-3",
  timeRangeItem: "mb-3",
  generationHint:
    "-mt-3 mb-4 text-[13px] leading-normal text-[var(--mem-muted)]",
};

type Schedule = {
  active_hours_start: Dayjs;
  active_hours_end: Dayjs;
  min_interval_hours: number;
  max_interval_hours: number;
  model_ref: string;
  reasoning_effort: string;
  generation_timeout_seconds: number;
};

function scheduleFields(config: ProactiveCareConfig): Schedule {
  return {
    active_hours_start: dayjs("2000-01-01T" + config.active_hours_start),
    active_hours_end: dayjs("2000-01-01T" + config.active_hours_end),
    min_interval_hours: config.min_interval_hours,
    max_interval_hours: config.max_interval_hours,
    model_ref: defaultModelToForm(config.model_ref),
    reasoning_effort: config.reasoning_effort ?? "auto",
    generation_timeout_seconds: config.generation_timeout_seconds ?? 30,
  };
}

export default function ProactiveConfig({
  agentId,
  showSchedule,
  onOpenDiary,
  modelRevision = 0,
}: {
  agentId: string;
  showSchedule: boolean;
  onOpenDiary?: () => void;
  modelRevision?: number;
}) {
  const { t } = useTranslation();
  const [form] = Form.useForm<Schedule>();
  const [config, setConfig] = useState<ProactiveCareConfig>();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"switch" | "schedule" | null>(null);
  const [expanded, setExpanded] = useState(showSchedule);
  const gate = useMemoryRequestGate(agentId);
  const [models, setModels] = useState<ResolvedModel[] | null>();
  const selectedRef = Form.useWatch("model_ref", form) ?? config?.model_ref;
  const inherited = config?.default_model_ref;
  const savedModel = config?.model_ref || inherited;
  const effort =
    Form.useWatch("reasoning_effort", form) ?? config?.reasoning_effort;
  const reasoning = models?.find(
    (model) => modelOptionValue(model) === (selectedRef || inherited),
  )?.reasoning_config;
  const unsupportedEffort =
    models &&
    effort &&
    effort !== "auto" &&
    !(effort === "disabled"
      ? reasoning?.toggle
      : reasoning?.efforts.includes(effort));

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    setModels(undefined);
    providerApi.listResolvedModels(agentId).then(
      (choices) => {
        if (!cancelled) setModels(choices);
      },
      () => {
        if (!cancelled) setModels(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentId, expanded]);

  const loadFailed = t("proactiveConfig.loadFailed");
  // A saved memory default can change available efforts. Keep unsaved schedule edits.
  useEffect(() => {
    if (!modelRevision) return;
    let cancelled = false;
    api.getProactiveCareConfig(agentId).then(
      (data) => {
        if (!cancelled)
          setConfig((prev) =>
            prev && prev.default_model_ref !== data.default_model_ref
              ? { ...prev, default_model_ref: data.default_model_ref }
              : prev,
          );
      },
      () => {
        if (!cancelled) message.error(loadFailed);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentId, modelRevision, loadFailed]);

  useEffect(() => {
    setExpanded(showSchedule);
  }, [showSchedule]);

  const load = useCallback(async () => {
    const current = gate.begin();
    if (!current) return;
    setError(null);
    setSaving(null);
    setConfig(undefined);
    try {
      const data = await api.getProactiveCareConfig(agentId);
      if (current()) setConfig(data);
    } catch (err) {
      if (current()) setError(err instanceof Error ? err.message : "");
    }
  }, [agentId, gate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(
    next: ProactiveCareConfig,
    action: "switch" | "schedule",
  ) {
    if (saving) return;
    const current = gate.begin();
    if (!current) return;
    setSaving(action);
    try {
      const { default_model_ref: _inherited, ...payload } = next;
      const saved = await api.updateProactiveCareConfig(agentId, payload);
      if (current()) {
        setConfig(saved);
        if (action === "schedule") form.setFieldsValue(scheduleFields(saved));
        message.success(t("proactiveConfig.saveSuccess"));
      }
    } catch (err) {
      if (current())
        message.error(
          err instanceof Error ? err.message : t("proactiveConfig.saveFailed"),
        );
    } finally {
      if (current()) setSaving(null);
    }
  }

  function saveSchedule(values: Schedule) {
    if (!config) return;
    const start = values.active_hours_start.format("HH:mm");
    const end = values.active_hours_end.format("HH:mm");
    if (start === end) {
      form.setFields([
        {
          name: "active_hours_end",
          errors: [t("proactiveConfig.timeRangeError")],
        },
      ]);
      return;
    }
    return save(
      {
        ...config,
        active_hours_start: start,
        active_hours_end: end,
        min_interval_hours: values.min_interval_hours,
        max_interval_hours: values.max_interval_hours,
        model_ref: defaultModelFromForm(values.model_ref),
        reasoning_effort: unsupportedEffort ? "auto" : values.reasoning_effort,
        generation_timeout_seconds: values.generation_timeout_seconds,
      },
      "schedule",
    );
  }

  return (
    <Card className={settings.settingCard}>
      <div className={styles.careHeader}>
        <div className={settings.settingIdentity}>
          <SectionIcon icon={Heart} />
          <div>
            <h3 className={settings.settingTitle}>
              {t("memory.tabs.proactive")}
            </h3>
            <div className={settings.settingDescription}>
              {t("memory.care.when")}
            </div>
          </div>
        </div>
        {onOpenDiary && (
          <Button
            size="small"
            className={styles.diaryButton}
            icon={<NotebookPen size={14} aria-hidden />}
            aria-haspopup="dialog"
            onClick={onOpenDiary}
          >
            {t("memory.tabs.episodes", "情绪日记")}
          </Button>
        )}
        <div className={styles.switchRow}>
          {config ? (
            <>
              <span aria-live="polite">
                {config.enabled
                  ? t("memory.settings.enabled")
                  : t("memory.settings.disabled")}
              </span>
              <Switch
                aria-label={t("proactiveConfig.enabled")}
                checked={config.enabled}
                disabled={!!saving}
                loading={saving === "switch"}
                onChange={(enabled) =>
                  void save({ ...config, enabled }, "switch")
                }
              />
            </>
          ) : (
            error === null && <Spin size="small" />
          )}
        </div>
      </div>
      <div className={styles.scheduleSummary}>
        {config && (
          <span>
            {t("memory.care.window")}{" "}
            <bdi>
              {config.active_hours_start} – {config.active_hours_end}
            </bdi>
          </span>
        )}
        {config && !expanded && (
          <span className={styles.modelSummary}>
            {config.model_ref
              ? t("proactiveConfig.customModel")
              : t("proactiveConfig.followMemory")}
            {savedModel ? (
              <bdi>{modelRefLabel(savedModel, models)}</bdi>
            ) : inherited === null ? (
              <bdi>{t("proactiveConfig.noAvailableModel")}</bdi>
            ) : null}
          </span>
        )}
        <Button
          type="link"
          className={styles.scheduleButton}
          disabled={!config}
          aria-controls="care-schedule-fields"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t("proactiveConfig.schedule")}
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </Button>
      </div>
      {error !== null && (
        <Alert
          type="error"
          message={error || t("proactiveConfig.loadFailed")}
          action={
            <Button size="small" onClick={load}>
              {t("environments.retry")}
            </Button>
          }
        />
      )}
      {config && (
        <div
          id="care-schedule-fields"
          hidden={!expanded}
          className={styles.schedule}
        >
          <Form
            form={form}
            initialValues={scheduleFields(config)}
            layout="vertical"
            disabled={!!saving}
            onFinish={saveSchedule}
          >
            {/* ── Active hours ── */}
            <div className={styles.timeRangeRow}>
              <Form.Item
                label={t("proactiveConfig.activeHoursStart", "关心时段 · 开始")}
                name="active_hours_start"
                className={styles.timeRangeItem}
                rules={[
                  {
                    required: true,
                    message: t(
                      "proactiveConfig.activeHoursStartRequired",
                      "请选择开始时间",
                    ),
                  },
                ]}
              >
                <TimePicker
                  format="HH:mm"
                  style={{ width: "100%" }}
                  needConfirm={false}
                />
              </Form.Item>
              <Form.Item
                label={t("proactiveConfig.activeHoursEnd", "关心时段 · 结束")}
                name="active_hours_end"
                className={styles.timeRangeItem}
                rules={[
                  {
                    required: true,
                    message: t(
                      "proactiveConfig.activeHoursEndRequired",
                      "请选择结束时间",
                    ),
                  },
                ]}
              >
                <TimePicker
                  format="HH:mm"
                  style={{ width: "100%" }}
                  needConfirm={false}
                />
              </Form.Item>
            </div>

            {/* ── Push interval ── */}
            <div className={styles.timeRangeRow}>
              <Form.Item
                label={t(
                  "proactiveConfig.minIntervalHours",
                  "最短间隔（小时）",
                )}
                name="min_interval_hours"
                dependencies={["max_interval_hours"]}
                className={styles.timeRangeItem}
                rules={[
                  {
                    required: true,
                    message: t(
                      "proactiveConfig.minIntervalRequired",
                      "请输入最小间隔",
                    ),
                  },
                  {
                    type: "number",
                    min: 1,
                    message: t(
                      "proactiveConfig.minIntervalMin",
                      "最小间隔不能小于 1 小时",
                    ),
                  },
                  {
                    validator: (_, value) => {
                      const max = form.getFieldValue("max_interval_hours");
                      if (value != null && max != null && value > max) {
                        return Promise.reject(
                          t(
                            "proactiveConfig.intervalOrderError",
                            "最短间隔不能大于最长间隔",
                          ),
                        );
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <InputNumber min={1} precision={0} style={{ width: "100%" }} />
              </Form.Item>
              <Form.Item
                label={t(
                  "proactiveConfig.maxIntervalHours",
                  "最长间隔（小时）",
                )}
                name="max_interval_hours"
                dependencies={["min_interval_hours"]}
                className={styles.timeRangeItem}
                rules={[
                  {
                    required: true,
                    message: t(
                      "proactiveConfig.maxIntervalRequired",
                      "请输入最大间隔",
                    ),
                  },
                  {
                    validator: (_, value) => {
                      const min = form.getFieldValue("min_interval_hours");
                      if (value != null && min != null && value < min) {
                        return Promise.reject(
                          t(
                            "proactiveConfig.intervalOrderError",
                            "最长间隔不能小于最短间隔",
                          ),
                        );
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <InputNumber min={1} precision={0} style={{ width: "100%" }} />
              </Form.Item>
            </div>

            <Form.Item
              name="model_ref"
              label={t("proactiveConfig.generationModel")}
              extra={
                models === null
                  ? t("proactiveConfig.modelsUnavailable")
                  : selectedRef
                  ? t("proactiveConfig.customModelHint")
                  : inherited === null
                  ? t("proactiveConfig.noAvailableModel")
                  : t("proactiveConfig.modelHint")
              }
            >
              <Select
                loading={models === undefined}
                showSearch
                optionFilterProp="label"
                disabled={!!saving || !models}
                options={buildModelSelectOptions(
                  models ?? [],
                  inherited
                    ? t("proactiveConfig.followMemoryModel", {
                        model: modelRefLabel(inherited, models),
                      })
                    : t("proactiveConfig.followMemory"),
                )}
                onChange={() => form.setFieldValue("reasoning_effort", "auto")}
              />
            </Form.Item>
            <div className={styles.timeRangeRow}>
              <Form.Item
                name="reasoning_effort"
                label={t("proactiveConfig.reasoningEffort")}
                extra={
                  unsupportedEffort
                    ? t("proactiveConfig.unsupportedEffort")
                    : undefined
                }
              >
                <Select
                  disabled={
                    !!saving ||
                    !models ||
                    (!unsupportedEffort &&
                      !reasoning?.toggle &&
                      !reasoning?.efforts?.length)
                  }
                  options={[
                    { value: "auto", label: t("proactiveConfig.modelDefault") },
                    ...(unsupportedEffort
                      ? [
                          {
                            value: effort,
                            label: t("proactiveConfig.modelDefault"),
                            disabled: true,
                          },
                        ]
                      : []),
                    ...(reasoning?.toggle
                      ? [
                          {
                            value: "disabled",
                            label: t("proactiveConfig.disableThinking"),
                          },
                        ]
                      : []),
                    ...(reasoning?.efforts ?? []).map((value) => ({
                      value,
                      label: value,
                    })),
                  ]}
                />
              </Form.Item>
              <Form.Item
                name="generation_timeout_seconds"
                label={t("proactiveConfig.generationTimeout")}
                rules={[
                  {
                    required: true,
                    type: "integer",
                    min: 1,
                    max: 3600,
                    message: t("proactiveConfig.timeoutRange"),
                  },
                ]}
              >
                <InputNumber
                  min={1}
                  max={3600}
                  precision={0}
                  style={{ width: "100%" }}
                />
              </Form.Item>
            </div>
            <p className={styles.generationHint}>
              {t("proactiveConfig.timeoutHint")}
            </p>
            <div className={styles.actions}>
              <Button
                type="primary"
                htmlType="submit"
                loading={saving === "schedule"}
              >
                {t("common.save", "保存")}
              </Button>
              <Button onClick={() => form.resetFields()}>
                {t("common.reset")}
              </Button>
            </div>
          </Form>
        </div>
      )}
    </Card>
  );
}
