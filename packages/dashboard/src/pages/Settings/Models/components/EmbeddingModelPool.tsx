/**
 * EmbeddingModelPool — list all enabled embedding models (no preferred/default).
 */
import { useMemo, useState } from "react";
import { Check, Info, X, Zap } from "lucide-react";
import { Button, Empty, Space, Tag, Tooltip } from "@/ui";
import { Link } from "react-router-dom";
import { message } from "@/utils/message";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { request } from "../../../../api/request";
import type { ProviderModel, ProviderRow } from "../useProviders";
import { isEmbeddingModel, providerHasCredential } from "../useProviders";
import { isOnnxProviderRow } from "../presetUtils";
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
  POOL_SECTION_FLASH_CLASS,
  SLOT_TITLE_CLASS,
} from "../modelStyles";

interface EmbeddingModelPoolProps {
  providers: ProviderRow[];
  /** Brief highlight after a provider/model save. */
  flash?: boolean;
  showServicesCta?: boolean;
  onScrollToServices?: () => void;
}

interface PoolEntry {
  providerId: number;
  providerName: string;
  providerDisplayName: string;
  providerKind: string;
  model: ProviderModel;
}

interface Grouped {
  providerId: number;
  providerName: string;
  providerDisplayName: string;
  providerKind: string;
  models: ProviderModel[];
}

export function EmbeddingModelPool({
  providers,
  flash = false,
  showServicesCta = false,
  onScrollToServices,
}: EmbeddingModelPoolProps) {
  const { t } = useTranslation();
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Map<string, "success" | "failure">
  >(new Map());

  const entries = useMemo(() => {
    const out: PoolEntry[] = [];
    for (const provider of providers) {
      if (!providerHasCredential(provider)) continue;
      const onnx = isOnnxProviderRow(provider);
      // ONNX has no service switch. A downloaded model that is turned on in
      // the catalog is enough; knowledge bases pick the model separately.
      if (!onnx && !provider.enabled) continue;
      if (!onnx && !provider.base_url) continue;
      const embeddingLane = onnx || provider.purpose === "embedding";
      for (const model of provider.models ?? []) {
        if (model.enabled === false || !model.id.trim()) continue;
        if (!isEmbeddingModel(model, embeddingLane)) continue;
        out.push({
          providerId: provider.id,
          providerName: provider.name,
          providerDisplayName: provider.display_name?.trim() || provider.name,
          providerKind: provider.kind,
          model,
        });
      }
    }
    return out;
  }, [providers]);

  const grouped = useMemo(() => {
    const map = new Map<number, Grouped>();
    for (const entry of entries) {
      let group = map.get(entry.providerId);
      if (!group) {
        group = {
          providerId: entry.providerId,
          providerName: entry.providerName,
          providerDisplayName: entry.providerDisplayName,
          providerKind: entry.providerKind,
          models: [],
        };
        map.set(entry.providerId, group);
      }
      group.models.push(entry.model);
    }
    return Array.from(map.values());
  }, [entries]);

  const handleTest = async (entry: PoolEntry) => {
    const key = `${entry.providerName}/${entry.model.id}`;
    setTestingKey(key);
    try {
      const result = await request<{
        ok: boolean;
        latency_ms?: number;
        error?: string;
      }>(`/admin/providers/${entry.providerId}/test`, {
        method: "POST",
        body: JSON.stringify({ model_id: entry.model.id, embedding: true }),
      });
      if (result.ok) {
        message.success(
          t("models.testSuccess", {
            name: entry.model.name || entry.model.id,
            time: result.latency_ms ?? 0,
          }),
        );
        setTestResults((prev) => new Map(prev).set(key, "success"));
        window.setTimeout(() => {
          setTestResults((prev) => {
            const next = new Map(prev);
            next.delete(key);
            return next;
          });
        }, 2500);
      } else {
        message.error(
          t("models.testFailed", { error: result.error ?? "unknown" }),
        );
        setTestResults((prev) => new Map(prev).set(key, "failure"));
        // Keep failure icon until the next test attempt.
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
    }
  };

  const sectionClass = cn(
    POOL_SECTION_CLASS,
    flash && POOL_SECTION_FLASH_CLASS,
  );

  if (entries.length === 0) {
    return (
      <div className={sectionClass}>
        <div className={POOL_HEADER_CLASS}>
          <div className={POOL_HEADER_LEFT_CLASS}>
            <h3 className={SLOT_TITLE_CLASS}>
              {t("models.embeddingModelPool")}
            </h3>
            <Tooltip title={t("models.embeddingModelPoolTooltip")}>
              <Info size={14} className={POOL_INFO_ICON_CLASS} />
            </Tooltip>
          </div>
        </div>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="mx-auto flex max-w-[360px] flex-col items-center gap-3">
              <p className="m-0 text-sm leading-[1.5] text-muted-foreground">
                {t("models.embeddingModelPoolEmpty")}
              </p>
              {showServicesCta ? (
                <Space wrap className="justify-center">
                  <Button type="primary" onClick={onScrollToServices}>
                    {t("models.embeddingPoolCtaServices")}
                  </Button>
                </Space>
              ) : null}
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className={sectionClass}>
      <div className={POOL_HEADER_CLASS}>
        <div className={POOL_HEADER_LEFT_CLASS}>
          <h3 className={SLOT_TITLE_CLASS}>{t("models.embeddingModelPool")}</h3>
          <Tooltip title={t("models.embeddingModelPoolTooltip")}>
            <Info size={14} className={POOL_INFO_ICON_CLASS} />
          </Tooltip>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <Link
            to="/knowledge-bases"
            className="text-xs whitespace-nowrap text-muted-foreground no-underline hover:text-primary"
          >
            {t("models.embeddingPoolKnowledgeLink")}
          </Link>
          <Tag color="green" className={POOL_COUNT_TAG_CLASS}>
            {t("models.modelCount", { count: entries.length })}
          </Tag>
        </div>
      </div>
      <p className={POOL_DESC_CLASS}>{t("models.embeddingModelPoolDesc")}</p>
      <div className={POOL_LIST_CLASS}>
        {grouped.map((group) => (
          <div key={group.providerId} className={POOL_GROUP_CLASS}>
            <div className={POOL_GROUP_HEADER_CLASS}>
              <div className={POOL_GROUP_HEADER_LEFT_CLASS}>
                <span className={POOL_GROUP_NAME_CLASS}>
                  {group.providerDisplayName}
                </span>
                <Tag className={POOL_GROUP_KIND_CLASS}>
                  {group.providerKind}
                </Tag>
              </div>
              <span className={POOL_GROUP_COUNT_CLASS}>
                {group.models.length} {t("models.modelUnit")}
              </span>
            </div>
            <div className={POOL_GROUP_MODELS_CLASS}>
              {group.models.map((model) => {
                const key = `${group.providerName}/${model.id}`;
                const isTesting = testingKey === key;
                const testState = testResults.get(key);
                return (
                  <div key={key} className={POOL_MODEL_ROW_CLASS}>
                    <div className={POOL_MODEL_INFO_CLASS}>
                      <span
                        className={POOL_MODEL_NAME_CLASS}
                        title={model.name || model.id}
                      >
                        {model.name || model.id}
                      </span>
                      {model.id !== model.name && model.name ? (
                        <span className="overflow-hidden font-mono text-[11px] text-ellipsis whitespace-nowrap text-muted-foreground">
                          {model.id}
                        </span>
                      ) : null}
                    </div>
                    <div className={POOL_MODEL_ACTIONS_CLASS}>
                      {isTesting ? (
                        <Button type="text" size="small" loading />
                      ) : testState === "success" ? (
                        <Tooltip title={t("models.testConnection")}>
                          <Check size={14} style={{ color: "#52c41a" }} />
                        </Tooltip>
                      ) : testState === "failure" ? (
                        <Tooltip title={t("models.embeddingPoolRetest")}>
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<X size={14} />}
                            onClick={() =>
                              void handleTest({
                                providerId: group.providerId,
                                providerName: group.providerName,
                                providerDisplayName: group.providerDisplayName,
                                providerKind: group.providerKind,
                                model,
                              })
                            }
                          />
                        </Tooltip>
                      ) : (
                        <Tooltip title={t("models.testConnection")}>
                          <Button
                            type="text"
                            size="small"
                            icon={<Zap size={14} />}
                            onClick={() =>
                              void handleTest({
                                providerId: group.providerId,
                                providerName: group.providerName,
                                providerDisplayName: group.providerDisplayName,
                                providerKind: group.providerKind,
                                model,
                              })
                            }
                          />
                        </Tooltip>
                      )}
                    </div>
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
