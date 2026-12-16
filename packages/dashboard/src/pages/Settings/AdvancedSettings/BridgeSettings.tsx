import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { TFunction } from "i18next";
import {
  Button,
  Form,
  Input,
  Popconfirm,
  Segmented,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
} from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import type { ColumnsType } from "@/ui";
import { message } from "@/utils/message";
import {
  Activity,
  Globe,
  LayoutGrid,
  List,
  Lock,
  Cloudy,
  Plus,
  Pencil,
  RefreshCw,
  Share2,
  Tag as TagIcon,
  Trash2,
  Unplug,
  User,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";

import {
  avatarPickerStyles,
  BRIDGE_AVATAR_PRESETS,
  DEFAULT_BRIDGE_AVATAR_ICON,
  isUploadedAvatarUrl,
  ResourceAvatarPicker,
} from "../../../components/AvatarPicker";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../../components/ResourceVisibilityFields";
import { ResourceAudienceFilter } from "../../../components/ResourceAudienceFilter";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "../../../components/SharedResourceBadge";
import {
  matchesResourceAudience,
  type ResourceAudience,
} from "../../../utils/resourceAudience";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import { TextAssistBar } from "../../../components/TextAssistBar";
import type { ResourceVisibilityMode } from "../../../api/modules/userGroups";
import { useAgent } from "../../../context/AgentContext";
import { useCardTableView } from "../../../hooks/useCardTableView";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { apiErrorMessage } from "../../../utils/apiError";
import { agentStateStyle } from "../../../utils/agentStateStyle";
import { ExpertIcon } from "../../Experts/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../../Experts/components/ManagedAvatarMark";
import {
  bridgeApi,
  type BridgeConnection,
  type BridgeProbeAgent,
  type BridgeProbeResult,
  type BridgeRemoteAgent,
} from "../../../api/modules/bridge";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import TabBar, { type TabBarItem } from "../../../components/TabLabel/TabBar";
import PageShell from "../../../layouts/PageShell";
import { TabPanelHeader } from "./TabPanelHeader";

const PROBE_BOX_CLASS =
  "flex w-full items-center gap-3 rounded-[10px] border border-border bg-muted px-3 py-2.5 text-left text-foreground";
const CREATE_SECTION_CLASS = "mb-2";
const CREATE_SECTION_DIVIDED_CLASS = "mb-2 mt-2 border-t border-border pt-4";
const CREATE_SECTION_TITLE_CLASS =
  "mb-3 text-[13px] font-semibold uppercase tracking-[0.02em] text-muted-foreground";
const CREATE_FORM_CLASS =
  "[&_.octop-form-item-extra]:mt-1 [&_.octop-form-item-extra]:text-xs [&_.octop-form-item-extra]:leading-[1.5] [&_.octop-form-item-extra]:text-muted-foreground";
const DRAWER_HINT_CLASS =
  "mt-0 mb-3 rounded-md bg-muted px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground";
const PROBE_PANEL_CLASS = "mt-5 border-t border-border pt-4";
const PROBE_PANEL_HEAD_CLASS =
  "mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-foreground";
const VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1";

const BRIDGE_ACCENT = "var(--primary)";
const DEFAULT_BRIDGE_ICON = DEFAULT_BRIDGE_AVATAR_ICON;
const MAX_BRIDGE_CONNECTIONS = 10;

type BridgeScope = "all" | "outbound" | "inbound";

const BRIDGE_SCOPE_TABS: TabBarItem<BridgeScope>[] = [
  { key: "all", labelKey: "advancedSettings.bridge.tabAll" },
  { key: "outbound", labelKey: "advancedSettings.bridge.tabOutbound" },
  { key: "inbound", labelKey: "advancedSettings.bridge.tabInbound" },
];

function matchesBridgeScope(
  row: BridgeConnection,
  scope: BridgeScope,
): boolean {
  if (scope === "outbound") return !row.inbound;
  if (scope === "inbound") return Boolean(row.inbound);
  return true;
}

function visibilityFromRow(row: {
  visibility?: ResourceVisibilityMode | null;
  shared?: boolean | null;
  group_ids?: string[] | null;
}): { visibility: ResourceVisibilityMode; groupIds: string[] } {
  if (row.visibility === "groups") {
    return { visibility: "groups", groupIds: row.group_ids ?? [] };
  }
  if (row.visibility === "all" || row.shared) {
    return { visibility: "all", groupIds: [] };
  }
  return { visibility: "owner", groupIds: [] };
}

function visibilityFields(
  visibility: ResourceVisibilityMode,
  groupIds: string[],
) {
  return {
    visibility,
    group_ids: visibility === "groups" ? groupIds : [],
    shared: visibility !== "owner",
  };
}

function isOwnedConnection(row: BridgeConnection): boolean {
  return row.is_owner !== false;
}

function bridgeOwnerLabel(row: BridgeConnection): string {
  return (row.owner_display_name || row.owner_username || "").trim();
}

const FIELD_ICON = {
  size: 16 as const,
  style: { color: "var(--muted-foreground)" },
};

function BridgeConnectionAvatar({
  iconUrl,
  iconName,
  size = 18,
  fillClassName,
}: {
  iconUrl?: string | null;
  iconName?: string | null;
  size?: number;
  /** When set, uploaded photos fill this CSS slot instead of the Lucide size. */
  fillClassName?: string;
}) {
  const photo = Boolean(iconUrl?.trim());
  return (
    <ExpertIcon
      iconUrl={iconUrl}
      iconName={iconName || DEFAULT_BRIDGE_ICON}
      size={photo && fillClassName ? 44 : size}
      className={photo ? fillClassName : undefined}
    />
  );
}

function bridgePhotoUrl(url?: string | null): string | null {
  const text = url?.trim() || "";
  if (!text) return null;
  if (
    isUploadedAvatarUrl(text) ||
    text.startsWith("blob:") ||
    /^https?:\/\//i.test(text)
  ) {
    return text;
  }
  return null;
}

function statusColor(status: string): string {
  if (status === "connected") return "success";
  if (status === "connecting" || status === "error") return "warning";
  return "default";
}

function isInboundConnection(row: BridgeConnection): boolean {
  return Boolean(row.inbound) || !row.has_password;
}

function connectionStatusText(
  row: BridgeConnection,
  t: (key: string) => string,
): string {
  if (isInboundConnection(row) && row.status !== "connected") {
    return t("advancedSettings.bridge.status.offline");
  }
  return t(`advancedSettings.bridge.status.${row.status}`);
}

function InboundLockedControl({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Tooltip title={t("advancedSettings.bridge.inboundActionDisabled")}>
      <span className="inline-flex cursor-not-allowed items-center [&>*]:pointer-events-none">
        {children}
      </span>
    </Tooltip>
  );
}

const CARD_AGENT_PREVIEW_LIMIT = 4;

function AgentAvatar({
  name,
  iconUrl,
  iconName,
  color,
  managedRunner,
}: {
  name: string;
  iconUrl?: string | null;
  iconName?: string | null;
  color?: string | null;
  managedRunner?: string | null;
}) {
  return (
    <ManagedAvatarMark runner={managedRunner}>
      <span
        className="relative inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted/70 leading-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.10] dark:after:border-white/[0.16] has-[[data-avatar-frame]]:!bg-transparent has-[[data-avatar-frame]]:after:hidden"
        style={{ color: color || "var(--primary)" }}
        aria-label={name}
      >
        <ExpertIcon
          iconUrl={iconUrl}
          iconName={iconName}
          size={40}
          className="block size-10 rounded-full object-cover"
        />
      </span>
    </ManagedAvatarMark>
  );
}

function KindTag({ kind }: { kind?: string | null }) {
  const { t } = useTranslation();
  const isTeam = kind === "team";
  return (
    <Tag color={isTeam ? "purple" : "blue"} style={{ marginInlineEnd: 0 }}>
      {isTeam
        ? t("advancedSettings.bridge.kindTeam")
        : t("advancedSettings.bridge.kindExpert")}
    </Tag>
  );
}

function AgentListItem({
  agentId,
  name,
  description,
  iconUrl,
  iconName,
  color,
  kind,
  managedRunner,
  onClick,
  flat,
}: {
  agentId: string;
  name: string;
  description?: string | null;
  iconUrl?: string | null;
  iconName?: string | null;
  color?: string | null;
  kind?: string | null;
  managedRunner?: string | null;
  onClick?: () => void;
  flat?: boolean;
}) {
  const text = description?.trim();
  const body = (
    <>
      <AgentAvatar
        name={name}
        iconUrl={iconUrl}
        iconName={iconName}
        color={color}
        managedRunner={managedRunner}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-sm leading-[1.3] font-normal text-foreground">
            {name}
          </div>
          <KindTag kind={kind} />
        </div>
        {text ? (
          <div className="mt-1 line-clamp-2 text-xs leading-[1.45] text-muted-foreground">
            {text}
          </div>
        ) : null}
      </div>
    </>
  );
  if (onClick) {
    return (
      <li>
        <button
          type="button"
          className={
            flat
              ? "m-0 flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-0 py-1 text-left [font:inherit] text-foreground hover:bg-[color-mix(in_srgb,var(--catalog-accent,var(--primary))_6%,transparent)]"
              : `${PROBE_BOX_CLASS} cursor-pointer [font:inherit] hover:border-[var(--catalog-accent,var(--primary))] hover:bg-[color-mix(in_srgb,var(--catalog-accent,var(--primary))_6%,var(--muted))]`
          }
          onClick={onClick}
          data-agent-id={agentId}
        >
          {body}
        </button>
      </li>
    );
  }
  return <li className={PROBE_BOX_CLASS}>{body}</li>;
}

function AgentListToggle({
  total,
  expanded,
  onToggle,
}: {
  total: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const hidden = total - CARD_AGENT_PREVIEW_LIMIT;
  if (hidden <= 0) return null;
  return (
    <Button
      type="link"
      size="small"
      className="mt-1 block w-full px-0 text-[13px]"
      onClick={onToggle}
    >
      {expanded
        ? t("advancedSettings.bridge.showLessExperts")
        : t("advancedSettings.bridge.showMoreExperts", { count: hidden })}
    </Button>
  );
}

function ProbeAgentList({ agents }: { agents: BridgeProbeAgent[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  if (agents.length === 0) {
    return (
      <p className="mt-2 mb-0 text-[13px] text-muted-foreground">
        {t("advancedSettings.bridge.noAgents")}
      </p>
    );
  }
  const visible =
    expanded || agents.length <= CARD_AGENT_PREVIEW_LIMIT
      ? agents
      : agents.slice(0, CARD_AGENT_PREVIEW_LIMIT);
  return (
    <>
      <ul className="mt-1 mb-0 flex list-none flex-col gap-2 p-0">
        {visible.map((agent) => (
          <AgentListItem
            key={agent.agent_id}
            agentId={agent.agent_id}
            name={agent.name}
            description={agent.description}
            iconUrl={agent.icon_url}
            iconName={agent.icon_name}
            color={agent.color}
            kind={agent.kind}
          />
        ))}
      </ul>
      <AgentListToggle
        total={agents.length}
        expanded={expanded}
        onToggle={() => setExpanded((open) => !open)}
      />
    </>
  );
}

function RemoteAgentsBlock({
  row,
  agents,
  onOpen,
}: {
  row: BridgeConnection;
  agents: BridgeRemoteAgent[];
  onOpen: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const heading = (
    <div className="mt-0 mb-1.5 text-xs leading-[18px] font-normal text-muted-foreground">
      {t("advancedSettings.bridge.agentsHeading", {
        name: row.display_name,
        count: agents.length,
      })}
    </div>
  );
  if (agents.length > 0) {
    const visible =
      expanded || agents.length <= CARD_AGENT_PREVIEW_LIMIT
        ? agents
        : agents.slice(0, CARD_AGENT_PREVIEW_LIMIT);
    return (
      <div className="min-w-0">
        {heading}
        <ul className="m-0 flex min-w-0 list-none flex-col gap-1 p-0 [&>li+li]:border-t [&>li+li]:border-border [&>li+li]:pt-1">
          {visible.map((agent) => (
            <AgentListItem
              key={agent.id}
              agentId={agent.id}
              name={String(agent.name || agent.remote_agent_id || agent.id)}
              description={
                typeof agent.description === "string" ? agent.description : null
              }
              iconUrl={
                typeof agent.icon_url === "string" ? agent.icon_url : null
              }
              iconName={
                typeof agent.icon_name === "string" ? agent.icon_name : null
              }
              color={typeof agent.color === "string" ? agent.color : null}
              kind={typeof agent.kind === "string" ? agent.kind : null}
              managedRunner={managedRunnerId({
                kind: typeof agent.kind === "string" ? agent.kind : null,
                config:
                  agent.config && typeof agent.config === "object"
                    ? (agent.config as Record<string, unknown>)
                    : typeof agent.managed_runner === "string"
                    ? { managed_runner: agent.managed_runner }
                    : null,
              })}
              onClick={() => onOpen(agent.id)}
              flat
            />
          ))}
        </ul>
        <AgentListToggle
          total={agents.length}
          expanded={expanded}
          onToggle={() => setExpanded((open) => !open)}
        />
      </div>
    );
  }
  if (row.status === "connected") {
    return (
      <div className="min-w-0">
        {heading}
        <p className="m-0 text-xs leading-normal break-words text-muted-foreground">
          {t("advancedSettings.bridge.noAgents")}
        </p>
      </div>
    );
  }
  return null;
}

interface ConnectionActions {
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

function BridgeDisconnectButton({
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

function BridgeDeleteButton({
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

function AutoReconnectControl({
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

function formatBridgeLastError(error: string, t: TFunction): string {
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

function BridgeConnectionCard({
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
    <p className="m-0 text-xs leading-normal break-words text-destructive">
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
          <div className="flex min-w-0 flex-none flex-col gap-0.5 text-xs leading-[18px] text-muted-foreground">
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
        <OctopCardFooterRight className="max-w-full flex-wrap justify-end gap-2 max-md:ml-0 max-md:flex-1 max-md:gap-1.5 max-md:[&_button]:h-[30px] max-md:[&_button]:px-2.5 max-md:[&_button]:text-xs">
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

export default function BridgeSettingsPanel({
  asPage = false,
  createOnly = false,
  onDismiss,
}: {
  asPage?: boolean;
  /** Chat nav: only the add drawer, no jump to the bridge page. */
  createOnly?: boolean;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const { refresh: refreshAgents } = useAgent();
  const { viewMode, setViewMode, showCardView } = useCardTableView("card");
  const [audience, setAudience] = useState<ResourceAudience>("all");
  const [scope, setScope] = useState<BridgeScope>("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const [rows, setRows] = useState<BridgeConnection[]>([]);
  const [agentsByConn, setAgentsByConn] = useState<
    Record<string, BridgeRemoteAgent[]>
  >({});
  const [createOpen, setCreateOpen] = useState(createOnly);
  const [creating, setCreating] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<BridgeProbeResult | null>(
    null,
  );
  const [form] = Form.useForm();
  const createIconName = Form.useWatch("icon_name", form);
  const createIconUrl = Form.useWatch("icon_url", form);
  const [pendingCreateAvatar, setPendingCreateAvatar] = useState<File | null>(
    null,
  );
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editProbing, setEditProbing] = useState(false);
  const [editProbeResult, setEditProbeResult] =
    useState<BridgeProbeResult | null>(null);
  const [editTarget, setEditTarget] = useState<BridgeConnection | null>(null);
  const [editForm] = Form.useForm();
  const editIconName = Form.useWatch("icon_name", editForm);
  const editIconUrl = Form.useWatch("icon_url", editForm);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [createVisibility, setCreateVisibility] =
    useState<ResourceVisibilityMode>("owner");
  const [createGroupIds, setCreateGroupIds] = useState<string[]>([]);
  const [editVisibility, setEditVisibility] =
    useState<ResourceVisibilityMode>("owner");
  const [editGroupIds, setEditGroupIds] = useState<string[]>([]);

  const createFromQuery = searchParams.get("create") === "1";
  const consumedCreateQuery = useRef(false);
  useEffect(() => {
    if (!createFromQuery || loading || consumedCreateQuery.current) return;
    consumedCreateQuery.current = true;
    if (rows.length >= MAX_BRIDGE_CONNECTIONS) {
      message.warning(
        t("advancedSettings.bridge.addDisabled", {
          limit: MAX_BRIDGE_CONNECTIONS,
        }),
      );
    } else {
      setCreateOpen(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [createFromQuery, loading, rows.length, searchParams, setSearchParams, t]);

  useEffect(() => {
    if (!createOnly || loading) return;
    if (rows.length < MAX_BRIDGE_CONNECTIONS) return;
    message.warning(
      t("advancedSettings.bridge.addDisabled", {
        limit: MAX_BRIDGE_CONNECTIONS,
      }),
    );
    onDismiss?.();
  }, [createOnly, loading, onDismiss, rows.length, t]);

  const closeCreateDrawer = () => {
    setCreateOpen(false);
    setProbeResult(null);
    setPendingCreateAvatar(null);
    setCreateVisibility("owner");
    setCreateGroupIds([]);
    form.resetFields();
    if (createOnly) onDismiss?.();
  };

  const openEditDrawer = useCallback(
    (row: BridgeConnection) => {
      setEditTarget(row);
      setEditProbeResult(null);
      const share = visibilityFromRow(row);
      setEditVisibility(share.visibility);
      setEditGroupIds(share.groupIds);
      editForm.setFieldsValue({
        display_name: row.display_name,
        notes:
          row.notes?.trim() ||
          (isInboundConnection(row)
            ? t("advancedSettings.bridge.inboundHint")
            : ""),
        icon_name: row.icon_name || DEFAULT_BRIDGE_ICON,
        icon_url: row.icon_url || "",
        peer_base_url: row.peer_base_url,
        peer_username: row.peer_username,
        password: "",
      });
      setEditOpen(true);
    },
    [editForm, t],
  );

  const closeEditDrawer = () => {
    setEditOpen(false);
    setEditTarget(null);
    setEditProbeResult(null);
    setEditVisibility("owner");
    setEditGroupIds([]);
    editForm.resetFields();
  };

  const reload = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = Boolean(opts?.silent);
      if (!silent) setLoading(true);
      try {
        const list = await bridgeApi.list();
        setRows(list);
        const next: Record<string, BridgeRemoteAgent[]> = {};
        await Promise.all(
          list
            .filter((c) => c.status === "connected")
            .map(async (c) => {
              try {
                next[c.connection_id] = await bridgeApi.listAgents(
                  c.connection_id,
                );
              } catch {
                next[c.connection_id] = [];
              }
            }),
        );
        setAgentsByConn(next);
      } catch (err) {
        if (!silent) {
          message.error(
            apiErrorMessage(err, t("advancedSettings.bridge.loadFailed"), t),
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => {
      void reload({ silent: true });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const onSaveEdit = async () => {
    if (!editTarget) return;
    try {
      const inbound = isInboundConnection(editTarget);
      const values = inbound
        ? await editForm.validateFields(["display_name", "notes", "icon_name"])
        : await editForm.validateFields();
      if (editVisibility === "groups" && editGroupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      setEditing(true);
      const password = String(values.password || "").trim();
      const share = visibilityFields(editVisibility, editGroupIds);
      await bridgeApi.patch(
        editTarget.connection_id,
        inbound
          ? {
              display_name: values.display_name,
              notes: values.notes ?? "",
              icon_name: values.icon_name || DEFAULT_BRIDGE_ICON,
              ...share,
            }
          : {
              display_name: values.display_name,
              notes: values.notes ?? "",
              icon_name: values.icon_name || DEFAULT_BRIDGE_ICON,
              peer_base_url: values.peer_base_url,
              peer_username: values.peer_username,
              ...(password ? { password } : {}),
              ...share,
            },
      );
      message.success(t("advancedSettings.bridge.editSaved"));
      closeEditDrawer();
      await reload({ silent: true });
      await refreshAgents({ silent: true, force: true });
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.editFailed"), t),
      );
    } finally {
      setEditing(false);
    }
  };

  const onEditProbe = async () => {
    if (!editTarget) return;
    try {
      const values = await editForm.validateFields([
        "peer_base_url",
        "peer_username",
      ]);
      const password = String(editForm.getFieldValue("password") || "").trim();
      if (!password && !editTarget.has_password) {
        message.warning(t("advancedSettings.bridge.passwordRequired"));
        return;
      }
      setEditProbing(true);
      const result = await bridgeApi.probeConnection(editTarget.connection_id, {
        peer_base_url: values.peer_base_url,
        peer_username: values.peer_username,
        ...(password ? { password } : {}),
      });
      setEditProbeResult(result);
      message.success(
        t("advancedSettings.bridge.probeOk", { count: result.agent_count }),
      );
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      setEditProbeResult(null);
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.probeFailed"), t),
      );
    } finally {
      setEditProbing(false);
    }
  };

  const onCreate = async () => {
    try {
      const values = await form.validateFields();
      if (createVisibility === "groups" && createGroupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      setCreating(true);
      const created = await bridgeApi.create({
        peer_base_url: values.peer_base_url,
        peer_username: values.peer_username,
        password: values.password,
        display_name: values.display_name,
        notes: values.notes || undefined,
        icon_name: values.icon_name || DEFAULT_BRIDGE_ICON,
        ...visibilityFields(createVisibility, createGroupIds),
        connect: true,
      });
      if (pendingCreateAvatar) {
        try {
          await bridgeApi.uploadAvatar(
            created.connection_id,
            pendingCreateAvatar,
          );
        } catch {
          message.warning(t("advancedSettings.bridge.avatarUploadLater"));
        }
      }
      message.success(t("advancedSettings.bridge.created"));
      closeCreateDrawer();
      await reload({ silent: true });
      await refreshAgents({ silent: true, force: true });
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.createFailed"), t),
      );
    } finally {
      setCreating(false);
    }
  };

  const onProbe = async () => {
    try {
      const values = await form.validateFields([
        "peer_base_url",
        "peer_username",
        "password",
      ]);
      setProbing(true);
      const result = await bridgeApi.probe({
        peer_base_url: values.peer_base_url,
        peer_username: values.peer_username,
        password: values.password,
      });
      setProbeResult(result);
      message.success(
        t("advancedSettings.bridge.probeOk", { count: result.agent_count }),
      );
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      setProbeResult(null);
      message.error(
        apiErrorMessage(err, t("advancedSettings.bridge.probeFailed"), t),
      );
    } finally {
      setProbing(false);
    }
  };

  const replaceRow = useCallback((updated: BridgeConnection) => {
    setRows((prev) =>
      prev.map((item) =>
        item.connection_id === updated.connection_id ? updated : item,
      ),
    );
  }, []);

  const syncConnectionAgents = useCallback(
    async (updated: BridgeConnection) => {
      if (updated.status !== "connected") {
        setAgentsByConn((prev) => {
          if (!(updated.connection_id in prev)) return prev;
          const next = { ...prev };
          delete next[updated.connection_id];
          return next;
        });
        return;
      }
      try {
        const agents = await bridgeApi.listAgents(updated.connection_id);
        setAgentsByConn((prev) => ({
          ...prev,
          [updated.connection_id]: agents,
        }));
      } catch {
        setAgentsByConn((prev) => ({
          ...prev,
          [updated.connection_id]: [],
        }));
      }
    },
    [],
  );

  const refreshRow = useCallback(
    async (connectionId: string) => {
      try {
        const updated = await bridgeApi.get(connectionId);
        replaceRow(updated);
        await syncConnectionAgents(updated);
      } catch {
        // The 5s poll reconciles if this single-row read fails.
      }
    },
    [replaceRow, syncConnectionAgents],
  );

  const runOnRow = useCallback(
    async (connectionId: string, task: () => Promise<void>) => {
      if (busyRef.current) return;
      busyRef.current = connectionId;
      setBusyId(connectionId);
      try {
        await task();
      } finally {
        busyRef.current = null;
        setBusyId(null);
      }
    },
    [],
  );

  const actions = useMemo<ConnectionActions>(
    () => ({
      busyId,
      onConnect: (row) =>
        runOnRow(row.connection_id, async () => {
          try {
            const updated = await bridgeApi.connect(row.connection_id);
            replaceRow(updated);
            await syncConnectionAgents(updated);
            await refreshAgents({ silent: true, force: true });
          } catch (err) {
            message.error(
              apiErrorMessage(
                err,
                t("advancedSettings.bridge.createFailed"),
                t,
              ),
            );
            await refreshRow(row.connection_id);
          }
        }),
      onDisconnect: (row) =>
        runOnRow(row.connection_id, async () => {
          try {
            const updated = await bridgeApi.disconnect(row.connection_id);
            replaceRow(updated);
            await syncConnectionAgents(updated);
            await refreshAgents({ silent: true, force: true });
          } catch (err) {
            message.error(
              apiErrorMessage(err, t("advancedSettings.bridge.loadFailed"), t),
            );
            await refreshRow(row.connection_id);
          }
        }),
      onDelete: (row) =>
        runOnRow(row.connection_id, async () => {
          try {
            await bridgeApi.remove(row.connection_id);
            setRows((prev) =>
              prev.filter((item) => item.connection_id !== row.connection_id),
            );
            setAgentsByConn((prev) => {
              if (!(row.connection_id in prev)) return prev;
              const next = { ...prev };
              delete next[row.connection_id];
              return next;
            });
            message.success(t("advancedSettings.bridge.deleted"));
            await refreshAgents({ silent: true, force: true });
          } catch (err) {
            message.error(
              apiErrorMessage(
                err,
                t("advancedSettings.bridge.deleteFailed"),
                t,
              ),
            );
          }
        }),
      onEdit: (row) => {
        openEditDrawer(row);
      },
      onToggleAutoReconnect: (row, enabled) =>
        runOnRow(row.connection_id, async () => {
          try {
            const updated = await bridgeApi.patch(row.connection_id, {
              auto_reconnect: enabled,
            });
            replaceRow(updated);
          } catch (err) {
            message.error(
              apiErrorMessage(err, t("advancedSettings.bridge.loadFailed"), t),
            );
          }
        }),
      onOpenAgent: (agentId) => {
        navigate(`/chat/${encodeURIComponent(agentId)}`);
      },
    }),
    [
      busyId,
      navigate,
      openEditDrawer,
      refreshAgents,
      refreshRow,
      replaceRow,
      runOnRow,
      syncConnectionAgents,
      t,
    ],
  );

  const columns = useMemo<ColumnsType<BridgeConnection>>(
    () => [
      {
        title: t("advancedSettings.bridge.displayName"),
        dataIndex: "display_name",
        key: "display_name",
        ellipsis: true,
        render: (name: string, row) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary">
              <ExpertIcon
                iconUrl={row.icon_url}
                iconName={row.icon_name || DEFAULT_BRIDGE_ICON}
                size={14}
              />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5 [&_strong]:truncate">
                <strong>{name}</strong>
                {isInboundConnection(row) ? (
                  <Tag style={{ marginInlineEnd: 0 }}>
                    {t("advancedSettings.bridge.inboundTag")}
                  </Tag>
                ) : null}
                <SharedResourceBadge
                  shared={row.shared}
                  owned={isOwnedConnection(row)}
                  ownerName={bridgeOwnerLabel(row)}
                />
              </span>
              {row.notes ? (
                <span className="truncate text-xs text-muted-foreground">
                  {row.notes}
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        title: t("advancedSettings.bridge.colStatus"),
        dataIndex: "status",
        key: "status",
        width: 110,
        render: (_status: string, row) => (
          <Tag color={statusColor(row.status)}>
            {connectionStatusText(row, t)}
          </Tag>
        ),
      },
      {
        title: t("advancedSettings.bridge.autoReconnect"),
        dataIndex: "auto_reconnect",
        key: "auto_reconnect",
        width: 110,
        render: (_value: boolean | undefined, row) =>
          !isOwnedConnection(row) || isInboundConnection(row) ? (
            "—"
          ) : (
            <AutoReconnectControl
              row={row}
              busy={actions.busyId === row.connection_id}
              onToggle={actions.onToggleAutoReconnect}
            />
          ),
      },
      {
        title: t("advancedSettings.bridge.colAgents"),
        key: "agents",
        width: 90,
        render: (_: unknown, row) => {
          const n = (agentsByConn[row.connection_id] || []).length;
          return row.status === "connected" ? n : "—";
        },
      },
      {
        title: t("common.actions"),
        key: "actions",
        width: 240,
        render: (_: unknown, row) => {
          const canManage = isOwnedConnection(row);
          if (!canManage) return "—";
          return (
            <div className="flex flex-wrap items-center gap-0">
              <Button
                size="small"
                type="link"
                icon={<Pencil size={14} />}
                onClick={() => actions.onEdit(row)}
              >
                {t("common.edit")}
              </Button>
              <BridgeDisconnectButton
                row={row}
                connected={row.status === "connected"}
                link
                busy={actions.busyId === row.connection_id}
                onDisconnect={actions.onDisconnect}
                onConnect={actions.onConnect}
              />
              <BridgeDeleteButton
                row={row}
                connected={row.status === "connected"}
                link
                busy={actions.busyId === row.connection_id}
                onDelete={actions.onDelete}
              />
            </div>
          );
        },
      },
    ],
    [actions, agentsByConn, t],
  );

  const viewToggle = (
    <Segmented
      size="small"
      value={viewMode}
      onChange={(v) => setViewMode(v as "table" | "card")}
      options={[
        {
          value: "card",
          label: (
            <span className={VIEW_MODE_LABEL_CLASS}>
              <LayoutGrid size={14} />
              {t("advancedSettings.bridge.viewCard")}
            </span>
          ),
        },
        {
          value: "table",
          label: (
            <span className={VIEW_MODE_LABEL_CLASS}>
              <List size={14} />
              {t("advancedSettings.bridge.viewTable")}
            </span>
          ),
        },
      ]}
    />
  );

  const scopedRows = useMemo(
    () => rows.filter((row) => matchesBridgeScope(row, scope)),
    [rows, scope],
  );
  const visibleRows = useMemo(
    () =>
      scopedRows.filter((row) =>
        matchesResourceAudience(audience, {
          owned: isOwnedConnection(row),
          shared: row.shared,
        }),
      ),
    [audience, scopedRows],
  );
  const audienceFilter =
    scopedRows.length > 0 ? (
      <ResourceAudienceFilter
        value={audience}
        onChange={(value) => setAudience(value as ResourceAudience)}
      />
    ) : null;

  const atConnectionLimit = rows.length >= MAX_BRIDGE_CONNECTIONS;
  const showAddButton = scope !== "inbound";

  const handleToolbarRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, reload]);

  const listToolbar = (
    <div className="flex flex-wrap items-center justify-between gap-3 p-0">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span className="text-[13px] text-muted-foreground">
          {t("advancedSettings.bridge.totalConnections", {
            count: visibleRows.length,
          })}
        </span>
        {audienceFilter}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {viewToggle}
        <Tooltip title={t("common.refresh")}>
          <button
            type="button"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[9px] border border-input bg-card p-0 text-muted-foreground shadow-[var(--shadow-surface)] transition-[color,background-color,border-color] duration-150 hover:enabled:border-[var(--border-strong)] hover:enabled:bg-[var(--chip)] hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            disabled={refreshing}
            onClick={() => void handleToolbarRefresh()}
          >
            <RefreshCw
              size={14}
              className={
                refreshing ? "animate-[spin_0.9s_linear_infinite]" : undefined
              }
            />
          </button>
        </Tooltip>
        {showAddButton ? (
          <Tooltip
            title={
              atConnectionLimit
                ? t("advancedSettings.bridge.addDisabled", {
                    limit: MAX_BRIDGE_CONNECTIONS,
                  })
                : undefined
            }
          >
            <span>
              <button
                type="button"
                className="octop-btn-primary box-border inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border-0 px-3 text-[13px] leading-none font-medium shadow-none transition-[background-color,box-shadow,transform,opacity] duration-150 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={atConnectionLimit}
                onClick={() => setCreateOpen(true)}
              >
                <Plus size={14} />
                {t("advancedSettings.bridge.add")}
              </button>
            </span>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );

  const listBody = loading ? (
    <div className="flex justify-center py-12">
      <Spin />
    </div>
  ) : rows.length === 0 ? (
    <StreamSetupGuide
      className="pt-6 pb-2"
      wide
      plain
      icon={<OctopEmptyMascot />}
      title={t("advancedSettings.bridge.emptyTitle")}
      description={t("advancedSettings.bridge.emptyDesc")}
      steps={[
        {
          label: t("advancedSettings.bridge.emptyGuideStepWhat"),
          detail: t("advancedSettings.bridge.emptyGuideStepWhatDetail"),
        },
        {
          label: t("advancedSettings.bridge.emptyGuideStepHow"),
          detail: t("advancedSettings.bridge.emptyGuideStepHowDetail"),
        },
        {
          label: t("advancedSettings.bridge.emptyGuideStepChat"),
          detail: t("advancedSettings.bridge.emptyGuideStepChatDetail"),
        },
      ]}
      primaryAction={{
        label: t("advancedSettings.bridge.add"),
        onClick: () => setCreateOpen(true),
        icon: <Plus size={14} />,
        disabled: atConnectionLimit,
        title: atConnectionLimit
          ? t("advancedSettings.bridge.addDisabled", {
              limit: MAX_BRIDGE_CONNECTIONS,
            })
          : undefined,
      }}
    />
  ) : (
    <>
      {listToolbar}
      {scopedRows.length === 0 ? (
        <div className="px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground">
          {scope === "inbound"
            ? t("advancedSettings.bridge.emptyInboundTitle")
            : scope === "outbound"
            ? t("advancedSettings.bridge.emptyOutboundTitle")
            : t("resourceAudience.empty")}
          {scope === "inbound" || scope === "outbound" ? (
            <div className="mt-2 text-[13px] text-muted-foreground">
              {scope === "inbound"
                ? t("advancedSettings.bridge.emptyInboundDesc")
                : t("advancedSettings.bridge.emptyOutboundDesc")}
            </div>
          ) : null}
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground">
          {t("resourceAudience.empty")}
        </div>
      ) : showCardView ? (
        <OctopCardGrid className="grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] items-start gap-x-3 gap-y-4 pt-4 pb-6 [&>*]:w-full [&>*]:min-w-0 max-md:grid-cols-[minmax(0,1fr)] max-md:gap-3">
          {visibleRows.map((row) => (
            <BridgeConnectionCard
              key={row.connection_id}
              row={row}
              agents={agentsByConn[row.connection_id] || []}
              actions={actions}
            />
          ))}
        </OctopCardGrid>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <Table<BridgeConnection>
            rowKey="connection_id"
            size="middle"
            pagination={false}
            columns={columns}
            dataSource={visibleRows}
            scroll={{ x: 900 }}
            expandable={{
              expandedRowRender: (row) => (
                <RemoteAgentsBlock
                  row={row}
                  agents={agentsByConn[row.connection_id] || []}
                  onOpen={actions.onOpenAgent}
                />
              ),
              rowExpandable: (row) =>
                row.status === "connected" ||
                (agentsByConn[row.connection_id] || []).length > 0,
            }}
          />
        </div>
      )}
    </>
  );

  const panelBody = !createOnly ? (
    asPage ? (
      <PageShell.Tabbed
        title={t("pageShell.bridge.title")}
        subtitle={t("pageShell.bridge.subtitle")}
        tabBar={
          <TabBar
            plain
            tabs={BRIDGE_SCOPE_TABS}
            activeKey={scope}
            onChange={setScope}
          />
        }
      >
        {listBody}
      </PageShell.Tabbed>
    ) : (
      <>
        <TabPanelHeader
          icon={<Share2 size={18} strokeWidth={1.8} />}
          title={t("advancedSettings.bridge.title")}
          description={t("advancedSettings.bridge.description")}
        />
        {listBody}
      </>
    )
  ) : null;

  return (
    <>
      {panelBody}

      <Sheet
        open={createOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeCreateDrawer();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("advancedSettings.bridge.add")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <p className={DRAWER_HINT_CLASS}>
              {t("advancedSettings.bridge.drawerHint")}
            </p>
            <p className={DRAWER_HINT_CLASS}>
              {t("advancedSettings.bridge.directionHint")}
            </p>
            <p className={DRAWER_HINT_CLASS}>
              {t("advancedSettings.bridge.limitHint", {
                limit: MAX_BRIDGE_CONNECTIONS,
              })}
            </p>
            <Form
              form={form}
              layout="vertical"
              requiredMark={false}
              className={CREATE_FORM_CLASS}
              initialValues={{
                icon_name: DEFAULT_BRIDGE_ICON,
                icon_url: "",
              }}
            >
              <div className={CREATE_SECTION_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("advancedSettings.bridge.sectionIdentity")}
                </div>
                <Form.Item name="icon_name" hidden>
                  <Input />
                </Form.Item>
                <Form.Item name="icon_url" hidden>
                  <Input />
                </Form.Item>
                <Form.Item
                  label={t("advancedSettings.bridge.icon")}
                  tooltip={t("advancedSettings.bridge.iconHint")}
                  className={avatarPickerStyles.formItem}
                >
                  <ResourceAvatarPicker
                    imageUrl={
                      bridgePhotoUrl(createIconUrl) ||
                      (pendingCreateAvatar ? createIconUrl : null)
                    }
                    presetId={createIconName || DEFAULT_BRIDGE_ICON}
                    presets={BRIDGE_AVATAR_PRESETS}
                    disabled={creating || avatarBusy}
                    onPick={(file) => {
                      setPendingCreateAvatar(file);
                      form.setFieldsValue({
                        icon_url: URL.createObjectURL(file),
                      });
                    }}
                    onSelectPreset={(presetId) => {
                      setPendingCreateAvatar(null);
                      form.setFieldsValue({
                        icon_name: presetId ?? DEFAULT_BRIDGE_ICON,
                        icon_url: "",
                      });
                    }}
                    onRemove={
                      createIconUrl || pendingCreateAvatar
                        ? () => {
                            setPendingCreateAvatar(null);
                            form.setFieldsValue({ icon_url: "" });
                          }
                        : undefined
                    }
                  />
                </Form.Item>
                <Form.Item
                  name="display_name"
                  label={t("advancedSettings.bridge.displayName")}
                  tooltip={t("advancedSettings.bridge.displayNameHint")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.displayNameRequired"),
                    },
                    { max: 64 },
                  ]}
                >
                  <Input
                    prefix={<TagIcon {...FIELD_ICON} />}
                    placeholder={t(
                      "advancedSettings.bridge.displayNamePlaceholder",
                    )}
                    maxLength={64}
                    autoFocus
                  />
                </Form.Item>
                <Form.Item
                  name="notes"
                  label={t("advancedSettings.bridge.notes")}
                  className="!mb-1"
                >
                  <Input.TextArea
                    placeholder={t("advancedSettings.bridge.notesPlaceholder")}
                    autoSize={{ minRows: 2, maxRows: 5 }}
                  />
                </Form.Item>
                <TextAssistBar
                  kind="bridge.notes"
                  getName={() =>
                    String(form.getFieldValue("display_name") ?? "")
                  }
                  getText={() => String(form.getFieldValue("notes") ?? "")}
                  onApply={(text) =>
                    form.setFieldsValue({ notes: text.slice(0, 500) })
                  }
                />
              </div>

              <div className={CREATE_SECTION_DIVIDED_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("advancedSettings.bridge.sectionRemote")}
                </div>
                <Form.Item
                  name="peer_base_url"
                  label={t("advancedSettings.bridge.peerUrl")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.peerUrlRequired"),
                    },
                  ]}
                >
                  <Input
                    prefix={<Globe {...FIELD_ICON} />}
                    placeholder={t(
                      "advancedSettings.bridge.peerUrlPlaceholder",
                    )}
                    autoComplete="url"
                  />
                </Form.Item>
                <Form.Item
                  name="peer_username"
                  label={t("advancedSettings.bridge.peerAccount")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.usernameRequired"),
                    },
                  ]}
                >
                  <Input
                    prefix={<User {...FIELD_ICON} />}
                    placeholder={t("advancedSettings.bridge.peerAccount")}
                    autoComplete="username"
                  />
                </Form.Item>
                <Form.Item
                  name="password"
                  label={t("advancedSettings.bridge.password")}
                  rules={[
                    {
                      required: true,
                      message: t("advancedSettings.bridge.passwordRequired"),
                    },
                  ]}
                >
                  <Input.Password
                    prefix={<Lock {...FIELD_ICON} />}
                    placeholder={t("advancedSettings.bridge.password")}
                    autoComplete="current-password"
                  />
                </Form.Item>
              </div>

              <ResourceVisibilityGate allowOwner visibility={createVisibility}>
                <div className="mt-2 flex flex-col gap-0 overflow-hidden rounded-md border border-border">
                  <div className="flex flex-col items-stretch gap-2.5 bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        {t("resourceVisibility.label")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={createVisibility}
                      groupIds={createGroupIds}
                      onChange={(next) => {
                        setCreateVisibility(next.visibility);
                        setCreateGroupIds(
                          next.visibility === "groups" ? next.groupIds : [],
                        );
                      }}
                    />
                  </div>
                </div>
              </ResourceVisibilityGate>
            </Form>

            {probeResult ? (
              <div className={PROBE_PANEL_CLASS}>
                <div className={PROBE_PANEL_HEAD_CLASS}>
                  <Activity size={14} />
                  {t("advancedSettings.bridge.probeResultTitle", {
                    name: probeResult.peer_display_name,
                    count: probeResult.agent_count,
                  })}
                </div>
                <ProbeAgentList agents={probeResult.agents} />
              </div>
            ) : null}
          </div>
          <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-border">
            <Button onClick={closeCreateDrawer}>{t("common.cancel")}</Button>
            <Button
              icon={<Activity size={14} />}
              loading={probing}
              onClick={() => void onProbe()}
            >
              {t("advancedSettings.bridge.probe")}
            </Button>
            <Button
              type="primary"
              loading={creating}
              disabled={atConnectionLimit}
              icon={<Cloudy size={14} />}
              onClick={() => void onCreate()}
            >
              {t("advancedSettings.bridge.addConfirm")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet
        open={editOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeEditDrawer();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("advancedSettings.bridge.editTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <p className={DRAWER_HINT_CLASS}>
              {t(
                editTarget && isInboundConnection(editTarget)
                  ? "advancedSettings.bridge.editHintInbound"
                  : "advancedSettings.bridge.editHint",
              )}
            </p>
            <Form
              form={editForm}
              layout="vertical"
              requiredMark={false}
              className={CREATE_FORM_CLASS}
            >
              <div className={CREATE_SECTION_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("advancedSettings.bridge.sectionIdentity")}
                </div>
                <Form.Item name="icon_name" hidden>
                  <Input />
                </Form.Item>
                <Form.Item name="icon_url" hidden>
                  <Input />
                </Form.Item>
                <Form.Item
                  label={t("advancedSettings.bridge.icon")}
                  tooltip={t("advancedSettings.bridge.iconHint")}
                  className={avatarPickerStyles.formItem}
                >
                  <ResourceAvatarPicker
                    imageUrl={bridgePhotoUrl(editIconUrl)}
                    presetId={editIconName || DEFAULT_BRIDGE_ICON}
                    presets={BRIDGE_AVATAR_PRESETS}
                    disabled={editing || avatarBusy}
                    onPick={(file) => {
                      if (!editTarget) return;
                      void (async () => {
                        setAvatarBusy(true);
                        try {
                          const result = await bridgeApi.uploadAvatar(
                            editTarget.connection_id,
                            file,
                          );
                          editForm.setFieldsValue({
                            icon_url: result.icon_url,
                          });
                          setEditTarget((prev) =>
                            prev
                              ? { ...prev, icon_url: result.icon_url }
                              : prev,
                          );
                        } catch (err) {
                          message.error(
                            apiErrorMessage(
                              err,
                              t("experts.avatarUploadFailed"),
                              t,
                            ),
                          );
                          throw err;
                        } finally {
                          setAvatarBusy(false);
                        }
                      })();
                    }}
                    onSelectPreset={(presetId) => {
                      void (async () => {
                        const nextName = presetId ?? DEFAULT_BRIDGE_ICON;
                        if (editTarget && isUploadedAvatarUrl(editIconUrl)) {
                          setAvatarBusy(true);
                          try {
                            await bridgeApi.deleteAvatar(
                              editTarget.connection_id,
                            );
                          } catch {
                            // Preset still applied on save.
                          } finally {
                            setAvatarBusy(false);
                          }
                        }
                        editForm.setFieldsValue({
                          icon_name: nextName,
                          icon_url: "",
                        });
                        setEditTarget((prev) =>
                          prev
                            ? { ...prev, icon_name: nextName, icon_url: "" }
                            : prev,
                        );
                      })();
                    }}
                    onRemove={
                      editIconUrl
                        ? () => {
                            void (async () => {
                              if (
                                editTarget &&
                                isUploadedAvatarUrl(editIconUrl)
                              ) {
                                setAvatarBusy(true);
                                try {
                                  await bridgeApi.deleteAvatar(
                                    editTarget.connection_id,
                                  );
                                } catch (err) {
                                  message.error(
                                    apiErrorMessage(
                                      err,
                                      t("experts.avatarRemoveFailed"),
                                      t,
                                    ),
                                  );
                                } finally {
                                  setAvatarBusy(false);
                                }
                              }
                              editForm.setFieldsValue({ icon_url: "" });
                              setEditTarget((prev) =>
                                prev ? { ...prev, icon_url: "" } : prev,
                              );
                            })();
                          }
                        : undefined
                    }
                  />
                </Form.Item>
                <Form.Item
                  name="display_name"
                  label={t("advancedSettings.bridge.displayName")}
                  tooltip={t("advancedSettings.bridge.displayNameHint")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.displayNameRequired"),
                    },
                    { max: 64 },
                  ]}
                >
                  <Input
                    prefix={<TagIcon {...FIELD_ICON} />}
                    placeholder={t(
                      "advancedSettings.bridge.displayNamePlaceholder",
                    )}
                    maxLength={64}
                    autoFocus
                  />
                </Form.Item>
                <Form.Item
                  name="notes"
                  label={t("advancedSettings.bridge.notes")}
                  className="!mb-1"
                >
                  <Input.TextArea
                    placeholder={t("advancedSettings.bridge.notesPlaceholder")}
                    autoSize={{ minRows: 2, maxRows: 5 }}
                  />
                </Form.Item>
                <TextAssistBar
                  kind="bridge.notes"
                  getName={() =>
                    String(editForm.getFieldValue("display_name") ?? "")
                  }
                  getText={() => String(editForm.getFieldValue("notes") ?? "")}
                  onApply={(text) =>
                    editForm.setFieldsValue({ notes: text.slice(0, 500) })
                  }
                />
              </div>

              {editTarget && !isInboundConnection(editTarget) ? (
                <div className={CREATE_SECTION_DIVIDED_CLASS}>
                  <div className={CREATE_SECTION_TITLE_CLASS}>
                    {t("advancedSettings.bridge.sectionRemote")}
                  </div>
                  <Form.Item
                    name="peer_base_url"
                    label={t("advancedSettings.bridge.peerUrl")}
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: t("advancedSettings.bridge.peerUrlRequired"),
                      },
                    ]}
                  >
                    <Input
                      prefix={<Globe {...FIELD_ICON} />}
                      placeholder={t(
                        "advancedSettings.bridge.peerUrlPlaceholder",
                      )}
                      autoComplete="url"
                    />
                  </Form.Item>
                  <Form.Item
                    name="peer_username"
                    label={t("advancedSettings.bridge.peerAccount")}
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: t("advancedSettings.bridge.usernameRequired"),
                      },
                    ]}
                  >
                    <Input
                      prefix={<User {...FIELD_ICON} />}
                      placeholder={t("advancedSettings.bridge.peerAccount")}
                      autoComplete="username"
                    />
                  </Form.Item>
                  <Form.Item
                    name="password"
                    label={t("advancedSettings.bridge.password")}
                    extra={t("advancedSettings.bridge.passwordKeepHint")}
                    rules={[{ max: 256 }]}
                  >
                    <Input.Password
                      prefix={<Lock {...FIELD_ICON} />}
                      placeholder={t(
                        "advancedSettings.bridge.passwordKeepPlaceholder",
                      )}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                </div>
              ) : null}

              <ResourceVisibilityGate allowOwner visibility={editVisibility}>
                <div className="mt-2 flex flex-col gap-0 overflow-hidden rounded-md border border-border">
                  <div className="flex flex-col items-stretch gap-2.5 bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        {t("resourceVisibility.label")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={editVisibility}
                      groupIds={editGroupIds}
                      onChange={(next) => {
                        setEditVisibility(next.visibility);
                        setEditGroupIds(
                          next.visibility === "groups" ? next.groupIds : [],
                        );
                      }}
                    />
                  </div>
                </div>
              </ResourceVisibilityGate>
            </Form>

            {editProbeResult ? (
              <div className={PROBE_PANEL_CLASS}>
                <div className={PROBE_PANEL_HEAD_CLASS}>
                  <Activity size={14} />
                  {t("advancedSettings.bridge.probeResultTitle", {
                    name: editProbeResult.peer_display_name,
                    count: editProbeResult.agent_count,
                  })}
                </div>
                <ProbeAgentList agents={editProbeResult.agents} />
              </div>
            ) : null}
          </div>
          <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-border">
            <Button onClick={closeEditDrawer}>{t("common.cancel")}</Button>
            {editTarget && !isInboundConnection(editTarget) ? (
              <Button
                loading={editProbing}
                onClick={() => void onEditProbe()}
                icon={<Activity size={14} />}
              >
                {t("advancedSettings.bridge.probe")}
              </Button>
            ) : null}
            <Button
              type="primary"
              loading={editing}
              icon={<Cloudy size={14} />}
              onClick={() => void onSaveEdit()}
            >
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
