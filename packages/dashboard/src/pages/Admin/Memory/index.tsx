import SectionIcon from "../../Agent/Memory/shared/SectionIcon";
import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Card, Drawer, Select, Skeleton } from "@/ui";
import { Cpu, ScrollText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  memoryDashboardApi,
  type GlobalMemoryDefaults,
} from "../../../api/modules/memoryDashboard";
import { providerApi } from "../../../api/modules/provider";
import {
  MODEL_AUTO_VALUE,
  buildModelSelectOptions,
  defaultModelFromForm,
  defaultModelToForm,
  type ModelPickerOption,
} from "../../../utils/modelOptions";
const styles = {
  page: "flex w-full flex-col gap-4 pb-6",
  settingCard: "rounded-xl [&_.octop-card-body]:p-[clamp(14px,2vw,20px)]",
  sectionHeading: "flex items-center gap-3",
  settingTitle:
    "text-sm leading-[1.4] font-semibold text-[var(--fn-text-primary)]",
  settingDescription:
    "mt-[3px] text-xs leading-[1.6] text-[var(--fn-text-secondary)]",
  fields: "mt-[18px] mb-0 ml-[46px] flex flex-col gap-4 max-[767px]:ml-0",
  fieldBlock: "flex flex-col gap-1.5",
  fieldLabel: "text-[13px] font-medium text-[var(--fn-text-primary)]",
  fieldHint: "text-xs leading-normal text-[var(--fn-text-tertiary)]",
  drawerFooter: "flex justify-end gap-2",
  subtitle:
    "mt-0 mb-4 text-[13px] leading-[1.6] text-[var(--fn-text-secondary)]",
};

import MemoryRuleField from "../../Agent/Memory/shared/MemoryRuleField";

export default function GlobalDefaultsDrawer({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: (defaults: GlobalMemoryDefaults) => void;
}) {
  const { t } = useTranslation();
  const loadFailedMessage = t(
    "adminMemory.loadFailed",
    "全局记忆默认设置加载失败",
  );
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [defaults, setDefaults] = useState<GlobalMemoryDefaults | null>(null);
  const [saving, setSaving] = useState(false);
  const [auxModel, setAuxModel] = useState<string>(MODEL_AUTO_VALUE);
  const [keepRules, setKeepRules] = useState("");
  const [skipRules, setSkipRules] = useState("");
  const [models, setModels] = useState<ModelPickerOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);

  const applyDefaults = useCallback((data: GlobalMemoryDefaults) => {
    setAuxModel(defaultModelToForm(data.aux_model));
    setDefaults(data);
    setKeepRules(data.extract_keep_rules ?? "");
    setSkipRules(data.extract_skip_rules ?? "");
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setModelsLoading(true);
    providerApi
      .listResolvedModels()
      .then((data) => {
        if (!cancelled) setModels(data as ModelPickerOption[]);
      })
      .catch(() => {
        if (!cancelled) setModels([]);
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    memoryDashboardApi
      .getGlobalMemoryDefaults()
      .then((data) => {
        if (!cancelled) applyDefaults(data);
      })
      .catch(() => {
        if (!cancelled) setDefaults(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, applyDefaults, loadAttempt]);

  const handleSave = async () => {
    if (!defaults) return;
    const patch: Parameters<
      typeof memoryDashboardApi.putGlobalMemoryDefaults
    >[0] = {};
    const model = defaultModelFromForm(auxModel);
    if (model !== defaults.aux_model) patch.aux_model = model;
    if (keepRules.trim() !== defaults.extract_keep_rules)
      patch.extract_keep_rules = keepRules.trim();
    if (skipRules.trim() !== defaults.extract_skip_rules)
      patch.extract_skip_rules = skipRules.trim();
    setSaving(true);
    try {
      const saved = await memoryDashboardApi.putGlobalMemoryDefaults(patch);
      applyDefaults(saved);
      onSaved?.(saved);
      const affected = saved.affected_agent_count ?? 0;
      message.success(
        affected > 0
          ? t(
              "adminMemory.savedWithAffected",
              "已保存全局记忆设置，此次变更影响 {{count}} 个继承设置的专家",
              { count: affected },
            )
          : t("adminMemory.saved", "已保存全局记忆设置"),
      );
    } catch {
      message.error(t("adminMemory.saveFailed", "保存全局记忆设置失败"));
    } finally {
      setSaving(false);
    }
  };

  const rulesUnsupported =
    Array.isArray(defaults?.supported_call_options) &&
    !defaults.supported_call_options.includes("extract_rules");

  return (
    <Drawer
      title={t("memory.workspace.global", "全局默认")}
      open={open}
      onClose={onClose}
      placement="right"
      width="min(520px, 100vw)"
      destroyOnHidden
      footer={
        <div className={styles.drawerFooter}>
          <Button onClick={onClose}>{t("common.close", "关闭")}</Button>
          {!loading && defaults && (
            <Button
              type="primary"
              loading={saving}
              onClick={() => void handleSave()}
            >
              {t("memory.workspace.saveGlobal", "保存全局默认")}
            </Button>
          )}
        </div>
      }
    >
      <p className={styles.subtitle}>{t("adminMemory.subtitle")}</p>
      {loading ? (
        <div className={styles.page}>
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      ) : !defaults ? (
        <Alert
          type="error"
          showIcon
          message={loadFailedMessage}
          action={
            <Button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
              {t("common.retry", "重试")}
            </Button>
          }
        />
      ) : (
        <div className={styles.page}>
          <Card className={styles.settingCard}>
            <div className={styles.sectionHeading}>
              <SectionIcon icon={Cpu} />
              <div>
                <div className={styles.settingTitle}>
                  {t("adminMemory.extractModelTitle", "默认记忆提取模型")}
                </div>
                <div className={styles.settingDescription}>
                  {t(
                    "adminMemory.extractModelDescription",
                    "所有选择「继承全局」的专家将统一使用该模型在后台提取记忆；未设置时沿用各专家自己的对话模型。",
                  )}
                </div>
              </div>
            </div>

            <div className={styles.fields}>
              {auxModel === defaults.aux_model &&
              defaults.aux_model_usable === false ? (
                <Alert
                  type="warning"
                  showIcon
                  message={t(
                    "adminMemory.extractModelUnavailable",
                    "当前配置的全局提取模型不可用（对应服务商可能已禁用或删除），继承该配置的专家已自动回退到各自对话模型。请重新选择可用模型或恢复未设置。",
                  )}
                />
              ) : null}

              <Select
                aria-label={t(
                  "adminMemory.extractModelTitle",
                  "默认记忆提取模型",
                )}
                style={{ width: "100%" }}
                value={auxModel}
                loading={modelsLoading}
                disabled={saving}
                onChange={setAuxModel}
                options={buildModelSelectOptions(
                  models,
                  t(
                    "adminMemory.extractModelUnset",
                    "未设置（沿用各专家对话模型）",
                  ),
                )}
                showSearch
                optionFilterProp="label"
              />
            </div>
          </Card>

          <Card className={styles.settingCard}>
            <div className={styles.sectionHeading}>
              <SectionIcon icon={ScrollText} />
              <div>
                <div className={styles.settingTitle}>
                  {t("adminMemory.rulesTitle", "默认记忆规则")}
                </div>
                <div className={styles.settingDescription}>
                  {t(
                    "adminMemory.rulesDescription",
                    "定义哪些信息值得保留为长期记忆、哪些信息应跳过。留空时沿用内置默认规则。",
                  )}
                </div>
              </div>
            </div>

            <div className={styles.fields}>
              {rulesUnsupported ? (
                <Alert
                  type="info"
                  showIcon
                  message={t(
                    "adminMemory.rulesUnsupported",
                    "当前运行环境尚不支持自定义记忆规则。规则会保存，升级 octop-harness 和 octop-memory 后生效。",
                  )}
                />
              ) : null}

              <MemoryRuleField
                id="admin-memory-keep-rules"
                kind="keep"
                rows={4}
                value={keepRules}
                onChange={setKeepRules}
                disabled={saving}
              />
              <MemoryRuleField
                id="admin-memory-skip-rules"
                kind="skip"
                rows={4}
                value={skipRules}
                onChange={setSkipRules}
                disabled={saving}
              />
            </div>
          </Card>
        </div>
      )}
    </Drawer>
  );
}
