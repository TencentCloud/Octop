/**
 * ProviderCard — admin card for one ProviderRow.
 *
 * All providers are admin-managed. Local runtimes cannot be deleted.
 */
import { useEffect, useState } from "react";
import { Button, Card, Switch, Tooltip, cn, message, Modal } from "@octop/ui";

import { Pencil, Trash2, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { parseApiError } from "@/utils/apiError";
import { ollamaModelApi } from "@/api/modules/ollamaModel";
import {
  CODEX_PROVIDER_NAME,
  isOllamaProviderRow,
  isOnnxProviderRow,
} from "../../presetUtils";
import type { ProviderRow } from "../../useProviders";
import { providerDisplayName, providerHasCredential } from "../../useProviders";
import { ProviderConfigModal } from "../modals/ProviderConfigModal";
import { getProviderLogo, customProviderLogo } from "@/assets/providers";
import {
  OctopCard,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import {
  CARD_ACTION_BTN_CLASS,
  CARD_ACTIONS_CLASS,
  CARD_ACTIONS_LEFT_CLASS,
  CARD_ACTIONS_RIGHT_CLASS,
  CARD_CONTENT_CLASS,
  CARD_HEADER_CLASS,
  CARD_INFO_CLASS,
  CARD_NAME_CLASS,
  CATALOG_FACTS_CLASS,
  CATALOG_LOGO_CLASS,
  INFO_EMPTY_CLASS,
  INFO_LABEL_CLASS,
  INFO_ROW_CLASS,
  INFO_VALUE_CLASS,
  PROVIDER_CARD_CLASS,
  PROVIDER_CARD_ENABLED_CLASS,
  PROVIDER_CARD_ENABLED_HOVER_CLASS,
  PROVIDER_CARD_HOVER_CLASS,
  PROVIDER_CARD_NORMAL_CLASS,
  PROVIDER_LOGO_CLASS,
  STATUS_CONTAINER_CLASS,
  STATUS_DOT_ACTIVE_CLASS,
  STATUS_DOT_CLASS,
  STATUS_DOT_CONFIGURED_CLASS,
  STATUS_DOT_INACTIVE_CLASS,
  STATUS_TEXT_CLASS,
  STATUS_TEXT_CONFIGURED_CLASS,
  STATUS_TEXT_DISABLED_CLASS,
  STATUS_TEXT_ENABLED_CLASS,
} from "../../modelStyles";

interface ProviderCardProps {
  provider: ProviderRow;
  onSaved: () => void | Promise<void>;
  isHover: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  /** API path prefix for PATCH/DELETE/test. Defaults to "/admin/providers". */
  apiPrefix?: string;
  /** Expert-style catalog card. Chat models keep the existing card. */
  catalog?: boolean;
  /** Explicit preset logo id (preferred over fuzzy lookup by provider.name). */
  logoId?: string;
}

export function ProviderCard({
  provider,
  onSaved,
  isHover,
  onMouseEnter,
  onMouseLeave,
  apiPrefix = "/admin/providers",
  catalog = false,
  logoId,
}: ProviderCardProps) {
  const { t } = useTranslation();
  const [modalOpen, setModalOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [serviceEnabled, setServiceEnabled] = useState(false);
  const [serviceRunning, setServiceRunning] = useState(false);
  const [serviceBusy, setServiceBusy] = useState(false);

  const isOllama = isOllamaProviderRow(provider);
  const isOnnx = isOnnxProviderRow(provider);
  const isLocalRuntime = isOllama || isOnnx;

  const isCodexOAuth = provider.name === CODEX_PROVIDER_NAME;
  // Legacy device-flow credentials require sign-in before they can be used.
  const hasApiKey =
    providerHasCredential(provider) &&
    !(
      isCodexOAuth &&
      provider.base_url?.includes("chatgpt.com/backend-api/codex")
    );
  /** green = ready, blue = configured but off, gray = missing credentials */
  const statusTone: "active" | "configured" | "inactive" = !hasApiKey
    ? "inactive"
    : provider.enabled
      ? "active"
      : "configured";
  const statusReady = statusTone === "active";
  const statusLabel =
    statusTone === "active"
      ? t("models.statusReady")
      : statusTone === "configured"
        ? t("models.statusConfigured")
        : isCodexOAuth
          ? t("models.unauthorized")
          : t("models.statusNeedsKey");

  const handleTestConnection = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setTesting(true);
    try {
      // NOTE: request() auto-prefixes /api. Pass the bare path —
      // a previous bug at this call site double-prefixed.
      const result = await request<{
        ok: boolean;
        latency_ms?: number;
        error?: string;
      }>(`${apiPrefix}/${provider.id}/test`, { method: "POST" });
      if (result.ok) {
        const latency =
          result.latency_ms != null
            ? t("models.testConnectionLatency", { time: result.latency_ms })
            : "";
        message.success(
          t("models.testConnectionSuccess", {
            name: providerDisplayName(provider),
            latency,
          }),
        );
      } else {
        message.error(
          t("models.testConnectionFailed", {
            error: result.error ?? "unknown",
          }),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      message.error(t("models.testConnectionFailed", { error: msg }));
    } finally {
      setTesting(false);
    }
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    const label = providerDisplayName(provider);
    Modal.confirm({
      title: t("models.deleteProviderTitle"),
      content: t("models.deleteProviderConfirmSimple", { name: label }),
      okText: t("common.delete"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          await request(`${apiPrefix}/${provider.id}`, { method: "DELETE" });
          message.success(t("models.providerDeletedSimple", { name: label }));
          await onSaved();
        } catch (err) {
          const parsed = parseApiError(err);
          const references = parsed?.details?.references;
          if (Array.isArray(references) && references.length > 0) {
            Modal.error({
              title: t("models.deleteProviderBlockedTitle"),
              content: (
                <div>
                  <p>{t("apiErrors.PROVIDER_REFERENCED")}</p>
                  <ul>
                    {references.map((item, index) => {
                      const text =
                        item &&
                        typeof item === "object" &&
                        "text" in item &&
                        typeof item.text === "string"
                          ? item.text
                          : "";
                      return <li key={`${text}-${index}`}>{text}</li>;
                    })}
                  </ul>
                </div>
              ),
            });
            return;
          }
          message.error(
            err instanceof Error
              ? err.message
              : t("models.deleteProviderFailedSimple"),
          );
        }
      },
    });
  };

  const handleToggle = async (next: boolean) => {
    setToggling(true);
    try {
      await request(`${apiPrefix}/${provider.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: next }),
      });
      await onSaved();
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("models.toggleStateFailed"),
      );
    } finally {
      setToggling(false);
    }
  };

  // Real keys are not returned. Placeholders (onnx / ollama) may still be present.
  const maskedKey = (() => {
    if (provider.api_key) {
      const k = provider.api_key;
      if (k.length <= 10) return "•".repeat(k.length);
      return `${k.slice(0, 4)}${"•".repeat(6)}${k.slice(-4)}`;
    }
    return provider.api_key_set ? "••••••••" : null;
  })();

  // Prefer explicit preset logoId, then lookup by name/slug, then fall back to custom logo.
  // Provider names like "DeepSeek" → "deepseek", "Tencent Cloud Coding Plan" → try both.
  const nameSlug = provider.name.toLowerCase().replace(/\s+/g, "-");
  const logo =
    (logoId ? getProviderLogo(logoId) : undefined) ??
    getProviderLogo(isCodexOAuth ? "openai" : provider.name) ??
    getProviderLogo(provider.name.toLowerCase()) ??
    getProviderLogo(nameSlug) ??
    customProviderLogo;
  const models = provider.models ?? [];

  useEffect(() => {
    if (!isOllama) return;
    let cancelled = false;
    void (async () => {
      try {
        const st = await ollamaModelApi.getService();
        if (!cancelled) {
          setServiceEnabled(st.enabled);
          setServiceRunning(st.running);
        }
      } catch {
        if (!cancelled) {
          setServiceEnabled(false);
          setServiceRunning(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOllama, provider.id]);

  const handleServiceToggle = async (next: boolean) => {
    if (!isOllama) return;
    setServiceBusy(true);
    try {
      const st = await ollamaModelApi.setService(next);
      setServiceEnabled(st.enabled);
      setServiceRunning(st.running);
      message.success(
        next
          ? t("models.localServiceStarted")
          : t("models.localServiceStopped"),
      );
    } catch (err) {
      message.error(
        err instanceof Error
          ? err.message
          : t("models.localServiceToggleFailed"),
      );
    } finally {
      setServiceBusy(false);
    }
  };

  const facts = (
    <div className={catalog ? CATALOG_FACTS_CLASS : CARD_INFO_CLASS}>
      {isCodexOAuth ? (
        <div className={INFO_ROW_CLASS}>
          <span className={INFO_LABEL_CLASS}>{t("models.kindLabel")}</span>
          <span className={INFO_VALUE_CLASS}>ChatGPT OAuth</span>
        </div>
      ) : (
        <>
          <div className={INFO_ROW_CLASS}>
            <span className={INFO_LABEL_CLASS}>Base URL:</span>
            {provider.base_url ? (
              <span className={INFO_VALUE_CLASS} title={provider.base_url}>
                {provider.base_url}
              </span>
            ) : (
              <span className={INFO_EMPTY_CLASS}>{t("models.notSet")}</span>
            )}
          </div>
          <div className={INFO_ROW_CLASS}>
            <span className={INFO_LABEL_CLASS}>API Key:</span>
            {maskedKey ? (
              <span className={INFO_VALUE_CLASS}>{maskedKey}</span>
            ) : (
              <span className={INFO_EMPTY_CLASS}>{t("models.notSet")}</span>
            )}
          </div>
        </>
      )}
      <div className={INFO_ROW_CLASS}>
        <span className={INFO_LABEL_CLASS}>{t("models.model")}:</span>
        {models.length > 0 ? (
          <span className={INFO_VALUE_CLASS}>
            {t("models.modelsCount", { count: models.length })}
          </span>
        ) : (
          <span className={INFO_EMPTY_CLASS}>{t("models.noModels")}</span>
        )}
      </div>
      {provider.note && (
        <div className={INFO_ROW_CLASS}>
          <span className={INFO_LABEL_CLASS}>
            {t("models.noteLabelShort")}:
          </span>
          <span className={INFO_VALUE_CLASS} title={provider.note}>
            {provider.note}
          </span>
        </div>
      )}
    </div>
  );

  const stateTone =
    statusTone === "active"
      ? "success"
      : statusTone === "configured"
        ? "info"
        : "neutral";

  if (catalog) {
    return (
      <>
        <OctopCard
          clickable
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onClick={() => setModalOpen(true)}
          style={provider.enabled ? undefined : { opacity: 0.85 }}
        >
          <OctopCardHeader centered>
            <OctopCardIcon style={{ background: "transparent" }}>
              <img
                src={logo}
                alt={providerDisplayName(provider)}
                className={CATALOG_LOGO_CLASS}
              />
            </OctopCardIcon>
            <OctopCardTitleBlock>
              <OctopCardNameRow>
                <OctopCardName>{providerDisplayName(provider)}</OctopCardName>
                <OctopCardState tone={stateTone}>{statusLabel}</OctopCardState>
              </OctopCardNameRow>
            </OctopCardTitleBlock>
            <OctopCardHeaderActions
              onClick={(event) => event.stopPropagation()}
            >
              <Switch
                size="small"
                checked={provider.enabled}
                loading={toggling}
                onChange={(c) => void handleToggle(c)}
              />
            </OctopCardHeaderActions>
          </OctopCardHeader>
          {facts}
          <OctopCardFooter>
            <OctopCardFooterStart>
              {isOllama ? (
                <>
                  <Tooltip title={t("models.localServiceHint")}>
                    <Switch
                      size="small"
                      checked={serviceEnabled}
                      loading={serviceBusy}
                      onChange={(c) => void handleServiceToggle(c)}
                      onClick={(_, e) => e.stopPropagation()}
                    />
                  </Tooltip>
                  <OctopCardState
                    tone={
                      serviceEnabled
                        ? serviceRunning
                          ? "success"
                          : "info"
                        : "neutral"
                    }
                  >
                    {serviceEnabled
                      ? serviceRunning
                        ? t("models.localServiceRunning")
                        : t("models.localServiceOn")
                      : t("models.localServiceOff")}
                  </OctopCardState>
                </>
              ) : (
                <OctopCardState tone={provider.enabled ? "success" : "neutral"}>
                  {provider.enabled
                    ? t("common.enabled")
                    : t("common.disabled")}
                </OctopCardState>
              )}
            </OctopCardFooterStart>
            <OctopCardFooterRight>
              {hasApiKey && !isOnnx ? (
                <Tooltip title={t("models.test")}>
                  <OctopCardIconBtn
                    aria-label={t("models.test")}
                    disabled={testing}
                    onClick={(event) => void handleTestConnection(event)}
                  >
                    <Zap size={14} />
                  </OctopCardIconBtn>
                </Tooltip>
              ) : null}
              <Tooltip title={t("models.settings")}>
                <OctopCardIconBtn
                  aria-label={t("models.settings")}
                  onClick={(event) => {
                    event.stopPropagation();
                    setModalOpen(true);
                  }}
                >
                  <Pencil size={14} />
                </OctopCardIconBtn>
              </Tooltip>
              {isLocalRuntime ? null : (
                <Tooltip title={t("common.delete")}>
                  <OctopCardIconBtn
                    danger
                    aria-label={t("common.delete")}
                    onClick={handleDelete}
                  >
                    <Trash2 size={14} />
                  </OctopCardIconBtn>
                </Tooltip>
              )}
            </OctopCardFooterRight>
          </OctopCardFooter>
        </OctopCard>
        <ProviderConfigModal
          provider={provider}
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onSaved={onSaved}
          apiPrefix={apiPrefix}
        />
      </>
    );
  }

  return (
    <>
      <Card
        hoverable
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={() => setModalOpen(true)}
        className={cn(
          PROVIDER_CARD_CLASS,
          statusReady
            ? PROVIDER_CARD_ENABLED_CLASS
            : PROVIDER_CARD_NORMAL_CLASS,
          isHover &&
            (statusReady
              ? PROVIDER_CARD_ENABLED_HOVER_CLASS
              : PROVIDER_CARD_HOVER_CLASS),
        )}
        classNames={{ body: "flex flex-col" }}
        style={provider.enabled ? undefined : { opacity: 0.85 }}
      >
        <div className={CARD_CONTENT_CLASS}>
          <div className={CARD_HEADER_CLASS}>
            <span className={CARD_NAME_CLASS}>
              {logo && (
                <img
                  src={logo}
                  alt={providerDisplayName(provider)}
                  className={PROVIDER_LOGO_CLASS}
                />
              )}
              <span title={providerDisplayName(provider)}>
                {providerDisplayName(provider)}
              </span>
            </span>
            <div className={STATUS_CONTAINER_CLASS}>
              <span
                className={cn(
                  STATUS_DOT_CLASS,
                  statusTone === "active"
                    ? STATUS_DOT_ACTIVE_CLASS
                    : statusTone === "configured"
                      ? STATUS_DOT_CONFIGURED_CLASS
                      : STATUS_DOT_INACTIVE_CLASS,
                )}
              />
              <span
                className={cn(
                  STATUS_TEXT_CLASS,
                  statusTone === "active"
                    ? STATUS_TEXT_ENABLED_CLASS
                    : statusTone === "configured"
                      ? STATUS_TEXT_CONFIGURED_CLASS
                      : STATUS_TEXT_DISABLED_CLASS,
                )}
              >
                {statusLabel}
              </span>
            </div>
          </div>

          {facts}
        </div>

        <div className={CARD_ACTIONS_CLASS}>
          <div className={CARD_ACTIONS_LEFT_CLASS}>
            {isOllama && (
              <>
                <Tooltip title={t("models.localServiceHint")}>
                  <Switch
                    size="small"
                    checked={serviceEnabled}
                    loading={serviceBusy}
                    onChange={(c) => void handleServiceToggle(c)}
                    onClick={(_, e) => e.stopPropagation()}
                  />
                </Tooltip>
                <OctopCardState
                  tone={
                    serviceEnabled
                      ? serviceRunning
                        ? "success"
                        : "info"
                      : "neutral"
                  }
                >
                  {serviceEnabled
                    ? serviceRunning
                      ? t("models.localServiceRunning")
                      : t("models.localServiceOn")
                    : t("models.localServiceOff")}
                </OctopCardState>
                <span style={{ width: 8 }} />
              </>
            )}
            <Switch
              size="small"
              checked={provider.enabled}
              loading={toggling}
              onChange={(c) => void handleToggle(c)}
              onClick={(_, e) => e.stopPropagation()}
            />
            <OctopCardState tone={provider.enabled ? "success" : "neutral"}>
              {provider.enabled ? t("common.enabled") : t("common.disabled")}
            </OctopCardState>
          </div>
          <div className={CARD_ACTIONS_RIGHT_CLASS}>
            {hasApiKey && !isOnnx && (
              <Tooltip title={t("models.test")}>
                <Button
                  type="text"
                  size="small"
                  loading={testing}
                  onClick={handleTestConnection}
                  className={CARD_ACTION_BTN_CLASS}
                  icon={<Zap size={14} />}
                />
              </Tooltip>
            )}
            <Tooltip title={t("models.settings")}>
              <Button
                type="text"
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  setModalOpen(true);
                }}
                className={CARD_ACTION_BTN_CLASS}
                icon={<Pencil size={14} />}
              />
            </Tooltip>
            {isLocalRuntime ? null : (
              <Tooltip title={t("common.delete")}>
                <Button
                  type="text"
                  size="small"
                  danger
                  onClick={handleDelete}
                  className={CARD_ACTION_BTN_CLASS}
                  icon={<Trash2 size={14} />}
                />
              </Tooltip>
            )}
          </div>
        </div>
      </Card>

      <ProviderConfigModal
        provider={provider}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={onSaved}
        apiPrefix={apiPrefix}
      />
    </>
  );
}
