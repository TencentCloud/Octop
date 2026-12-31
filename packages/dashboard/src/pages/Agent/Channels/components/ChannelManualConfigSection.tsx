import {
  Alert,
  Button,
  Form,
  Input,
  Popconfirm,
  Select,
  SheetFooter,
} from "@octop/ui";
import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  isPluginChannelKind,
  CHANNEL_DESCRIPTIONS,
  CHANNEL_KEYS,
  CHANNEL_LABELS,
  type ChannelField,
  type ChannelKey,
} from "@/constants/channels";
import type { ChannelRow } from "../useChannels";
import { FormItemForField } from "./ChannelDrawerFields";
import { ManagedConnectorAlert } from "./ManagedConnectorAlert";

function parseRawChannelConfig(value: unknown): "empty" | "object" | "invalid" {
  if (!value) return "empty";
  try {
    const parsed: unknown = JSON.parse(String(value));
    if (typeof parsed !== "object") return "invalid";
    if (parsed === null) return "invalid";
    if (Array.isArray(parsed)) return "invalid";
    return "object";
  } catch {
    return "invalid";
  }
}

export function ChannelManualConfigSection({
  selectedKind,
  kindLabel,
  introUrl,
  isEdit,
  editing,
  hasSchema,
  fields,
  secretsSet,
  allowAllDiscordChannels,
  slackReplyInThread,
  onProvisioned,
  onClose,
}: {
  selectedKind: ChannelKey;
  kindLabel: string;
  introUrl: string | undefined;
  isEdit: boolean;
  editing: ChannelRow | null;
  hasSchema: boolean;
  fields: ChannelField[] | undefined;
  secretsSet: string[];
  allowAllDiscordChannels: boolean;
  slackReplyInThread: boolean;
  onProvisioned: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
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
              selectedKind === "slack" || selectedKind === "whatsapp"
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
                const status = parseRawChannelConfig(value);
                if (status === "empty" || status === "object") {
                  return Promise.resolve();
                }
                return Promise.reject(new Error(t("channels.invalidJson")));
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
  );
}

export function ChannelDrawerFooter({
  isEdit,
  editing,
  configMode,
  supportsQuickConfig,
  saving,
  deleting,
  testing,
  showFooterSave,
  onClose,
  onDelete,
  onTest,
  onSubmit,
}: {
  isEdit: boolean;
  editing: ChannelRow | null;
  configMode: "quick" | "manual";
  supportsQuickConfig: boolean;
  saving: boolean;
  deleting?: boolean;
  testing?: boolean;
  showFooterSave: boolean;
  onClose: () => void;
  onDelete?: () => void;
  onTest?: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();

  return (
    <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
      <Button onClick={onClose}>{t("common.cancel")}</Button>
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
        <Button type="primary" loading={saving} onClick={onSubmit}>
          {t("common.save")}
        </Button>
      )}
    </SheetFooter>
  );
}
