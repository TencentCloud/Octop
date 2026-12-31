import {
  Form,
  Input,
  Segmented,
  Spin,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  type FormInstance,
} from "@octop/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CHANNEL_FIELDS,
  CHANNEL_ICONS,
  CHANNEL_LABELS,
  CHANNEL_LABEL_KEYS,
  CHANNEL_URLS,
  DEFAULT_CHANNEL_DISPLAY_CONFIG,
  applyQqChannelSaveConfig,
  DEFAULT_QQ_GROUP_CONTEXT_CONFIG,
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
  ChannelDrawerFooter,
  ChannelManualConfigSection,
} from "./ChannelManualConfigSection";
import {
  buildChannelConfigFromForm,
  buildQrAutoSavePayload,
  clearQrAutoSave,
  hasRecentQrAutoSave,
  markQrAutoSave,
} from "./channelDrawerHelpers";
import { type QrPhase } from "./channelQrShared";
import { useChannelQrFlows } from "./useChannelQrFlows";

export type { ChannelFormValues };
export { FormItemForField };

import {
  clearFormDraft,
  loadFormDraft,
  saveFormDraft,
} from "@/utils/formDraft";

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

    const result = buildQrAutoSavePayload(
      qrState,
      mergeDisplayConfig,
      getQqGroupContextConfig,
    );
    if (!result) return;
    const { payload, dedupeKey } = result;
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
    const config = buildChannelConfigFromForm(values, hasSchema);
    if (!config) return;
    void (async () => {
      const ok = await onSubmit(
        values.kind,
        values.kind,
        config,
        values.enabled ?? false,
      );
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
          <SheetTitle className="min-w-0 truncate text-base leading-6">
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
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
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
                <ChannelManualConfigSection
                  selectedKind={selectedKind}
                  kindLabel={kindLabel}
                  introUrl={introUrl}
                  isEdit={isEdit}
                  editing={editing}
                  hasSchema={hasSchema}
                  fields={fields}
                  secretsSet={secretsSet}
                  allowAllDiscordChannels={allowAllDiscordChannels}
                  slackReplyInThread={slackReplyInThread}
                  onProvisioned={onProvisioned}
                  onClose={onClose}
                />
              )}

              <DisplaySettingsFields />
              {selectedKind === "qq" && (
                <QqGroupContextPolicyFields form={form} />
              )}
            </Form>
          )}
        </div>
        {!loadingConfig ? (
          <ChannelDrawerFooter
            isEdit={isEdit}
            editing={editing}
            configMode={configMode}
            supportsQuickConfig={supportsQuickConfig}
            saving={saving}
            deleting={deleting}
            testing={testing}
            showFooterSave={showFooterSave}
            onClose={handleClose}
            onDelete={onDelete}
            onTest={onTest}
            onSubmit={() => form.submit()}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
