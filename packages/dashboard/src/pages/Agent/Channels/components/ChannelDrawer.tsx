import {
  Alert,
  Button,
  Form,
  Input,
  Popconfirm,
  Segmented,
  Select,
  Spin,
  cn,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  type FormInstance,
} from "@octop/ui";
import { Activity } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ManagedConnectorAlert } from "./ManagedConnectorAlert";
import {
  isPluginChannelKind,
  CHANNEL_FIELDS,
  CHANNEL_ICONS,
  CHANNEL_KEYS,
  CHANNEL_LABELS,
  CHANNEL_DESCRIPTIONS,
  CHANNEL_LABEL_KEYS,
  CHANNEL_URLS,
  DEFAULT_CHANNEL_DISPLAY_CONFIG,
  applyQqChannelSaveConfig,
  DEFAULT_QQ_GROUP_CONTEXT_CONFIG,
  normalizeChannelFieldValue,
  normalizeQqGroupContextConfig,
  type ChannelKey,
} from "@/constants/channels";
import type { ChannelRow } from "../useChannels";
import { channelApi } from "@/api/modules/channel";
import {
  DisplaySettingsFields,
  FormItemForField,
  QqGroupContextPolicyFields,
  type ChannelFormValues,
} from "./ChannelDrawerFields";
import { ChannelQrPanels } from "./ChannelQrPanels";
import {
  YUANBAO_DEFAULT_API_DOMAIN,
  YUANBAO_DEFAULT_WS_URL,
  type QrPhase,
} from "./channelQrShared";
import { useChannelQrFlows } from "./useChannelQrFlows";

export type { ChannelFormValues };
export { FormItemForField };

import {
  clearFormDraft,
  loadFormDraft,
  saveFormDraft,
} from "@/utils/formDraft";

/** QR auto-save keys (module-wide) so Strict Mode remounts don't double-submit. */
const QR_AUTOSAVE_TTL_MS = 10 * 60 * 1000;
const qrAutoSavedAt = new Map<string, number>();

function hasRecentQrAutoSave(key: string): boolean {
  const at = qrAutoSavedAt.get(key);
  if (at == null) return false;
  if (Date.now() - at > QR_AUTOSAVE_TTL_MS) {
    qrAutoSavedAt.delete(key);
    return false;
  }
  return true;
}

function markQrAutoSave(key: string) {
  qrAutoSavedAt.set(key, Date.now());
  if (qrAutoSavedAt.size <= 64) return;
  const cutoff = Date.now() - QR_AUTOSAVE_TTL_MS;
  for (const [k, t] of qrAutoSavedAt) {
    if (t < cutoff) qrAutoSavedAt.delete(k);
  }
}

function clearQrAutoSave(key: string) {
  qrAutoSavedAt.delete(key);
}

// Channels that support QR quick-config
const QUICK_CONFIG_CHANNELS: ChannelKey[] = [
  "qq",
  "wecom",
  "weixin",
  "dingtalk",
  "feishu",
  "yuanbao",
];

interface ChannelDrawerProps {
  open: boolean;
  editing: ChannelRow | null;
  loadingConfig: boolean;
  initialValues: ChannelFormValues | undefined;
  secretsSet?: string[];
  form: FormInstance<ChannelFormValues>;
  saving: boolean;
  onDelete?: () => void;
  deleting?: boolean;
  onClose: () => void;
  onSubmit: (
    kind: ChannelKey,
    name: string,
    config: Record<string, unknown>,
    enabled: boolean,
  ) => Promise<boolean>;
  onProvisioned: () => void;
  onTest?: () => void;
  testing?: boolean;
  agentId: string;
}

export function ChannelDrawer({
  open,
  editing,
  loadingConfig,
  initialValues,
  form,
  saving,
  onDelete,
  deleting,
  onClose,
  onSubmit,
  onProvisioned,
  onTest,
  testing,
  agentId,
  secretsSet = [],
}: ChannelDrawerProps) {
  const { t } = useTranslation();
  const allowAllDiscordChannels =
    Form.useWatch("allow_all_channels", form) !== false;
  const slackReplyInThread = Form.useWatch("reply_in_thread", form) !== false;
  const isEdit = editing !== null;
  const [selectedKind, setSelectedKind] = useState<ChannelKey>(
    initialValues?.kind ?? "feishu",
  );
  const [configMode, setConfigMode] = useState<"quick" | "manual">("quick");
  const [qrState, setQrState] = useState<QrPhase>({ phase: "idle" });
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qrSessionRef = useRef(0);
  const autoSaveTriggeredRef = useRef(false);
  const [autoSaveFailed, setAutoSaveFailed] = useState(false);

  const supportsQuickConfig = QUICK_CONFIG_CHANNELS.includes(selectedKind);
  // weixin has no manual form — always quick-only
  const isQuickOnly = selectedKind === "weixin";
  const draftScope = editing
    ? `channel:${editing.id}`
    : selectedKind
      ? `channel:new:${selectedKind}`
      : "";
  const restoringDraftRef = useRef(false);

  const stopPolling = useCallback(() => {
    // Invalidate pending generation/poll requests as well as the timer.
    qrSessionRef.current += 1;
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const resetQr = useCallback(() => {
    stopPolling();
    autoSaveTriggeredRef.current = false;
    setAutoSaveFailed(false);
    setQrState({ phase: "idle" });
  }, [stopPolling]);

  useEffect(() => {
    if (!open) {
      resetQr();
      setConfigMode("quick");
    }
  }, [open, resetQr]);

  useEffect(() => {
    if (open && initialValues?.kind) {
      setSelectedKind(initialValues.kind);
    }
  }, [open, initialValues?.kind]);

  // Only wipe an in-flight QR when the kind actually changes while the drawer
  // is already open. A blanket `[selectedKind]` reset races the open-time
  // kickoff: QR appears, kind sync/draft fires, resetQr hides it, and a second
  // start often never gets a new qr_url.
  const kindWhileOpenRef = useRef<ChannelKey | null>(null);
  useEffect(() => {
    if (!open) {
      kindWhileOpenRef.current = null;
      return;
    }
    if (kindWhileOpenRef.current === null) {
      kindWhileOpenRef.current = selectedKind;
      return;
    }
    if (kindWhileOpenRef.current === selectedKind) return;
    kindWhileOpenRef.current = selectedKind;
    resetQr();
  }, [open, selectedKind, resetQr]);

  // Restore session draft after server/default values are applied.
  useEffect(() => {
    if (!open || loadingConfig || !draftScope) return;
    if (form.getFieldValue("kind") !== selectedKind) return;
    const draft = loadFormDraft<ChannelFormValues>(draftScope);
    // Older versions saved the new kind under the previous kind's scope.
    if (!draft || (draft.kind && draft.kind !== selectedKind)) return;
    restoringDraftRef.current = true;
    form.setFieldsValue(draft);
    if (draft.kind) setSelectedKind(draft.kind);
    restoringDraftRef.current = false;
  }, [open, loadingConfig, draftScope, form, selectedKind]);

  const {
    startQqQr,
    startWecomQr,
    startWeixinQr,
    startDingtalkQr,
    startFeishuCreator,
    startYuanbaoCreator,
  } = useChannelQrFlows({
    stopPolling,
    qrSessionRef,
    setQrState,
    agentId,
    pollTimerRef,
    t,
    onProvisioned,
    open,
    isEdit,
    loadingConfig,
    configMode,
    selectedKind,
    qrState,
    form,
    initialKind: initialValues?.kind,
  });

  // ── Form ────────────────────────────────────────────────────────────────
  const fields = CHANNEL_FIELDS[selectedKind];
  const hasSchema = !!fields && fields.length > 0;
  const labelKey = CHANNEL_LABEL_KEYS[selectedKind];
  const kindLabel = labelKey ? t(labelKey) : CHANNEL_LABELS[selectedKind];
  const introUrl = CHANNEL_URLS[selectedKind];

  const getDisplayConfig = useCallback((): Pick<
    ChannelFormValues,
    "response_mode" | "show_thinking" | "show_tool_hints"
  > => {
    const values = form.getFieldsValue([
      "response_mode",
      "show_thinking",
      "show_tool_hints",
    ]);
    return {
      response_mode:
        values.response_mode ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.response_mode,
      show_thinking:
        values.show_thinking ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_thinking,
      show_tool_hints:
        values.show_tool_hints ??
        DEFAULT_CHANNEL_DISPLAY_CONFIG.show_tool_hints,
    };
  }, [form]);

  const mergeDisplayConfig = useCallback(
    (config: Record<string, unknown>) => {
      const next = { ...config, ...getDisplayConfig() };
      applyQqChannelSaveConfig(next, selectedKind);
      return next;
    },
    [getDisplayConfig, selectedKind],
  );

  const getQqGroupContextConfig = useCallback(
    () =>
      normalizeQqGroupContextConfig(
        form.getFieldValue("group_context") ?? DEFAULT_QQ_GROUP_CONTEXT_CONFIG,
      ),
    [form],
  );

  const submitChannel = useCallback(
    async (
      kind: ChannelKey,
      name: string,
      config: Record<string, unknown>,
      /** When set, overrides the form enabled switch (QR bind always enables). */
      enabledOverride?: boolean,
    ): Promise<boolean> => {
      const enabled =
        enabledOverride !== undefined
          ? enabledOverride
          : (form.getFieldValue("enabled") ?? false);
      const ok = await onSubmit(kind, name, config, enabled);
      if (ok) clearFormDraft(draftScope);
      return ok;
    },
    [form, onSubmit, draftScope],
  );

  // Auto-save when QR quick-config completes — channel is usable immediately.
  useEffect(() => {
    if (!open || isEdit || saving || autoSaveTriggeredRef.current) return;

    const s = qrState;
    let payload: {
      kind: ChannelKey;
      name: string;
      config: Record<string, unknown>;
    } | null = null;
    let dedupeKey: string | null = null;

    if (s.phase === "wecom_success") {
      dedupeKey = `wecom:${s.botId}:${s.secret}`;
      payload = {
        kind: "wecom",
        name: "wecom",
        config: mergeDisplayConfig({ bot_id: s.botId, secret: s.secret }),
      };
    } else if (s.phase === "qq_success") {
      dedupeKey = `qq:${s.appId}:${s.secret}`;
      payload = {
        kind: "qq",
        name: "qq",
        config: mergeDisplayConfig({
          app_id: s.appId,
          secret: s.secret,
          group_context: getQqGroupContextConfig(),
        }),
      };
    } else if (s.phase === "weixin_success") {
      dedupeKey = `weixin:${s.accountId}:${s.token}`;
      payload = {
        kind: "weixin",
        name: "weixin",
        config: mergeDisplayConfig({
          accounts: [
            {
              account_id: s.accountId || "weixin",
              token: s.token,
              base_url: s.baseUrl || "https://ilinkai.weixin.qq.com",
              bot_uin: s.accountId || "",
            },
          ],
          bot_uin: s.accountId || "",
          token: s.token,
          base_url: s.baseUrl || "https://ilinkai.weixin.qq.com",
        }),
      };
    } else if (s.phase === "feishu_done") {
      dedupeKey = `feishu:${s.appId}:${s.appSecret}`;
      payload = {
        kind: "feishu",
        name: "feishu",
        config: mergeDisplayConfig({
          app_id: s.appId,
          app_secret: s.appSecret,
          ...(s.openId ? { open_id: s.openId } : {}),
        }),
      };
    } else if (s.phase === "yuanbao_done") {
      dedupeKey = `yuanbao:${s.appKey}:${s.appSecret}`;
      payload = {
        kind: "yuanbao",
        name: "yuanbao",
        config: mergeDisplayConfig({
          app_key: s.appKey,
          app_secret: s.appSecret,
          api_domain: YUANBAO_DEFAULT_API_DOMAIN,
          ws_url: YUANBAO_DEFAULT_WS_URL,
        }),
      };
    }

    if (!payload || !dedupeKey) return;
    if (hasRecentQrAutoSave(dedupeKey)) return;

    markQrAutoSave(dedupeKey);
    autoSaveTriggeredRef.current = true;
    setAutoSaveFailed(false);
    // QR bind success → enable channel so messages start flowing without a second toggle.
    void submitChannel(payload.kind, payload.name, payload.config, true).then(
      (ok) => {
        if (!ok) {
          autoSaveTriggeredRef.current = false;
          clearQrAutoSave(dedupeKey);
          setAutoSaveFailed(true);
        } else {
          form.setFieldValue("enabled", true);
        }
      },
    );
  }, [
    qrState,
    open,
    isEdit,
    saving,
    submitChannel,
    mergeDisplayConfig,
    getQqGroupContextConfig,
    form,
  ]);

  const showFooterSave =
    configMode === "manual" || isEdit || !supportsQuickConfig;

  const handleClose = () => {
    resetQr();
    if (selectedKind === "feishu")
      void channelApi.feishuBotCreatorStop(agentId).catch(() => {});
    if (selectedKind === "yuanbao")
      void channelApi.yuanbaoBotCreatorStop(agentId).catch(() => {});
    onClose();
  };

  const handleFinish = (values: ChannelFormValues) => {
    const {
      kind,
      __raw_config,
      response_mode,
      show_thinking,
      show_tool_hints,
      ...rest
    } = values;
    let config: Record<string, unknown> = {
      response_mode:
        response_mode ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.response_mode,
      show_thinking:
        show_thinking ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_thinking,
      show_tool_hints:
        show_tool_hints ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_tool_hints,
    };
    if (hasSchema) {
      for (const [k, v] of Object.entries(rest)) {
        if (
          k === "name" ||
          k === "enabled" ||
          k === "c2c_streaming" ||
          v === undefined ||
          v === null ||
          v === ""
        ) {
          continue;
        }
        config[k] = normalizeChannelFieldValue(k, v);
      }
    } else if (__raw_config !== undefined) {
      const trimmed = __raw_config.trim();
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            config = parsed as Record<string, unknown>;
          }
        } catch {
          return;
        }
      }
    }
    config = {
      ...config,
      response_mode:
        response_mode ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.response_mode,
      show_thinking:
        show_thinking ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_thinking,
      show_tool_hints:
        show_tool_hints ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_tool_hints,
    };
    applyQqChannelSaveConfig(config, kind);
    void (async () => {
      const ok = await onSubmit(kind, kind, config, values.enabled ?? false);
      if (ok) clearFormDraft(draftScope);
    })();
  };

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            <div className="flex items-center gap-2">
              {CHANNEL_ICONS[selectedKind] && (
                <img
                  src={CHANNEL_ICONS[selectedKind]}
                  alt={kindLabel}
                  style={{ width: 22, height: 22 }}
                />
              )}
              <span>
                {isEdit
                  ? t("channels.channelSettingsNamed", { kind: kindLabel })
                  : t("channels.createChannel")}
              </span>
            </div>
          </SheetTitle>
        </SheetHeader>
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-4 text-sm",
            loadingConfig && "pb-4",
          )}
        >
          {loadingConfig ? (
            <div
              style={{ display: "flex", justifyContent: "center", padding: 60 }}
            >
              <Spin />
            </div>
          ) : (
            <Form<ChannelFormValues>
              form={form}
              layout="vertical"
              initialValues={initialValues}
              onFinish={handleFinish}
              onValuesChange={(changed, all) => {
                if (changed.kind) {
                  resetQr();
                  setSelectedKind(changed.kind as ChannelKey);
                  // A kind switch must not overwrite the outgoing kind's draft.
                  return;
                }
                if (!restoringDraftRef.current && draftScope) {
                  saveFormDraft(
                    draftScope,
                    all as unknown as Record<string, unknown>,
                  );
                }
              }}
            >
              {supportsQuickConfig && !isQuickOnly && !isEdit && (
                <Segmented
                  className="mb-3"
                  block
                  value={configMode}
                  onChange={(v) => {
                    resetQr();
                    setConfigMode(v as "quick" | "manual");
                  }}
                  options={[
                    { label: t("channels.quickConfig"), value: "quick" },
                    { label: t("channels.manualConfig"), value: "manual" },
                  ]}
                />
              )}

              <Form.Item name="kind" hidden>
                <Input />
              </Form.Item>

              {(configMode === "quick" || isQuickOnly) &&
                supportsQuickConfig &&
                !isEdit && (
                  <ChannelQrPanels
                    selectedKind={selectedKind}
                    qrState={qrState}
                    saving={saving}
                    autoSaveFailed={autoSaveFailed}
                    autoSaveTriggeredRef={autoSaveTriggeredRef}
                    setAutoSaveFailed={setAutoSaveFailed}
                    submitChannel={submitChannel}
                    mergeDisplayConfig={mergeDisplayConfig}
                    getQqGroupContextConfig={getQqGroupContextConfig}
                    startQqQr={startQqQr}
                    startWecomQr={startWecomQr}
                    startWeixinQr={startWeixinQr}
                    startDingtalkQr={startDingtalkQr}
                    startFeishuCreator={startFeishuCreator}
                    startYuanbaoCreator={startYuanbaoCreator}
                  />
                )}

              {(configMode === "manual" || isEdit || !supportsQuickConfig) && (
                <>
                  {(introUrl || CHANNEL_DESCRIPTIONS[selectedKind]) && (
                    <div className="relative mb-3.5 overflow-hidden rounded-lg border border-primary/35 bg-primary/10 px-3.5 py-3 before:pointer-events-none before:absolute before:-top-5 before:-right-5 before:size-20 before:rounded-full before:bg-primary before:opacity-[0.06] before:content-['']">
                      <div className="min-w-0 flex-1">
                        <div className="mb-2 text-[13px] leading-[1.55] text-muted-foreground">
                          {CHANNEL_DESCRIPTIONS[selectedKind] ||
                            t(`channels.intro_${selectedKind}`, kindLabel)}
                        </div>
                        {introUrl && (
                          <a
                            href={introUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group inline-flex items-center gap-1.25 text-[13px] font-semibold tracking-[-0.01em] text-primary no-underline transition-all duration-150 hover:gap-1.75 hover:text-primary"
                          >
                            {t(
                              isPluginChannelKind(selectedKind)
                                ? "channels.viewPluginConfig"
                                : "channels.getCredentials",
                            )}
                            <span className="text-sm transition-transform duration-150 group-hover:translate-x-0.5">
                              &#8250;
                            </span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  <Form.Item
                    name="kind"
                    label={t("channels.channelType")}
                    rules={[{ required: true }]}
                  >
                    <Select
                      disabled={isEdit}
                      options={CHANNEL_KEYS.map((k) => ({
                        value: k,
                        label: CHANNEL_LABELS[k],
                      }))}
                    />
                  </Form.Item>

                  {isEdit && editing && (
                    <Form.Item label="Channel ID">
                      <Input value={editing.id} readOnly />
                    </Form.Item>
                  )}

                  {isEdit && editing?.managed_connector && (
                    <ManagedConnectorAlert
                      managedConnector={editing.managed_connector}
                      onRefresh={onProvisioned}
                      onCloseDrawer={onClose}
                    />
                  )}

                  {selectedKind === "discord" && (
                    <Alert
                      type="info"
                      showIcon
                      message={t("channels.discordSetupHelp")}
                      style={{ marginBottom: 16 }}
                    />
                  )}
                  {selectedKind === "telegram" && (
                    <Alert
                      type="info"
                      showIcon
                      message={t("channels.telegramSetupHelp")}
                      style={{ marginBottom: 16 }}
                    />
                  )}
                  {hasSchema ? (
                    fields!.map((f) => (
                      <FormItemForField
                        key={f.name}
                        field={f}
                        editing={isEdit}
                        helpInTooltip={
                          selectedKind === "slack" ||
                          selectedKind === "whatsapp"
                        }
                        secretKept={secretsSet.includes(f.name)}
                        disabled={
                          (selectedKind === "discord" &&
                            f.name === "allowed_channel_ids" &&
                            allowAllDiscordChannels) ||
                          (selectedKind === "slack" &&
                            f.name === "reply_broadcast" &&
                            !slackReplyInThread)
                        }
                      />
                    ))
                  ) : (
                    <Form.Item
                      name="__raw_config"
                      label="Config (JSON)"
                      tooltip={t("channels.rawConfigTooltip")}
                      rules={[
                        {
                          validator: (_, value) => {
                            if (!value) return Promise.resolve();
                            try {
                              const parsed = JSON.parse(value);
                              if (
                                !parsed ||
                                typeof parsed !== "object" ||
                                Array.isArray(parsed)
                              ) {
                                return Promise.reject(
                                  new Error(t("channels.jsonMustBeObject")),
                                );
                              }
                              return Promise.resolve();
                            } catch {
                              return Promise.reject(
                                new Error(t("channels.invalidJson")),
                              );
                            }
                          },
                        },
                      ]}
                    >
                      <Input.TextArea
                        rows={6}
                        placeholder='{"app_id": "…", "app_secret": "…"}'
                      />
                    </Form.Item>
                  )}
                </>
              )}

              <DisplaySettingsFields />
              {selectedKind === "qq" && (
                <QqGroupContextPolicyFields form={form} />
              )}
            </Form>
          )}
        </div>
        {!loadingConfig ? (
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={handleClose}>{t("common.cancel")}</Button>
            {isEdit && onDelete && (
              <Popconfirm
                title={t("channels.deleteConfirmTitle", {
                  name: editing?.id ?? "",
                })}
                okText={t("common.delete")}
                cancelText={t("common.cancel")}
                okButtonProps={{ danger: true }}
                onConfirm={onDelete}
              >
                <Button danger loading={deleting}>
                  {t("common.delete")}
                </Button>
              </Popconfirm>
            )}
            {(isEdit || configMode === "manual" || !supportsQuickConfig) &&
              onTest && (
                <Button
                  icon={<Activity size={14} />}
                  loading={testing}
                  onClick={onTest}
                >
                  {t("channels.checkConnection")}
                </Button>
              )}
            {showFooterSave && (
              <Button
                type="primary"
                loading={saving}
                onClick={() => form.submit()}
              >
                {t("common.save")}
              </Button>
            )}
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
