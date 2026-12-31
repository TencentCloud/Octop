import {
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Button, Skeleton } from "@octop/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";

import {
  memoryDashboardApi,
  type ExtractConfig,
  type GlobalMemoryDefaults,
} from "@/api/modules/memoryDashboard";
import { providerApi } from "@/api/modules/provider";
import {
  defaultModelFromForm,
  type ModelPickerOption,
} from "@/utils/modelOptions";
import { memorySettingsStyles as styles } from "./memorySettingsStyles";
import { ManagedMemoryContext } from "./shared/managedMemory";
import { MemorySettingsAdvanced } from "./MemorySettingsAdvanced";
import { MemorySettingsCards } from "./MemorySettingsCards";
import {
  AUTO_SENTINEL,
  MIN_IDLE_MINUTES,
  draftFromConfig,
  effectiveDraft,
  type SettingsDraft,
} from "./memorySettingsModel";

interface Props {
  agentId: string;
  savedDefaults?: GlobalMemoryDefaults;
  globalDefaultsEntry?: ReactNode;
  children?: ReactNode;
  onSaved?: () => void;
}

export default function MemorySettings({
  agentId,
  savedDefaults,
  globalDefaultsEntry,
  onSaved,
  children,
}: Props) {
  const { t } = useTranslation();
  const managed = useContext(ManagedMemoryContext);
  const loadFailedMessage = t("memory.settings.loadFailed", "记忆设置加载失败");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(() => draftFromConfig());
  const [savedDraft, setSavedDraft] = useState(draft);
  const dirty =
    JSON.stringify(effectiveDraft(draft)) !==
    JSON.stringify(effectiveDraft(savedDraft));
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
    extractMaxTokens,
    lightTimeoutS,
    heavyTimeoutS,
    thinking,
    maxRetries,
    retryBackoffS,
    extraBody,
  } = draft;
  function setField<K extends keyof SettingsDraft>(
    field: K,
    value: SettingsDraft[K],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
  }
  const [configDefaults, setGlobalDefaults] = useState<GlobalMemoryDefaults>({
    aux_model: null,
    aux_model_usable: true,
    extract_keep_rules: "",
    extract_skip_rules: "",
  });
  const globalDefaults = savedDefaults ?? configDefaults;
  const [models, setModels] = useState<ModelPickerOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [extraBodyError, setExtraBodyError] = useState(false);
  const [supportedCallOptions, setSupportedCallOptions] = useState<
    string[] | undefined
  >();

  useEffect(() => {
    if (managed) return;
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
  }, [managed]);

  const applyConfig = useCallback(
    (cfg: ExtractConfig, submitted?: SettingsDraft) => {
      const normalized = draftFromConfig(cfg);
      setSavedDraft(normalized);
      setDraft((current) =>
        submitted && current !== submitted ? current : normalized,
      );
      setGlobalDefaults({
        aux_model: cfg.global_defaults?.aux_model ?? null,
        aux_model_usable: cfg.global_defaults?.aux_model_usable ?? true,
        extract_keep_rules: cfg.global_defaults?.extract_keep_rules ?? "",
        extract_skip_rules: cfg.global_defaults?.extract_skip_rules ?? "",
      });
      setSupportedCallOptions(cfg.supported_call_options);
      setExtraBodyError(false);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    memoryDashboardApi
      .getExtractConfig(agentId)
      .then((cfg) => {
        if (!cancelled) applyConfig(cfg);
      })
      .catch(() => {
        if (!cancelled) {
          message.error(loadFailedMessage);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, applyConfig, loadFailedMessage]);

  const save = async (body: Partial<ExtractConfig>) => {
    setSaving(true);
    try {
      const cfg = await memoryDashboardApi.putExtractConfig(agentId, body);
      applyConfig(cfg, draft);
      onSaved?.();
      message.success(t("memory.settings.saved", "已保存，agent 将自动重载"));
    } catch {
      message.error(t("memory.settings.saveFailed", "保存失败"));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    if (managed) return save({ memory_enabled: memoryEnabled });
    let parsedExtraBody: Record<string, unknown>;
    try {
      const parsed: unknown = extraBody.trim() ? JSON.parse(extraBody) : {};
      if (
        parsed === null ||
        Array.isArray(parsed) ||
        typeof parsed !== "object"
      )
        throw new Error("object required");
      parsedExtraBody = parsed as Record<string, unknown>;
      setExtraBodyError(false);
    } catch {
      setExtraBodyError(true);
      message.error(
        t(
          "memory.settings.extraBodyInvalid",
          "模型扩展参数必须是有效的 JSON 对象",
        ),
      );
      return;
    }
    return save({
      memory_enabled: memoryEnabled,
      extract_on_session_end: true,
      extract_trigger_mode: mode,
      extract_idle_seconds: Math.round(
        Math.max(MIN_IDLE_MINUTES, idleMinutes) * 60,
      ),
      extract_interval_seconds: Math.round(intervalHours * 3600),
      aux_model_mode: auxModelMode,
      aux_model:
        auxModelMode === "custom" ? defaultModelFromForm(auxModel) : null,
      extract_rules_mode: rulesMode,
      extract_keep_rules: rulesMode === "custom" ? keepRules.trim() : "",
      extract_skip_rules: rulesMode === "custom" ? skipRules.trim() : "",
      extract_max_tokens:
        extractMaxTokens > 0 ? extractMaxTokens : AUTO_SENTINEL,
      extract_light_timeout_s:
        lightTimeoutS > 0 ? lightTimeoutS : AUTO_SENTINEL,
      extract_heavy_timeout_s:
        heavyTimeoutS > 0 ? heavyTimeoutS : AUTO_SENTINEL,
      extract_thinking: thinking,
      extract_max_retries: maxRetries,
      extract_retry_backoff_s: retryBackoffS,
      extract_extra_body: parsedExtraBody,
    });
  };

  const fields = loading ? (
    <>
      <Skeleton active paragraph={{ rows: 8 }} />
      {globalDefaultsEntry}
    </>
  ) : (
    <>
      <MemorySettingsCards
        draft={draft}
        savedDraft={savedDraft}
        setField={setField}
        globalDefaultsEntry={globalDefaultsEntry}
        globalDefaults={globalDefaults}
        modelsLoading={modelsLoading}
        models={models}
        supportedCallOptions={supportedCallOptions}
      />
      <MemorySettingsAdvanced
        agentId={agentId}
        draft={draft}
        setField={setField}
        supportedCallOptions={supportedCallOptions}
        extraBodyError={extraBodyError}
        setExtraBodyError={setExtraBodyError}
      />
    </>
  );
  return (
    <div className={styles.settingsPage}>
      {fields}
      {children}
      {!loading && (
        <footer className={styles.saveBar}>
          <span aria-live="polite">
            {dirty && (
              <strong className={styles.unsaved}>
                {t("memory.settings.unsavedChanges", "有未保存的更改")}
              </strong>
            )}
            {managed
              ? t(
                  "memory.managed.reloadHint",
                  "保存后专家会自动重载，当前对话会保留。",
                )
              : t(
                  "memory.settings.reloadHint",
                  "保存当前专家的记忆开关和提炼配置。保存后专家会自动重载，当前对话会保留。",
                )}
          </span>
          <Button
            type={dirty ? "primary" : "default"}
            loading={saving}
            onClick={handleSave}
          >
            {t("memory.workspace.saveExpert", "保存专家设置")}
          </Button>
        </footer>
      )}
    </div>
  );
}
