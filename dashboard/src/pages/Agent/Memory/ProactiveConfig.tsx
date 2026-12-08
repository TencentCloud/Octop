import SectionIcon from "./shared/SectionIcon";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Form,
  InputNumber,
  Spin,
  Switch,
  TimePicker,
} from "antd";
import { Heart, ChevronDown, ChevronUp, NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";
import dayjs, { type Dayjs } from "dayjs";
import api from "../../../api";
import type { ProactiveCareConfig } from "../../../api/types";
import { message } from "@/utils/antdMessage";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import styles from "./ProactiveConfig.module.less";
import settings from "./MemorySettings.module.less";

type Schedule = {
  active_hours_start: Dayjs;
  active_hours_end: Dayjs;
  min_interval_hours: number;
  max_interval_hours: number;
};

function scheduleFields(config: ProactiveCareConfig): Schedule {
  return {
    active_hours_start: dayjs("2000-01-01T" + config.active_hours_start),
    active_hours_end: dayjs("2000-01-01T" + config.active_hours_end),
    min_interval_hours: config.min_interval_hours,
    max_interval_hours: config.max_interval_hours,
  };
}

export default function ProactiveConfig({
  agentId,
  showSchedule,
  onOpenDiary,
}: {
  agentId: string;
  showSchedule: boolean;
  onOpenDiary?: () => void;
}) {
  const { t } = useTranslation();
  const [form] = Form.useForm<Schedule>();
  const [config, setConfig] = useState<ProactiveCareConfig>();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"switch" | "schedule" | null>(null);
  const [expanded, setExpanded] = useState(showSchedule);
  const gate = useMemoryRequestGate(agentId);

  useEffect(() => {
    setExpanded(showSchedule);
  }, [showSchedule]);

  const load = useCallback(async () => {
    const current = gate.begin();
    if (!current) return;
    setError(null);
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
      const saved = await api.updateProactiveCareConfig(agentId, next);
      if (current()) {
        setConfig(saved);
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
