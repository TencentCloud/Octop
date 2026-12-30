import { Switch, Tooltip } from "@octop/ui";
import { CheckCircle, Loader2, Plug } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import {
  CHANNEL_DESCRIPTIONS,
  CHANNEL_LABEL_KEYS,
  CHANNEL_LABELS,
  CHANNEL_ICONS,
  type ChannelKey,
} from "@/constants/channels";
import type { ChannelRow } from "../useChannels";

interface ChannelCardProps {
  channelKey: ChannelKey;
  /** True if the agent has an enabled channel row for this kind. */
  enabled: boolean;
  /** True if the agent has any channel row for this kind (enabled or not). */
  hasChannel: boolean;
  isHover: boolean;
  enableLoading?: boolean;
  testLoading?: boolean;
  testResult?: { ok: boolean; error?: string } | null;
  runtime?: ChannelRow["runtime"];
  managedConnector?: ChannelRow["managed_connector"];
  onClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onToggleEnabled: (channelKey: ChannelKey, checked: boolean) => void;
}

export function ChannelCard({
  channelKey,
  enabled,
  hasChannel,
  enableLoading,
  testLoading,
  testResult,
  runtime,
  managedConnector,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onToggleEnabled,
}: ChannelCardProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const icon = CHANNEL_ICONS[channelKey];
  const labelKey = CHANNEL_LABEL_KEYS[channelKey];
  const label = labelKey
    ? t(labelKey)
    : (CHANNEL_LABELS[channelKey] ?? channelKey);

  const renderStatus = () => {
    if (testLoading) {
      return (
        <OctopCardState>
          <Loader2 size={12} />
          {t("channels.checking")}
        </OctopCardState>
      );
    }
    if (testResult) {
      if (testResult.ok) {
        return (
          <OctopCardState tone="success">
            {t("channels.connected")}
          </OctopCardState>
        );
      }
      return (
        <Tooltip title={testResult.error ?? t("common.unknownError")}>
          <OctopCardState tone="danger">
            <Plug size={12} />
            {t("channels.disconnected")}
          </OctopCardState>
        </Tooltip>
      );
    }
    if (enabled && runtime && !runtime.connected) {
      return (
        <Tooltip title={runtime.error ?? t("channels.unknownReason")}>
          <OctopCardState tone="danger">
            <Plug size={12} />
            {t("channels.disconnected")}
          </OctopCardState>
        </Tooltip>
      );
    }
    if (enabled && runtime?.connected) {
      return (
        <OctopCardState tone="success">
          {t("channels.connected")}
        </OctopCardState>
      );
    }
    if (enabled) {
      return (
        <OctopCardState tone="success">
          {t("channels.channelEnabled")}
        </OctopCardState>
      );
    }
    return <OctopCardState>{t("common.disabled")}</OctopCardState>;
  };

  const healthHint = runtime?.last_inbound_at
    ? `${t("channels.lastInbound", {
        time: formatServerDateTime(runtime.last_inbound_at, timeZone),
      })} · ${t("channels.channelHealth", {
        reconnect: runtime.reconnect_count ?? 0,
        stale: runtime.dropped_stale ?? 0,
        duplicate: runtime.dropped_duplicate ?? 0,
      })}`
    : null;

  const connectorHint = managedConnector
    ? managedConnector.status === "installing_cli"
      ? t("channels.managedToolsInstalling")
      : managedConnector.status === "ready"
        ? t("channels.managedToolsReady")
        : managedConnector.status === "awaiting_auth"
          ? t("channels.managedToolsAwaitingAuth")
          : managedConnector.status === "failed"
            ? t("channels.managedToolsFailed")
            : t("channels.managedToolsCliMissing")
    : null;

  const isAttentionStatus =
    managedConnector != null && managedConnector.status !== "ready";
  const footerHint = isAttentionStatus
    ? connectorHint
    : healthHint || connectorHint || t("channels.clickToEdit");

  return (
    <OctopCard
      className="min-h-35 rounded-[12px] dark:border-white/8"
      clickable
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <OctopCardHeader centered className="px-4 pt-4">
        <OctopCardIcon className="bg-transparent after:hidden dark:bg-transparent">
          {icon ? (
            <img
              src={icon}
              alt={label}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                display: "block",
                borderRadius: "inherit",
              }}
            />
          ) : (
            <CheckCircle size={26} />
          )}
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>{label}</OctopCardName>
            {renderStatus()}
          </OctopCardNameRow>
        </OctopCardTitleBlock>
        <OctopCardHeaderActions onClick={(e) => e.stopPropagation()}>
          <Tooltip
            title={!hasChannel ? t("channels.clickCardToEdit") : undefined}
          >
            <Switch
              className="dark:bg-white/20 dark:disabled:opacity-100"
              size="small"
              checked={enabled}
              loading={enableLoading}
              disabled={!hasChannel && !enabled}
              onChange={(checked) => onToggleEnabled(channelKey, checked)}
            />
          </Tooltip>
        </OctopCardHeaderActions>
      </OctopCardHeader>

      <OctopCardDesc className="mx-4 mt-2 mb-2.5 h-auto min-h-5.5 max-md:mx-3.5">
        {CHANNEL_DESCRIPTIONS[channelKey] ||
          t(`channels.intro_${channelKey}`, label)}
      </OctopCardDesc>

      <OctopCardFooter className="h-auto min-h-11 bg-transparent px-4 py-2 max-md:min-h-11 max-md:px-3.5">
        <OctopCardFooterStart>
          <OctopCardHint
            title={
              managedConnector?.error ??
              connectorHint ??
              healthHint ??
              undefined
            }
          >
            {footerHint}
          </OctopCardHint>
        </OctopCardFooterStart>
      </OctopCardFooter>
    </OctopCard>
  );
}
