/**
 * ProviderCard — admin card for one ProviderRow.
 *
 * All providers are admin-managed. Local runtimes cannot be deleted.
 */
import { useEffect, useState } from "react";
import { App, Button, Card, Switch, Tooltip } from "antd";

import { Pencil, Trash2, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { request } from "../../../../../api/request";
import { parseApiError } from "../../../../../utils/apiError";
import { ollamaModelApi } from "../../../../../api/modules/ollamaModel";
import { onnxModelApi } from "../../../../../api/modules/onnxModel";
import {
  CODEX_PROVIDER_NAME,
  isOllamaProviderRow,
  isOnnxProviderRow,
} from "../../presetUtils";
import type { ProviderRow } from "../../useProviders";
import { providerDisplayName, providerHasCredential } from "../../useProviders";
import { ProviderConfigModal } from "../modals/ProviderConfigModal";
import {
  getProviderLogo,
  customProviderLogo,
} from "../../../../../assets/providers";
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
} from "../../../../../components/OctopCard";
import styles from "../../index.module.less";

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
}

export function ProviderCard({
  provider,
  onSaved,
  isHover,
  onMouseEnter,
  onMouseLeave,
  apiPrefix = "/admin/providers",
  catalog = false,
}: ProviderCardProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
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
    modal.confirm({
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
            modal.error({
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

  // Try lookup by name, lowercase name, then fall back to custom logo.
  // Provider names like "DeepSeek" → "deepseek", "Tencent Cloud Coding Plan" → try both.
  const nameSlug = provider.name.toLowerCase().replace(/\s+/g, "-");
  const logo =
    getProviderLogo(isCodexOAuth ? "openai" : provider.name) ??
    getProviderLogo(provider.name.toLowerCase()) ??
    getProviderLogo(nameSlug) ??
    customProviderLogo;
  const models = provider.models ?? [];

  useEffect(() => {
    if (!isLocalRuntime) return;
    let cancelled = false;
    void (async () => {
      try {
        if (isOllama) {
          const st = await ollamaModelApi.getService();
          if (!cancelled) {
            setServiceEnabled(st.enabled);
            setServiceRunning(st.running);
          }
        } else if (isOnnx) {
          const st = await onnxModelApi.getStatus();
          if (!cancelled) {
            setServiceEnabled(st.enabled);
            setServiceRunning(st.ready || st.enabled);
          }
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
  }, [isLocalRuntime, isOllama, isOnnx, provider.id]);

  const handleServiceToggle = async (next: boolean) => {
    setServiceBusy(true);
    try {
      if (isOllama) {
        const st = await ollamaModelApi.setService(next);
        setServiceEnabled(st.enabled);
        setServiceRunning(st.running);
      } else if (isOnnx) {
        const st = await onnxModelApi.setService(next);
        setServiceEnabled(st.enabled);
        setServiceRunning(st.ready || st.enabled);
      }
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
    <div className={catalog ? styles.catalogFacts : styles.cardInfo}>
      {isCodexOAuth ? (
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>{t("models.kindLabel")}</span>
          <span className={styles.infoValue}>ChatGPT OAuth</span>
        </div>
      ) : (
        <>
          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>Base URL:</span>
            {provider.base_url ? (
              <span className={styles.infoValue} title={provider.base_url}>
                {provider.base_url}
              </span>
            ) : (
              <span className={styles.infoEmpty}>{t("models.notSet")}</span>
            )}
          </div>
          <div className={styles.infoRow}>
            <span className={styles.infoLabel}>API Key:</span>
            {maskedKey ? (
              <span className={styles.infoValue}>{maskedKey}</span>
            ) : (
              <span className={styles.infoEmpty}>{t("models.notSet")}</span>
            )}
          </div>
        </>
      )}
      <div className={styles.infoRowModels}>
        <span className={styles.infoLabel}>{t("models.model")}:</span>
        {models.length > 0 ? (
          <span className={styles.infoValue}>
            {t("models.modelsCount", { count: models.length })}
          </span>
        ) : (
          <span className={styles.infoEmpty}>{t("models.noModels")}</span>
        )}
      </div>
      {provider.note && (
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>
            {t("models.noteLabelShort")}:
          </span>
          <span className={styles.infoValue} title={provider.note}>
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
                className={styles.catalogLogo}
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
              {isLocalRuntime ? (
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
                  {serviceEnabled ? (
                    <OctopCardState tone={serviceRunning ? "success" : "info"}>
                      {serviceRunning
                        ? t("models.localServiceRunning")
                        : t("models.localServiceOn")}
                    </OctopCardState>
                  ) : (
                    <span className={styles.cardActionsStatus}>
                      {t("models.localServiceOff")}
                    </span>
                  )}
                </>
              ) : provider.enabled ? (
                <OctopCardState tone="success">
                  {t("common.enabled")}
                </OctopCardState>
              ) : (
                <span className={styles.cardActionsStatus}>
                  {t("common.disabled")}
                </span>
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
        className={cx(
          styles.providerCard,
          isHover && styles.hover,
          !isHover && statusReady && styles.enabled,
          !isHover && !statusReady && styles.normal,
        )}
        style={provider.enabled ? undefined : { opacity: 0.85 }}
      >
        <div className={styles.cardContent}>
          <div className={styles.cardHeader}>
            <span className={styles.cardName}>
              {logo && (
                <img
                  src={logo}
                  alt={providerDisplayName(provider)}
                  className={styles.providerLogo}
                />
              )}
              <span title={providerDisplayName(provider)}>
                {providerDisplayName(provider)}
              </span>
            </span>
            <div className={styles.statusContainer}>
              <span
                className={cx(
                  styles.statusDot,
                  statusTone === "active"
                    ? styles.active
                    : statusTone === "configured"
                    ? styles.configured
                    : styles.inactive,
                )}
              />
              <span
                className={cx(
                  styles.statusText,
                  statusTone === "active"
                    ? styles.enabled
                    : statusTone === "configured"
                    ? styles.configured
                    : styles.disabled,
                )}
              >
                {statusLabel}
              </span>
            </div>
          </div>

          {facts}
        </div>

        <div className={styles.cardActions}>
          <div className={styles.cardActionsLeft}>
            {isLocalRuntime && (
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
                {serviceEnabled ? (
                  <OctopCardState tone={serviceRunning ? "success" : "info"}>
                    {serviceRunning
                      ? t("models.localServiceRunning")
                      : t("models.localServiceOn")}
                  </OctopCardState>
                ) : (
                  <span className={styles.cardActionsStatus}>
                    {t("models.localServiceOff")}
                  </span>
                )}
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
            {provider.enabled ? (
              <OctopCardState tone="success">
                {t("common.enabled")}
              </OctopCardState>
            ) : (
              <span className={styles.cardActionsStatus}>
                {t("common.disabled")}
              </span>
            )}
          </div>
          <div className={styles.cardActionsRight}>
            {hasApiKey && !isOnnx && (
              <Tooltip title={t("models.test")}>
                <Button
                  type="text"
                  size="small"
                  loading={testing}
                  onClick={handleTestConnection}
                  className={styles.cardActionBtn}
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
                className={styles.cardActionBtn}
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
                  className={styles.cardActionBtn}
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
