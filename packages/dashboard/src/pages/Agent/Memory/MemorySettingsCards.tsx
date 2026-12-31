import { useContext, type ReactNode } from "react";
import {
  ManagedMemoryContext,
  managedMemoryDescription,
} from "./shared/managedMemory";
import {
  Alert,
  Button,
  Card,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Typography,
  cn as cx,
} from "@octop/ui";
import { Cpu, Database, ScrollText, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  ExtractTriggerMode,
  GlobalMemoryDefaults,
  MemoryOverrideMode,
} from "@/api/modules/memoryDashboard";
import {
  MODEL_AUTO_VALUE,
  buildModelSelectOptions,
  defaultModelToForm,
  type ModelPickerOption,
} from "@/utils/modelOptions";
import { memorySettingsStyles as styles } from "./memorySettingsStyles";
import MemoryRuleField from "./shared/MemoryRuleField";
import SectionIcon from "./shared/SectionIcon";
import {
  MIN_IDLE_MINUTES,
  MIN_INTERVAL_HOURS,
  type SettingsDraft,
} from "./memorySettingsModel";

export function MemorySettingsCards({
  draft,
  savedDraft,
  setField,
  globalDefaultsEntry,
  globalDefaults,
  modelsLoading,
  models,
  supportedCallOptions,
}: {
  draft: SettingsDraft;
  savedDraft: SettingsDraft;
  setField: <K extends keyof SettingsDraft>(
    field: K,
    value: SettingsDraft[K],
  ) => void;
  globalDefaultsEntry?: ReactNode;
  globalDefaults: GlobalMemoryDefaults;
  modelsLoading: boolean;
  models: ModelPickerOption[];
  supportedCallOptions: string[] | undefined;
}) {
  const { t } = useTranslation();
  const managed = useContext(ManagedMemoryContext);
  const {
    memoryEnabled,
    mode,
    idleMinutes,
    intervalHours,
    auxModelMode,
    auxModel,
    rulesMode,
    keepRules,
    skipRules,
  } = draft;
  const title = managed
    ? t("memory.managed.title", "记忆工具")
    : t("memory.settings.storageTitle", "存储记忆");
  const storage = (
    <>
      <Card className={styles.settingCard}>
        <div className={styles.settingRow}>
          <div className={styles.settingIdentity}>
            <SectionIcon icon={Database} />
            <div>
              <div className={styles.settingTitle}>{title}</div>
              <div className={styles.settingDescription}>
                {managed
                  ? managedMemoryDescription(t)
                  : t(
                      "memory.settings.storageDescription",
                      "允许 Agent 读取已有记忆，并从新对话中持续积累记忆。",
                    )}
              </div>
            </div>
          </div>
          <div className={styles.switchBlock}>
            <span
              className={memoryEnabled ? styles.statusOn : styles.statusOff}
            >
              {memoryEnabled !== savedDraft.memoryEnabled
                ? memoryEnabled
                  ? t("memory.settings.enableOnSave", "保存后开启")
                  : t("memory.settings.disableOnSave", "保存后关闭")
                : memoryEnabled
                  ? t("memory.settings.enabled", "已开启")
                  : t("memory.settings.disabled", "已关闭")}
            </span>
            <Switch
              aria-label={title}
              checked={memoryEnabled}
              onChange={(value) => setField("memoryEnabled", value)}
            />
          </div>
        </div>

        {!managed && !memoryEnabled ? (
          <Alert
            className={styles.memoryWarning}
            type="warning"
            showIcon
            message={t(
              "memory.settings.disabledTitle",
              "关闭后 Agent 将不再使用记忆",
            )}
            description={t(
              "memory.settings.disabledDescription",
              "Agent 不会读取已有记忆，也不会捕获或提炼新的记忆。已有记忆和对话记录不会被删除，重新开启后可以继续使用。",
            )}
          />
        ) : null}
      </Card>
      {managed && globalDefaultsEntry}
    </>
  );
  if (managed) return storage;

  return (
    <>
      {storage}
      <Card
        className={cx(
          styles.settingCard,
          !memoryEnabled && styles.cardDisabled,
        )}
      >
        <div className={styles.sectionHeading}>
          <SectionIcon icon={Sparkles} />
          <div>
            <div className={styles.settingTitle}>
              {t("memory.settings.distillTitle", "记忆提炼时机")}
            </div>
            <div className={styles.settingDescription}>
              {t(
                "memory.settings.distillDescription",
                "选择何时把对话记忆整理为可召回的长期记忆。",
              )}
            </div>
          </div>
        </div>

        <fieldset className={styles.strategyFields} disabled={!memoryEnabled}>
          <Radio.Group
            value={mode}
            onChange={(event) =>
              setField("mode", event.target.value as ExtractTriggerMode)
            }
          >
            <Space direction="vertical" size={14}>
              <Radio value="idle">
                <span className={styles.radioTitle}>
                  {t("memory.extractConfig.modeIdle", "对话空闲后提炼")}
                </span>
                <Typography.Text type="secondary" className={styles.radioHint}>
                  {t(
                    "memory.extractConfig.modeIdleHint",
                    "等对话安静一段时间再提炼，记忆质量最好（推荐）",
                  )}
                </Typography.Text>
              </Radio>
              <Radio value="interval">
                <span className={styles.radioTitle}>
                  {t("memory.extractConfig.modeInterval", "固定间隔提炼")}
                </span>
                <Typography.Text type="secondary" className={styles.radioHint}>
                  {t(
                    "memory.extractConfig.modeIntervalHint",
                    "按固定周期批量整理，可能包含尚未结束的对话",
                  )}
                </Typography.Text>
              </Radio>
            </Space>
          </Radio.Group>

          <div className={styles.timeControl}>
            {mode === "idle" ? (
              <>
                <span>{t("memory.extractConfig.idlePrefix", "对话空闲")}</span>
                <InputNumber
                  min={MIN_IDLE_MINUTES}
                  max={7 * 24 * 60}
                  value={idleMinutes}
                  onChange={(value) =>
                    setField(
                      "idleMinutes",
                      Math.max(MIN_IDLE_MINUTES, value ?? MIN_IDLE_MINUTES),
                    )
                  }
                />
                <span>{t("memory.extractConfig.minutes", "分钟后提炼")}</span>
              </>
            ) : (
              <>
                <span>{t("memory.extractConfig.intervalPrefix", "每隔")}</span>
                <InputNumber
                  min={MIN_INTERVAL_HOURS}
                  max={7 * 24}
                  step={0.5}
                  value={intervalHours}
                  onChange={(value) =>
                    setField("intervalHours", value ?? MIN_INTERVAL_HOURS)
                  }
                />
                <span>{t("memory.extractConfig.hours", "小时提炼一次")}</span>
              </>
            )}
          </div>

          {mode === "interval" ? (
            <Alert
              type="info"
              showIcon
              message={t(
                "memory.extractConfig.intervalNote",
                "固定间隔可能在会话尚未结束时运行；多数场景推荐使用“对话空闲后提炼”。",
              )}
            />
          ) : null}
          <details className={styles.timingHelp}>
            <summary>
              {t("memory.settings.timingHelp", "提炼时机与请求超时的区别")}
            </summary>
            <p>
              {t(
                "memory.settings.timeoutVsIdleNote",
                "空闲时间只决定何时开始提炼；请求超时决定每次请求最多等多久。超时或临时服务错误会按设置重试，重试和模型回退可能延长总耗时。思考参数仅在模型支持时生效。",
              )}
            </p>
          </details>
        </fieldset>
      </Card>

      {globalDefaultsEntry}

      <Card
        className={cx(
          styles.settingCard,
          !memoryEnabled && styles.cardDisabled,
        )}
      >
        <div className={styles.overrideHeader}>
          <div className={styles.sectionHeading}>
            <SectionIcon icon={Cpu} />
            <div>
              <div className={styles.settingTitle}>
                {t("memory.settings.extractModelTitle", "记忆提取模型")}
              </div>
              <div className={styles.settingDescription}>
                {t(
                  "memory.settings.extractModelDescription",
                  "提炼记忆时调用的模型。默认继承全局设置，也可为当前专家单独指定模型或跟随其对话模型。",
                )}
              </div>
            </div>
          </div>
          <Radio.Group
            optionType="button"
            size="small"
            disabled={!memoryEnabled}
            value={auxModelMode}
            onChange={(e) => {
              const next = e.target.value as MemoryOverrideMode;
              setField("auxModelMode", next);
              if (
                next === "custom" &&
                auxModel === MODEL_AUTO_VALUE &&
                globalDefaults.aux_model &&
                globalDefaults.aux_model_usable !== false
              ) {
                setField(
                  "auxModel",
                  defaultModelToForm(globalDefaults.aux_model),
                );
              }
            }}
            aria-label={t(
              "memory.settings.extractModelSource",
              "记忆提取模型来源",
            )}
            options={[
              {
                value: "inherit",
                label: t("memory.settings.inheritGlobal", "继承全局"),
              },
              {
                value: "custom",
                label: t("memory.settings.customOverride", "自定义"),
              },
            ]}
          />
        </div>
        <fieldset className={styles.strategyFields} disabled={!memoryEnabled}>
          {auxModelMode === "inherit" ? (
            <div className={styles.inheritSummary}>
              <div className={styles.inheritRow}>
                <span>
                  {globalDefaults.aux_model
                    ? globalDefaults.aux_model_usable === false
                      ? t(
                          "memory.settings.inheritModelUnavailable",
                          "当前继承全局：{{model}}（该模型当前不可用，已自动回退到本专家对话模型）",
                          { model: globalDefaults.aux_model },
                        )
                      : t(
                          "memory.settings.inheritModelValue",
                          "当前继承全局：{{model}}",
                          {
                            model: globalDefaults.aux_model,
                          },
                        )
                    : t(
                        "memory.settings.inheritModelUnset",
                        "当前继承全局：未设置（沿用本专家对话模型）",
                      )}
                </span>
              </div>
            </div>
          ) : (
            <div className={styles.customControlsRow}>
              <Select
                aria-label={t(
                  "memory.settings.extractModelTitle",
                  "记忆提取模型",
                )}
                style={{ minWidth: 280, maxWidth: 420 }}
                value={auxModel}
                loading={modelsLoading}
                disabled={!memoryEnabled}
                onChange={(value) => setField("auxModel", value)}
                options={buildModelSelectOptions(
                  models,
                  t("memory.settings.extractModelAuto", "自动（跟随对话模型）"),
                )}
                showSearch
                optionFilterProp="label"
              />
              <Button
                type="link"
                size="small"
                disabled={!memoryEnabled}
                onClick={() => {
                  setField("auxModelMode", "inherit");
                  setField("auxModel", MODEL_AUTO_VALUE);
                }}
              >
                {t("memory.settings.restoreInherit", "恢复继承全局")}
              </Button>
            </div>
          )}
        </fieldset>
      </Card>

      <Card
        className={cx(
          styles.settingCard,
          !memoryEnabled && styles.cardDisabled,
        )}
      >
        <div className={styles.overrideHeader}>
          <div className={styles.sectionHeading}>
            <SectionIcon icon={ScrollText} />
            <div>
              <div className={styles.settingTitle}>
                {t("memory.settings.rulesTitle", "记忆规则")}
              </div>
              <div className={styles.settingDescription}>
                {t(
                  "memory.settings.rulesDescription",
                  "定义哪些信息值得保留为长期记忆、哪些信息应跳过。默认继承全局规则，也可为当前专家单独覆盖。",
                )}
              </div>
            </div>
          </div>
          <Radio.Group
            optionType="button"
            size="small"
            disabled={!memoryEnabled}
            value={rulesMode}
            onChange={(e) => {
              const next = e.target.value as MemoryOverrideMode;
              setField("rulesMode", next);
              if (next === "custom" && !keepRules && !skipRules) {
                if (globalDefaults.extract_keep_rules) {
                  setField("keepRules", globalDefaults.extract_keep_rules);
                }
                if (globalDefaults.extract_skip_rules) {
                  setField("skipRules", globalDefaults.extract_skip_rules);
                }
              }
            }}
            aria-label={t("memory.settings.rulesSource", "记忆规则来源")}
            options={[
              {
                value: "inherit",
                label: t("memory.settings.inheritGlobal", "继承全局"),
              },
              {
                value: "custom",
                label: t("memory.settings.customOverride", "自定义"),
              },
            ]}
          />
        </div>
        <fieldset className={styles.strategyFields} disabled={!memoryEnabled}>
          {Array.isArray(supportedCallOptions) &&
          !supportedCallOptions.includes("extract_rules") ? (
            <Alert
              type="info"
              showIcon
              message={t(
                "memory.settings.rulesUnsupported",
                "当前运行环境尚不支持自定义记忆规则。规则会保存，升级 octop-harness 和 octop-memory 后生效。",
              )}
            />
          ) : null}

          <MemoryRuleField
            id="expert-memory-keep-rules"
            kind="keep"
            inheritedRule={
              rulesMode === "inherit"
                ? globalDefaults.extract_keep_rules
                : undefined
            }
            value={keepRules}
            onChange={(value) => setField("keepRules", value)}
            disabled={!memoryEnabled}
          />
          <MemoryRuleField
            id="expert-memory-skip-rules"
            kind="skip"
            inheritedRule={
              rulesMode === "inherit"
                ? globalDefaults.extract_skip_rules
                : undefined
            }
            value={skipRules}
            onChange={(value) => setField("skipRules", value)}
            disabled={!memoryEnabled}
          />
          {rulesMode !== "inherit" && (
            <div>
              <Button
                type="link"
                size="small"
                style={{ paddingLeft: 0 }}
                disabled={!memoryEnabled}
                onClick={() => {
                  setField("rulesMode", "inherit");
                  setField("keepRules", "");
                  setField("skipRules", "");
                }}
              >
                {t("memory.settings.restoreInherit", "恢复继承全局")}
              </Button>
            </div>
          )}
        </fieldset>
      </Card>
    </>
  );
}
