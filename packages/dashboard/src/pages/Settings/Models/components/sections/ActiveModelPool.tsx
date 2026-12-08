/**
 * ActiveModelPool — shows all resolved (enabled + authorized) models
 * grouped by provider, with a star button to set the global preferred model.
 *
 * Mirrors finnie's ActiveModelPool component.
 */
import { useMemo, useState } from "react";
import { Brain, Check, Info, Star, X, Zap } from "lucide-react";
import { Button, Empty, Popover, Segmented, Select, Tag, Tooltip } from "@/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { request } from "../../../../../api/request";
import { preferencesApi } from "../../../../../api/modules/preferences";
import {
  providerHasCredential,
  type ProviderRow,
  type ResolvedModel,
} from "../../useProviders";
import { ModelMetaTags } from "../../modelMeta";
import {
  modelOptionLabel,
  providerDisplayLabel,
} from "../../../../../utils/modelOptions";
import {
  POOL_COUNT_TAG_CLASS,
  POOL_DESC_CLASS,
  POOL_GROUP_CLASS,
  POOL_GROUP_COUNT_CLASS,
  POOL_GROUP_HEADER_CLASS,
  POOL_GROUP_HEADER_LEFT_CLASS,
  POOL_GROUP_KIND_CLASS,
  POOL_GROUP_MODELS_CLASS,
  POOL_GROUP_NAME_CLASS,
  POOL_HEADER_CLASS,
  POOL_HEADER_LEFT_CLASS,
  POOL_INFO_ICON_CLASS,
  POOL_LIST_CLASS,
  POOL_MODEL_ACTIONS_CLASS,
  POOL_MODEL_INFO_CLASS,
  POOL_MODEL_NAME_CLASS,
  POOL_MODEL_ROW_CLASS,
  POOL_SECTION_CLASS,
  SLOT_TITLE_CLASS,
} from "../../modelStyles";

interface ActiveModel {
  provider_name: string;
  model: string;
}

interface ActiveModelPoolProps {
  resolvedModels: ResolvedModel[];
  activeModel: ActiveModel;
  providers: ProviderRow[];
  modelReasoning: Record<
    string,
    { mode: "auto" | "enabled" | "disabled"; effort?: string | null }
  >;
  onSaved: () => void | Promise<void>;
}

interface GroupedModels {
  providerId: number;
  providerName: string;
  providerDisplayName: string;
  providerKind: string;
  models: ResolvedModel[];
}

export function ActiveModelPool({
  resolvedModels,
  activeModel,
  providers,
  modelReasoning,
  onSaved,
}: ActiveModelPoolProps) {
  const { t } = useTranslation();
  const [setting, setSetting] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Map<string, "success" | "failure">
  >(new Map());

  const providerHasKey = useMemo(() => {
    const map = new Map<number, boolean>();
    for (const p of providers) {
      map.set(p.id, providerHasCredential(p));
    }
    return map;
  }, [providers]);

  const grouped = useMemo<GroupedModels[]>(() => {
    // Key by provider_id rather than display_name so distinct providers sharing a
    // display label stay separate groups.
    const map = new Map<number, GroupedModels>();
    for (const m of resolvedModels) {
      let group = map.get(m.provider_id);
      if (!group) {
        group = {
          providerId: m.provider_id,
          providerName: m.provider_name,
          providerDisplayName: providerDisplayLabel(m),
          providerKind: m.provider_kind,
          models: [],
        };
        map.set(m.provider_id, group);
      }
      group.models.push(m);
    }
    return Array.from(map.values());
  }, [resolvedModels]);

  const handleSetPreferred = async (m: ResolvedModel) => {
    const isAlready =
      m.provider_name === activeModel.provider_name &&
      m.model === activeModel.model;
    const key = `${m.provider_name}/${m.model}`;
    setSetting(key);
    try {
      if (isAlready) {
        await preferencesApi.patch({ preferred_model: null });
        message.success(t("models.preferredModelCleared"));
      } else {
        await preferencesApi.patch({ preferred_model: key });
        message.success(
          t("models.preferredModelSet", {
            model: modelOptionLabel(m),
          }),
        );
      }
      await onSaved();
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("common.saveFailed"),
      );
    } finally {
      setSetting(null);
    }
  };

  const handleTestModel = async (m: ResolvedModel) => {
    const key = `${m.provider_name}/${m.model}`;
    setTestingKey(key);
    try {
      const result = await request<{
        ok: boolean;
        latency_ms?: number;
        error?: string;
      }>(`/admin/providers/${m.provider_id}/test`, {
        method: "POST",
        body: JSON.stringify({ model_id: m.model }),
      });
      if (result.ok) {
        message.success(
          t("models.testSuccess", {
            name: modelOptionLabel(m),
            time: result.latency_ms ?? 0,
          }),
        );
        setTestResults((prev) => new Map(prev).set(key, "success"));
      } else {
        message.error(
          t("models.testFailed", { error: result.error ?? "unknown" }),
        );
        setTestResults((prev) => new Map(prev).set(key, "failure"));
      }
    } catch (err) {
      message.error(
        t("models.testFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      setTestResults((prev) => new Map(prev).set(key, "failure"));
    } finally {
      setTestingKey(null);
      setTimeout(() => {
        setTestResults((prev) => {
          const next = new Map(prev);
          next.delete(key);
          return next;
        });
      }, 2000);
    }
  };

  const handleReasoningChange = async (
    key: string,
    patch: { mode?: "auto" | "enabled" | "disabled"; effort?: string | null },
  ) => {
    const current = modelReasoning[key] || { mode: "auto" as const };
    try {
      await preferencesApi.patch({
        model_reasoning: {
          ...modelReasoning,
          [key]: { ...current, ...patch },
        },
      });
      await onSaved();
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("common.saveFailed"),
      );
    }
  };

  const renderReasoningPreference = (m: ResolvedModel, key: string) => {
    const capability = m.reasoning_config;
    if (!capability) return null;
    if (capability.adapter === "status_only") {
      return (
        <Tooltip title={t("chat.reasoningAlways", "始终推理")}>
          <Tag color="purple" style={{ marginInlineEnd: 0 }}>
            <Brain size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
            {t("chat.reasoningAlways", "始终推理")}
          </Tag>
        </Tooltip>
      );
    }
    const preference = modelReasoning[key] || {
      mode: capability.default_mode,
      effort: capability.default_effort,
    };
    const content = (
      <div style={{ width: 250, display: "grid", gap: 10 }}>
        <div style={{ fontWeight: 600 }}>
          {t("chat.reasoningMode", "思考模式")}
        </div>
        <Segmented
          block
          value={preference.mode}
          options={[
            { value: "auto", label: t("chat.reasoningAuto", "自动") },
            { value: "enabled", label: t("chat.reasoningEnabled", "开启") },
            ...(capability.toggle
              ? [
                  {
                    value: "disabled",
                    label: t("chat.reasoningDisabled", "关闭"),
                  },
                ]
              : []),
          ]}
          onChange={(value) =>
            void handleReasoningChange(key, {
              mode: value as "auto" | "enabled" | "disabled",
            })
          }
        />
        {capability.efforts.length > 0 && (
          <Select
            value={preference.effort || undefined}
            allowClear
            placeholder={t("chat.reasoningEffort", "思考强度")}
            options={capability.efforts.map((effort) => ({
              value: effort,
              label: effort,
            }))}
            onChange={(effort) =>
              void handleReasoningChange(key, { effort: effort || null })
            }
          />
        )}
      </div>
    );
    return (
      <Popover trigger="click" placement="left" content={content}>
        <Tag color="purple" style={{ cursor: "pointer", marginInlineEnd: 0 }}>
          <Brain size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
          {preference.effort ||
            (preference.mode === "enabled"
              ? t("chat.reasoningEnabled", "开启")
              : preference.mode === "disabled"
              ? t("chat.reasoningDisabled", "关闭")
              : t("chat.reasoningAuto", "自动"))}
        </Tag>
      </Popover>
    );
  };

  const renderCapabilityTags = (m: ResolvedModel) => (
    <ModelMetaTags
      includeText
      input={m.input}
      context_window={m.context_window}
      max_tokens={m.max_tokens}
      reasoning={m.reasoning}
      className="flex shrink-0 flex-wrap gap-1 max-md:w-full max-md:pl-9"
    />
  );

  if (resolvedModels.length === 0) {
    return (
      <div className={POOL_SECTION_CLASS}>
        <div className={POOL_HEADER_CLASS}>
          <div className={POOL_HEADER_LEFT_CLASS}>
            <h3 className={SLOT_TITLE_CLASS}>{t("models.modelPool")}</h3>
            <Tooltip title={t("models.autoRouteTooltip")}>
              <Info size={14} className={POOL_INFO_ICON_CLASS} />
            </Tooltip>
          </div>
        </div>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t("models.noModelsAvailable")}
        />
      </div>
    );
  }

  return (
    <div className={POOL_SECTION_CLASS}>
      <div className={POOL_HEADER_CLASS}>
        <div className={POOL_HEADER_LEFT_CLASS}>
          <h3 className={SLOT_TITLE_CLASS}>{t("models.modelPool")}</h3>
          <Tooltip title={t("models.autoRouteTooltip")}>
            <Info size={14} className={POOL_INFO_ICON_CLASS} />
          </Tooltip>
        </div>
        <Tag color="green" className={POOL_COUNT_TAG_CLASS}>
          {t("models.modelCount", { count: resolvedModels.length })}
        </Tag>
      </div>

      <p className={POOL_DESC_CLASS}>{t("models.autoRouteDesc")}</p>

      <div className={POOL_LIST_CLASS}>
        {grouped.map((group) => (
          <div key={group.providerId} className={POOL_GROUP_CLASS}>
            <div className={POOL_GROUP_HEADER_CLASS}>
              <div className={POOL_GROUP_HEADER_LEFT_CLASS}>
                <span className={POOL_GROUP_NAME_CLASS}>
                  {group.providerDisplayName}
                </span>
                <Tag className={POOL_GROUP_KIND_CLASS}>{group.providerKind}</Tag>
              </div>
              <span className={POOL_GROUP_COUNT_CLASS}>
                {group.models.length} {t("models.modelUnit")}
              </span>
            </div>
            <div className={POOL_GROUP_MODELS_CLASS}>
              {group.models.map((m) => {
                const key = `${m.provider_name}/${m.model}`;
                const isPreferred =
                  m.provider_name === activeModel.provider_name &&
                  m.model === activeModel.model;
                const isLoading = setting === key;
                const isTesting = testingKey === key;
                const canTest = providerHasKey.get(m.provider_id) ?? false;
                const capTags = renderCapabilityTags(m);
                const testState = testResults.get(key);

                return (
                  <div
                    key={key}
                    className={cn(
                      POOL_MODEL_ROW_CLASS,
                      isPreferred &&
                        "bg-success/10",
                    )}
                  >
                    <Tooltip
                      title={
                        isPreferred
                          ? t("models.clearPreferred")
                          : t("models.setAsPreferred")
                      }
                    >
                      <Button
                        type="text"
                        size="small"
                        loading={isLoading}
                        className={cn(
                          "shrink-0 !text-base !text-[var(--muted-foreground)] hover:!text-[var(--warning)]",
                          isPreferred &&
                            "!text-[var(--warning)]",
                        )}
                        onClick={() => void handleSetPreferred(m)}
                        icon={
                          <Star
                            size={14}
                            fill={isPreferred ? "currentColor" : "none"}
                          />
                        }
                      />
                    </Tooltip>

                    <div className={POOL_MODEL_INFO_CLASS}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={POOL_MODEL_NAME_CLASS}
                          title={modelOptionLabel(m)}
                        >
                          {modelOptionLabel(m)}
                        </span>
                        {isPreferred ? (
                          <Tag className="me-0 flex-none text-[11px] leading-[18px]">
                            {t("models.preferredBadge")}
                          </Tag>
                        ) : null}
                      </span>
                    </div>

                    {capTags}
                    {renderReasoningPreference(m, key)}

                    {canTest && (
                      <div className={POOL_MODEL_ACTIONS_CLASS}>
                        {isTesting ? (
                          <Button type="text" size="small" loading />
                        ) : testState === "success" ? (
                          <Check size={14} style={{ color: "#52c41a" }} />
                        ) : testState === "failure" ? (
                          <X size={14} style={{ color: "#ff4d4f" }} />
                        ) : (
                          <Tooltip title={t("models.testConnection")}>
                            <Button
                              type="text"
                              size="small"
                              icon={<Zap size={14} />}
                              onClick={() => void handleTestModel(m)}
                            />
                          </Tooltip>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
