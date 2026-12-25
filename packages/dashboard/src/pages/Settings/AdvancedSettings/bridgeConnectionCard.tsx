import { type CSSProperties } from "react";
import type { TFunction } from "i18next";
import { Button, Popconfirm, Switch, Tag, Tooltip } from "@octop/ui";
import { Cloudy, Pencil, Trash2, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "@/components/SharedResourceBadge";
import { agentStateStyle } from "@/utils/agentStateStyle";
import {
  type BridgeConnection,
  type BridgeRemoteAgent,
} from "@/api/modules/bridge";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import {
  BRIDGE_ACCENT,
  BridgeConnectionAvatar,
  InboundLockedControl,
  RemoteAgentsBlock,
  bridgeOwnerLabel,
  connectionStatusText,
  isInboundConnection,
  isOwnedConnection,
} from "./bridgeWidgets";

export interface ConnectionActions {
  busyId: string | null;
  onConnect: (row: BridgeConnection) => Promise<void>;
  onDisconnect: (row: BridgeConnection) => Promise<void>;
  onDelete: (row: BridgeConnection) => Promise<void>;
  onEdit: (row: BridgeConnection) => void;
  onToggleAutoReconnect: (
    row: BridgeConnection,
    enabled: boolean,
  ) => Promise<void>;
  onOpenAgent: (agentId: string) => void;
}

export function BridgeDisconnectButton({
  row,
  connected,
  link,
  busy,
  onDisconnect,
  onConnect,
}: {
  row: BridgeConnection;
  connected: boolean;
  link?: boolean;
  busy?: boolean;
  onDisconnect: (row: BridgeConnection) => Promise<void>;
  onConnect: (row: BridgeConnection) => Promise<void>;
}) {
  const { t } = useTranslation();
  const inbound = isInboundConnection(row);
  const connectLabel = t("advancedSettings.bridge.connect");
  const disconnectLabel = t("advancedSettings.bridge.disconnect");
  if (inbound) {
    const label = connected ? disconnectLabel : connectLabel;
    const icon = connected ? <Unplug size={14} /> : <Cloudy size={14} />;
    return (
      <InboundLockedControl>
        {link ? (
          <Button size="small" type="link" disabled icon={icon}>
            {label}
          </Button>
        ) : (
          <OctopCardOutlineBtn disabled aria-label={label}>
            {icon}
            {label}
          </OctopCardOutlineBtn>
        )}
      </InboundLockedControl>
    );
  }
  if (!connected) {
    if (link) {
      return (
        <Button
          size="small"
          type="link"
          icon={<Cloudy size={14} />}
          loading={busy}
          disabled={busy}
          onClick={() => void onConnect(row)}
        >
          {connectLabel}
        </Button>
      );
    }
    return (
      <OctopCardOutlineBtn
        disabled={busy}
        aria-label={connectLabel}
        onClick={() => void onConnect(row)}
      >
        <Cloudy size={14} />
        {connectLabel}
      </OctopCardOutlineBtn>
    );
  }
  const disconnectBtn = link ? (
    <Button
      size="small"
      type="link"
      icon={<Unplug size={14} />}
      loading={busy}
      disabled={busy}
    >
      {disconnectLabel}
    </Button>
  ) : (
    <OctopCardOutlineBtn disabled={busy} aria-label={disconnectLabel}>
      <Unplug size={14} />
      {disconnectLabel}
    </OctopCardOutlineBtn>
  );
  return (
    <Popconfirm
      title={t("advancedSettings.bridge.disconnectTitle")}
      description={t("advancedSettings.bridge.disconnectDesc", {
        name: row.display_name,
      })}
      okText={disconnectLabel}
      cancelText={t("common.cancel")}
      okButtonProps={{ danger: true }}
      onConfirm={() => void onDisconnect(row)}
    >
      {disconnectBtn}
    </Popconfirm>
  );
}

export function BridgeDeleteButton({
  row,
  connected,
  link,
  busy,
  onDelete,
}: {
  row: BridgeConnection;
  connected: boolean;
  link?: boolean;
  busy?: boolean;
  onDelete: (row: BridgeConnection) => Promise<void>;
}) {
  const { t } = useTranslation();
  const inbound = isInboundConnection(row);
  const locked = inbound && connected;
  const deleteLabel = t("common.delete");
  const button = link ? (
    <Button
      size="small"
      type="link"
      danger
      disabled={locked || busy}
      loading={busy}
      icon={<Trash2 size={14} />}
      aria-label={deleteLabel}
    >
      {deleteLabel}
    </Button>
  ) : (
    <OctopCardOutlineBtn
      danger
      disabled={locked || busy}
      aria-label={deleteLabel}
    >
      <Trash2 size={14} />
      {deleteLabel}
    </OctopCardOutlineBtn>
  );
  if (locked) {
    return <InboundLockedControl>{button}</InboundLockedControl>;
  }
  return (
    <Popconfirm
      title={t("advancedSettings.bridge.deleteConfirmTitle")}
      description={t(
        inbound
          ? "advancedSettings.bridge.deleteConfirmDescInboundOffline"
          : "advancedSettings.bridge.deleteConfirmDesc",
        { name: row.display_name },
      )}
      okText={deleteLabel}
      cancelText={t("common.cancel")}
      okButtonProps={{ danger: true }}
      onConfirm={() => void onDelete(row)}
    >
      {button}
    </Popconfirm>
  );
}

export function AutoReconnectControl({
  row,
  labeled,
  busy,
  onToggle,
}: {
  row: BridgeConnection;
  labeled?: boolean;
  busy?: boolean;
  onToggle: (row: BridgeConnection, enabled: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const inbound = isInboundConnection(row);
  const control = (
    <span
      className={
        labeled
          ? "inline-flex shrink-0 cursor-default items-center gap-2 text-xs whitespace-nowrap text-muted-foreground"
          : undefined
      }
    >
      <Switch
        size="small"
        disabled={inbound || busy}
        loading={busy}
        checked={inbound ? false : row.auto_reconnect !== false}
        onChange={(checked) => void onToggle(row, checked)}
      />
      {labeled ? (
        <span>{t("advancedSettings.bridge.autoReconnect")}</span>
      ) : null}
    </span>
  );
  if (inbound) {
    return <InboundLockedControl>{control}</InboundLockedControl>;
  }
  return (
    <Tooltip title={t("advancedSettings.bridge.autoReconnectHint")}>
      {control}
    </Tooltip>
  );
}

export function formatBridgeLastError(error: string, t: TFunction): string {
  const prefix = "octop:";
  if (error.startsWith(prefix)) {
    const body = error.slice(prefix.length);
    const queryAt = body.indexOf("?");
    const key = queryAt === -1 ? body : body.slice(0, queryAt);
    const params: Record<string, string | number> = {};
    if (queryAt !== -1) {
      const search = new URLSearchParams(body.slice(queryAt + 1));
      search.forEach((value, name) => {
        params[name] =
          name === "limit" && /^\d+$/.test(value) ? Number(value) : value;
      });
    }
    const translated = t(key, { ...params, defaultValue: "" });
    if (translated && translated !== key) return String(translated);
  }
  const lower = error.toLowerCase();
  if (lower.includes("owned by another user")) {
    return t("apiErrors.BRIDGE_PEER_CONNECTION_OWNED");
  }
  if (lower.includes("permission required")) {
    return t("apiErrors.BRIDGE_PEER_FORBIDDEN");
  }
  if (lower.includes("self connect")) {
    return t("apiErrors.BRIDGE_SELF_CONNECT");
  }
  return error;
}

export function BridgeConnectionCard({
  row,
  agents,
  actions,
}: {
  row: BridgeConnection;
  agents: BridgeRemoteAgent[];
  actions: ConnectionActions;
}) {
  const { t } = useTranslation();
  const connected = row.status === "connected";
  const notes =
    row.notes?.trim() ||
    (isInboundConnection(row) ? t("advancedSettings.bridge.inboundHint") : "");
  const errorLine = row.last_error ? (
    <p className="m-0 text-xs leading-normal wrap-break-word text-destructive">
      {formatBridgeLastError(row.last_error, t)}
    </p>
  ) : null;
  return (
    <OctopCard style={{ "--catalog-accent": BRIDGE_ACCENT } as CSSProperties}>
      <OctopCardHeader>
        <SharedAvatarMark
          shared={row.shared}
          owned={isOwnedConnection(row)}
          ownerName={bridgeOwnerLabel(row)}
        >
          <OctopCardIcon
            style={{
              color: "var(--primary)",
              background: "transparent",
              boxShadow: "none",
            }}
          >
            <BridgeConnectionAvatar
              iconUrl={row.icon_url}
              iconName={row.icon_name}
              size={26}
              fillClassName="block size-full rounded-[inherit] object-cover"
            />
          </OctopCardIcon>
        </SharedAvatarMark>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={row.display_name}>
              {row.display_name}
            </OctopCardName>
            <OctopCardState
              style={
                connected
                  ? agentStateStyle("running")
                  : {
                      color: "var(--warning)",
                      background:
                        "color-mix(in srgb, var(--warning) 16%, transparent)",
                    }
              }
            >
              {connectionStatusText(row, t)}
            </OctopCardState>
            {isInboundConnection(row) ? (
              <Tag style={{ marginInlineEnd: 0 }}>
                {t("advancedSettings.bridge.inboundTag")}
              </Tag>
            ) : null}
            <SharedResourceBadge
              shared={Boolean(row.shared) && isOwnedConnection(row)}
              owned
              ownerName={bridgeOwnerLabel(row)}
            />
          </OctopCardNameRow>
          <OctopCardId
            value={row.connection_id}
            label={t("skills.idLabel")}
            copyTitle={t("skills.copyId")}
          />
        </OctopCardTitleBlock>
        {isOwnedConnection(row) && !isInboundConnection(row) ? (
          <OctopCardHeaderActions className="self-center">
            <AutoReconnectControl
              row={row}
              labeled
              busy={actions.busyId === row.connection_id}
              onToggle={actions.onToggleAutoReconnect}
            />
          </OctopCardHeaderActions>
        ) : null}
      </OctopCardHeader>

      {notes ? (
        <OctopCardDesc compact className="mx-5 mt-1.5 mb-1" title={notes}>
          {notes}
        </OctopCardDesc>
      ) : null}

      <div
        className={`mx-5 mb-3 flex min-w-0 flex-col gap-1.5 ${
          notes ? "mt-1" : "mt-2.5"
        }`}
      >
        {errorLine ? (
          <div className="flex min-w-0 flex-none flex-col gap-0.5 text-xs leading-4.5 text-muted-foreground">
            {errorLine}
          </div>
        ) : null}

        <RemoteAgentsBlock
          row={row}
          agents={agents}
          onOpen={actions.onOpenAgent}
        />
      </div>

      <OctopCardFooter className="h-auto min-h-12 flex-wrap max-md:gap-2 max-md:px-3 max-md:py-2">
        <OctopCardFooterRight className="max-w-full flex-wrap justify-end gap-2 max-md:ml-0 max-md:flex-1 max-md:gap-1.5 max-md:[&_button]:h-7.5 max-md:[&_button]:px-2.5 max-md:[&_button]:text-xs">
          {isOwnedConnection(row) ? (
            <>
              <OctopCardOutlineBtn
                aria-label={t("common.edit")}
                onClick={() => actions.onEdit(row)}
              >
                <Pencil size={14} />
                {t("common.edit")}
              </OctopCardOutlineBtn>
              <BridgeDisconnectButton
                row={row}
                connected={connected}
                busy={actions.busyId === row.connection_id}
                onDisconnect={actions.onDisconnect}
                onConnect={actions.onConnect}
              />
              <BridgeDeleteButton
                row={row}
                connected={connected}
                busy={actions.busyId === row.connection_id}
                onDelete={actions.onDelete}
              />
            </>
          ) : null}
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
}
