import {
  Alert,
  Collapse,
  Input,
  InputNumber,
  Select,
  Space,
  Typography,
} from "@/ui";
import { SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";

import { memorySettingsStyles as styles } from "./memorySettingsStyles";
import MigrateMemory from "./MigrateMemory";
import MemoryStorage from "./MemoryStorage";
import SectionIcon from "./shared/SectionIcon";
import {
  AUTO_SENTINEL,
  MAX_AUX_TIMEOUT_S,
  MAX_AUX_TOKENS,
  type SettingsDraft,
} from "./memorySettingsModel";

export function MemorySettingsAdvanced({
  agentId,
  draft,
  setField,
  supportedCallOptions,
  extraBodyError,
  setExtraBodyError,
}: {
  agentId: string;
  draft: SettingsDraft;
  setField: <K extends keyof SettingsDraft>(
    field: K,
    value: SettingsDraft[K],
  ) => void;
  supportedCallOptions: string[] | undefined;
  extraBodyError: boolean;
  setExtraBodyError: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const {
    memoryEnabled,
    extractMaxTokens,
    lightTimeoutS,
    heavyTimeoutS,
    thinking,
    maxRetries,
    retryBackoffS,
    extraBody,
  } = draft;
  return (
      <Collapse
        className={styles.advancedSettings}
        expandIconPosition="end"
        items={[
          {
            key: "advanced",
            label: (
              <div className={styles.sectionHeading}>
                <SectionIcon icon={SlidersHorizontal} />
                <div>
                  <div className={styles.settingTitle}>
                    {t("memory.settings.advancedTitle", "记忆高级设置")}
                  </div>
                  <div className={styles.settingDescription}>
                    {t(
                      "memory.settings.advancedDescription",
                      "调整提炼调用参数，检查记忆存储并查看维护进度。",
                    )}
                  </div>
                </div>
              </div>
            ),
            children: (
              <>
                <Typography.Title level={5}>
                  {t("memory.settings.callParametersTitle", "提炼调用参数")}
                </Typography.Title>
                <fieldset
                  className={styles.strategyFields}
                  disabled={!memoryEnabled}
                >
                  <Space direction="vertical" size={14}>
                    {supportedCallOptions &&
                      [
                        "extract_max_tokens",
                        "extract_light_timeout_s",
                        "extract_heavy_timeout_s",
                        "extract_thinking",
                        "extract_extra_body",
                        "extract_max_retries",
                        "extract_retry_backoff_s",
                      ].some((key) => !supportedCallOptions.includes(key)) && (
                        <Alert
                          type="warning"
                          showIcon
                          message={t(
                            "memory.settings.upgradeRequired",
                            "当前版本尚不支持全部调用设置",
                          )}
                          description={t(
                            "memory.settings.upgradeHint",
                            "请配套更新记忆运行组件（octop-harness）。当前不可用的设置已禁用，更新后会恢复。",
                          )}
                        />
                      )}
                    <div className={styles.timeControl}>
                      <span>
                        {t(
                          "memory.settings.maxTokensLabel",
                          "单次提炼最多生成",
                        )}
                      </span>
                      <InputNumber
                        aria-label={t(
                          "memory.settings.maxTokensLabel",
                          "单次提炼最多生成",
                        )}
                        disabled={
                          supportedCallOptions &&
                          !supportedCallOptions.includes("extract_max_tokens")
                        }
                        precision={0}
                        min={0}
                        max={MAX_AUX_TOKENS}
                        value={extractMaxTokens}
                        onChange={(value) =>
                          setField(
                            "extractMaxTokens",
                            Math.max(0, value ?? AUTO_SENTINEL),
                          )
                        }
                      />
                      <span>
                        {t(
                          "memory.settings.maxTokensSuffix",
                          "token（0 为默认 2048；最小 128）",
                        )}
                      </span>
                    </div>
                    <div className={styles.timeControl}>
                      <span>
                        {t(
                          "memory.settings.lightTimeoutLabel",
                          "单次提炼请求超时",
                        )}
                      </span>
                      <InputNumber
                        aria-label={t(
                          "memory.settings.lightTimeoutLabel",
                          "单次提炼请求超时",
                        )}
                        min={0}
                        max={MAX_AUX_TIMEOUT_S}
                        disabled={
                          supportedCallOptions &&
                          !supportedCallOptions.includes(
                            "extract_light_timeout_s",
                          )
                        }
                        value={lightTimeoutS}
                        onChange={(value) =>
                          setField(
                            "lightTimeoutS",
                            Math.max(0, value ?? AUTO_SENTINEL),
                          )
                        }
                      />
                      <span>
                        {t(
                          "memory.settings.lightTimeoutSuffix",
                          "秒（0 为默认 120；范围 30–3600）",
                        )}
                      </span>
                    </div>
                    <div className={styles.timeControl}>
                      <span>
                        {t("memory.settings.heavyTimeoutLabel", "整理请求超时")}
                      </span>
                      <InputNumber
                        aria-label={t(
                          "memory.settings.heavyTimeoutLabel",
                          "整理请求超时",
                        )}
                        min={0}
                        max={MAX_AUX_TIMEOUT_S}
                        disabled={
                          supportedCallOptions &&
                          !supportedCallOptions.includes(
                            "extract_heavy_timeout_s",
                          )
                        }
                        value={heavyTimeoutS}
                        onChange={(value) =>
                          setField(
                            "heavyTimeoutS",
                            Math.max(0, value ?? AUTO_SENTINEL),
                          )
                        }
                      />
                      <span>
                        {t(
                          "memory.settings.heavyTimeoutSuffix",
                          "秒（0 为默认 300；范围 30–3600）",
                        )}
                      </span>
                    </div>
                    <div className={styles.timeControl}>
                      <span>
                        {t("memory.settings.thinkingLabel", "提炼思考模式")}
                      </span>
                      <Select
                        aria-label={t(
                          "memory.settings.thinkingLabel",
                          "提炼思考模式",
                        )}
                        style={{ minWidth: 240 }}
                        value={thinking}
                        disabled={
                          !memoryEnabled ||
                          (supportedCallOptions &&
                            !supportedCallOptions.includes("extract_thinking"))
                        }
                        onChange={(value) => setField("thinking", value)}
                        options={[
                          {
                            value: "auto",
                            label: t(
                              "memory.settings.thinkingAuto",
                              "自动（已适配模型关闭思考）",
                            ),
                          },
                          {
                            value: "off",
                            label: t(
                              "memory.settings.thinkingOff",
                              "关闭（模型支持时）",
                            ),
                          },
                          {
                            value: "on",
                            label: t(
                              "memory.settings.thinkingDefault",
                              "沿用模型默认",
                            ),
                          },
                        ]}
                      />
                    </div>
                    <div className={styles.timeControl}>
                      <span>
                        {t("memory.settings.retriesLabel", "失败重试次数")}
                      </span>
                      <InputNumber
                        aria-label={t(
                          "memory.settings.retriesLabel",
                          "失败重试次数",
                        )}
                        disabled={
                          supportedCallOptions &&
                          !supportedCallOptions.includes("extract_max_retries")
                        }
                        min={0}
                        max={10}
                        precision={0}
                        value={maxRetries}
                        onChange={(value) => setField("maxRetries", value ?? 2)}
                      />
                      <span>
                        {t(
                          "memory.settings.retriesHint",
                          "次（0 为不重试，默认 2）",
                        )}
                      </span>
                    </div>
                    <div className={styles.timeControl}>
                      <span>
                        {t("memory.settings.backoffLabel", "首次重试间隔")}
                      </span>
                      <InputNumber
                        aria-label={t(
                          "memory.settings.backoffLabel",
                          "首次重试间隔",
                        )}
                        disabled={
                          supportedCallOptions &&
                          !supportedCallOptions.includes(
                            "extract_retry_backoff_s",
                          )
                        }
                        min={0}
                        max={60}
                        step={0.5}
                        value={retryBackoffS}
                        onChange={(value) =>
                          setField("retryBackoffS", value ?? 1)
                        }
                      />
                      <span>
                        {t(
                          "memory.settings.backoffHint",
                          "秒（后续翻倍，最多 60 秒）",
                        )}
                      </span>
                    </div>
                    <Collapse
                      className={styles.callParameterDetail}
                      items={[
                        {
                          key: "extras",
                          label: t(
                            "memory.settings.extraBodyLabel",
                            "高级模型参数（JSON）",
                          ),
                          children: (
                            <Space
                              direction="vertical"
                              style={{ width: "100%" }}
                            >
                              <Typography.Text type="secondary">
                                {t(
                                  "memory.settings.extraBodyHint",
                                  "可填写模型支持的思考深度等参数，例如 reasoning_effort。仅用于首选的 OpenAI 兼容模型，回退时不携带；这些参数优先于上方思考模式。留空恢复默认。",
                                )}
                              </Typography.Text>
                              <Input.TextArea
                                aria-label={t(
                                  "memory.settings.extraBodyLabel",
                                  "高级模型参数（JSON）",
                                )}
                                disabled={
                                  supportedCallOptions &&
                                  !supportedCallOptions.includes(
                                    "extract_extra_body",
                                  )
                                }
                                rows={5}
                                value={extraBody}
                                status={extraBodyError ? "error" : undefined}
                                placeholder={'{ "reasoning_effort": "low" }'}
                                onChange={(event) => {
                                  setField("extraBody", event.target.value);
                                  setExtraBodyError(false);
                                }}
                              />
                              {extraBodyError && (
                                <Typography.Text type="danger">
                                  {t(
                                    "memory.settings.extraBodyInvalid",
                                    "模型扩展参数必须是有效的 JSON 对象",
                                  )}
                                </Typography.Text>
                              )}
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Space>
                </fieldset>
                <MemoryStorage key={agentId} agentId={agentId} />
                <MigrateMemory agentId={agentId} />
              </>
            ),
          },
        ]}
      />
  );
}
