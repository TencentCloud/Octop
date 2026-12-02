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
  Drawer,
  Form,
  Input,
  Popconfirm,
  Segmented,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { message } from "@/utils/antdMessage";
import {
  Activity,
  Eye,
  EyeOff,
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
  inboundPeerAddress,
  inboundSourceIp,
  maskPeerAccount,
  maskPeerAddress,
  peerHostLabel,
} from "./bridgePeerLabel";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import { TabPanelHeader } from "./TabPanelHeader";
import styles from "./BridgeSettings.module.less";

const BRIDGE_ACCENT = "var(--fn-color-brand)";
const DEFAULT_BRIDGE_ICON = DEFAULT_BRIDGE_AVATAR_ICON;
const MAX_BRIDGE_CONNECTIONS = 10;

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
  style: { color: "var(--fn-text-tertiary)" },
};

function BridgeConnectionAvatar({
  iconUrl,
  iconName,
  size = 18,
}: {
  iconUrl?: string | null;
  iconName?: string | null;
  size?: number;
}) {
  return (
    <ExpertIcon
      iconUrl={iconUrl}
      iconName={iconName || DEFAULT_BRIDGE_ICON}
      size={size}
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

type PeerSecret = "address" | "account" | "ip";

interface BridgePrivacy {
  hidePeerInfo: boolean;
  isRevealed: (connectionId: string, field: PeerSecret) => boolean;
}

/** The edit drawer is the data surface, so it always shows unmasked values. */
const PLAIN_PRIVACY: BridgePrivacy = {
  hidePeerInfo: false,
  isRevealed: () => false,
};

function revealKey(connectionId: string, field: PeerSecret): string {
  return `${connectionId}:${field}`;
}

/**
 * Per-field reveal for peer address, account, and source IP.
 * Reveals are session-only, so a reload always comes back masked.
 */
function useBridgePeerPrivacy() {
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const toggleReveal = useCallback(
    (connectionId: string, field: PeerSecret) => {
      const key = revealKey(connectionId, field);
      setRevealedIds((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [],
  );

  const isRevealed = useCallback(
    (connectionId: string, field: PeerSecret) =>
      revealedIds.has(revealKey(connectionId, field)),
    [revealedIds],
  );

  return { toggleReveal, isRevealed };
}

/** True when this field must stay masked. */
function shouldMaskPeer(
  privacy: BridgePrivacy,
  connectionId: string,
  field: PeerSecret,
): boolean {
  return privacy.hidePeerInfo && !privacy.isRevealed(connectionId, field);
}

function PeerRevealButton({
  masked,
  fieldLabel,
  onToggle,
}: {
  masked: boolean;
  fieldLabel: string;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const action = t(
    masked
      ? "advancedSettings.bridge.revealPeerInfo"
      : "advancedSettings.bridge.hidePeerInfoAgain",
  );
  const label = `${action} ${fieldLabel}`;
  return (
    <Tooltip title={action}>
      <Button
        className={styles.peerRevealBtn}
        size="small"
        type="text"
        aria-label={label}
        aria-pressed={!masked}
        icon={masked ? <Eye size={14} /> : <EyeOff size={14} />}
        onClick={onToggle}
      />
    </Tooltip>
  );
}

function PeerSecretValue({
  connectionId,
  field,
  fieldLabel,
  plain,
  maskedText,
  title,
  privacy,
  onToggle,
}: {
  connectionId: string;
  field: PeerSecret;
  fieldLabel: string;
  plain: string;
  maskedText: string;
  title?: string;
  privacy: BridgePrivacy;
  onToggle: (connectionId: string, field: PeerSecret) => void;
}) {
  const hidden = shouldMaskPeer(privacy, connectionId, field);
  const text = plain ? (hidden ? maskedText : plain) : "—";
  return (
    <span className={styles.peerSecret}>
      <span className={styles.peerSecretText} title={title}>
        {text}
      </span>
      {privacy.hidePeerInfo && plain ? (
        <PeerRevealButton
          masked={hidden}
          fieldLabel={fieldLabel}
          onToggle={() => onToggle(connectionId, field)}
        />
      ) : null}
    </span>
  );
}

function InboundPeerFacts({
  row,
  privacy,
  onToggleReveal,
}: {
  row: BridgeConnection;
  privacy: BridgePrivacy;
  onToggleReveal: (connectionId: string, field: PeerSecret) => void;
}) {
  const { t } = useTranslation();
  const address = inboundPeerAddress(row);
  const sourceIp = inboundSourceIp(row);
  const addressLabel = t("advancedSettings.bridge.peerUrl");
  const accountLabel = t("advancedSettings.bridge.peerAccount");
  return (
    <>
      <div className={styles.infoRow}>
        <span className={styles.infoLabel}>{addressLabel}</span>
        <PeerSecretValue
          connectionId={row.connection_id}
          field="address"
          fieldLabel={addressLabel}
          plain={address ? peerHostLabel(address) : ""}
          maskedText={address ? maskPeerAddress(peerHostLabel(address)) : ""}
          title={address || undefined}
          privacy={privacy}
          onToggle={onToggleReveal}
        />
      </div>
      {sourceIp ? (
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>
            {t("advancedSettings.bridge.peerIp")}
          </span>
          <PeerSecretValue
            connectionId={row.connection_id}
            field="ip"
            fieldLabel={t("advancedSettings.bridge.peerIp")}
            plain={sourceIp}
            maskedText={maskPeerAddress(sourceIp)}
            privacy={privacy}
            onToggle={onToggleReveal}
          />
        </div>
      ) : null}
      <div className={styles.infoRow}>
        <span className={styles.infoLabel}>{accountLabel}</span>
        <PeerSecretValue
          connectionId={row.connection_id}
          field="account"
          fieldLabel={accountLabel}
          plain={row.peer_username}
          maskedText={maskPeerAccount(row.peer_username)}
          title={t("advancedSettings.bridge.peerAccountHint")}
          privacy={privacy}
          onToggle={onToggleReveal}
        />
      </div>
    </>
  );
}

function InboundLockedControl({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Tooltip title={t("advancedSettings.bridge.inboundActionDisabled")}>
      <span className={styles.inboundLocked}>{children}</span>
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
        className={styles.probeAvatar}
        style={{ color: color || "var(--fn-color-brand, #000000)" }}
        aria-label={name}
      >
        <ExpertIcon
          iconUrl={iconUrl}
          iconName={iconName}
          size={40}
          className={styles.probeAvatarImg}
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
      <div className={styles.probeBody}>
        <div className={styles.probeNameRow}>
          <div className={styles.probeName}>{name}</div>
          <KindTag kind={kind} />
        </div>
        {text ? <div className={styles.probeDesc}>{text}</div> : null}
      </div>
    </>
  );
  if (onClick) {
    return (
      <li>
        <button
          type="button"
          className={flat ? styles.agentRowBtn : styles.connectedAgentBtn}
          onClick={onClick}
          data-agent-id={agentId}
        >
          {body}
        </button>
      </li>
    );
  }
  return <li className={styles.probeItem}>{body}</li>;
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
      className={styles.probeMoreBtn}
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
      <p className={styles.probeEmpty}>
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
      <ul className={styles.probeList}>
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
  if (agents.length > 0) {
    const visible =
      expanded || agents.length <= CARD_AGENT_PREVIEW_LIMIT
        ? agents
        : agents.slice(0, CARD_AGENT_PREVIEW_LIMIT);
    return (
      <>
        <ul className={styles.agentList}>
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
      </>
    );
  }
  if (row.status === "connected") {
    return (
      <p className={styles.meta}>{t("advancedSettings.bridge.noAgents")}</p>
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
  onToggleReveal: (connectionId: string, field: PeerSecret) => void;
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
  const buttonType = link ? "link" : "text";
  if (inbound) {
    return (
      <InboundLockedControl>
        <Button
          size="small"
          type={buttonType}
          disabled
          icon={connected ? <Unplug size={14} /> : <Cloudy size={14} />}
        >
          {t(
            connected
              ? "advancedSettings.bridge.disconnect"
              : "advancedSettings.bridge.connect",
          )}
        </Button>
      </InboundLockedControl>
    );
  }
  if (!connected) {
    return (
      <Button
        size="small"
        type={buttonType}
        icon={<Cloudy size={14} />}
        loading={busy}
        disabled={busy}
        onClick={() => void onConnect(row)}
      >
        {t("advancedSettings.bridge.connect")}
      </Button>
    );
  }
  return (
    <Popconfirm
      title={t("advancedSettings.bridge.disconnectTitle")}
      description={t("advancedSettings.bridge.disconnectDesc", {
        name: row.display_name,
      })}
      okText={t("advancedSettings.bridge.disconnect")}
      cancelText={t("common.cancel")}
      okButtonProps={{ danger: true }}
      onConfirm={() => void onDisconnect(row)}
    >
      <Button
        size="small"
        type={buttonType}
        icon={<Unplug size={14} />}
        loading={busy}
        disabled={busy}
      >
        {t("advancedSettings.bridge.disconnect")}
      </Button>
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
  const button = (
    <Button
      size="small"
      type={link ? "link" : "text"}
      danger
      disabled={locked || busy}
      loading={busy}
      icon={<Trash2 size={14} />}
      aria-label={t("advancedSettings.bridge.delete")}
    >
      {link ? t("common.delete") : null}
    </Button>
  );
  const trigger = link ? (
    button
  ) : (
    <Tooltip title={t("advancedSettings.bridge.delete")}>{button}</Tooltip>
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
      okText={t("common.delete")}
      cancelText={t("common.cancel")}
      okButtonProps={{ danger: true }}
      onConfirm={() => void onDelete(row)}
    >
      {trigger}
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
    <span className={labeled ? styles.autoReconnectInline : undefined}>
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
  privacy,
}: {
  row: BridgeConnection;
  agents: BridgeRemoteAgent[];
  actions: ConnectionActions;
  privacy: BridgePrivacy;
}) {
  const { t } = useTranslation();
  const connected = row.status === "connected";
  const addressLabel = t("advancedSettings.bridge.peerUrl");
  const accountLabel = t("advancedSettings.bridge.peerAccount");
  const notes = row.notes?.trim() || "";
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
              color: "var(--fn-color-brand)",
              background:
                "color-mix(in srgb, var(--fn-color-brand) 10%, transparent)",
            }}
          >
            <BridgeConnectionAvatar
              iconUrl={row.icon_url}
              iconName={row.icon_name}
              size={22}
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
                  ? { color: "#088f50", background: "#e7f8f0" }
                  : { color: "#d97706", background: "rgba(217, 119, 6, 0.12)" }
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
      </OctopCardHeader>

      <OctopCardDesc compact title={notes || undefined}>
        {notes || "\u00a0"}
      </OctopCardDesc>

      <div className={styles.cardBodySection}>
        <div className={styles.backendCardInfo}>
          {isInboundConnection(row) ? (
            <InboundPeerFacts
              row={row}
              privacy={privacy}
              onToggleReveal={actions.onToggleReveal}
            />
          ) : (
            <>
              <div className={styles.infoRow}>
                <span className={styles.infoLabel}>{addressLabel}</span>
                <PeerSecretValue
                  connectionId={row.connection_id}
                  field="address"
                  fieldLabel={addressLabel}
                  plain={peerHostLabel(row.peer_base_url)}
                  maskedText={maskPeerAddress(peerHostLabel(row.peer_base_url))}
                  title={row.peer_base_url}
                  privacy={privacy}
                  onToggle={actions.onToggleReveal}
                />
              </div>
              <div className={styles.infoRow}>
                <span className={styles.infoLabel}>{accountLabel}</span>
                <PeerSecretValue
                  connectionId={row.connection_id}
                  field="account"
                  fieldLabel={accountLabel}
                  plain={row.peer_username}
                  maskedText={maskPeerAccount(row.peer_username)}
                  privacy={privacy}
                  onToggle={actions.onToggleReveal}
                />
              </div>
            </>
          )}
          {isInboundConnection(row) ? (
            <p className={styles.explain}>
              {connected
                ? t("advancedSettings.bridge.inboundHint")
                : t("advancedSettings.bridge.inboundOfflineHint")}
            </p>
          ) : null}
          {row.last_error ? (
            <p className={styles.metaError}>
              {formatBridgeLastError(row.last_error, t)}
            </p>
          ) : null}
        </div>

        <RemoteAgentsBlock
          row={row}
          agents={agents}
          onOpen={actions.onOpenAgent}
        />
      </div>

      <OctopCardFooter>
        <OctopCardFooterStart>
          {isOwnedConnection(row) && !isInboundConnection(row) ? (
            <AutoReconnectControl
              row={row}
              labeled
              busy={actions.busyId === row.connection_id}
              onToggle={actions.onToggleAutoReconnect}
            />
          ) : null}
        </OctopCardFooterStart>
        <OctopCardFooterRight>
          {isOwnedConnection(row) ? (
            <>
              <Tooltip title={t("common.edit")}>
                <OctopCardIconBtn
                  aria-label={t("common.edit")}
                  onClick={() => actions.onEdit(row)}
                >
                  <Pencil size={14} />
                </OctopCardIconBtn>
              </Tooltip>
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
  const { toggleReveal, isRevealed } = useBridgePeerPrivacy();
  const privacy = useMemo<BridgePrivacy>(
    () => ({ hidePeerInfo: true, isRevealed }),
    [isRevealed],
  );
  const [audience, setAudience] = useState<ResourceAudience>("all");
  const [loading, setLoading] = useState(true);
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
        notes: row.notes ?? "",
        icon_name: row.icon_name || DEFAULT_BRIDGE_ICON,
        icon_url: row.icon_url || "",
        peer_base_url: row.peer_base_url,
        peer_username: row.peer_username,
        password: "",
      });
      setEditOpen(true);
    },
    [editForm],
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
      onToggleReveal: (connectionId, field) => {
        toggleReveal(connectionId, field);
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
      toggleReveal,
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
          <div className={styles.tableNameCell}>
            <span className={styles.tableNameIcon}>
              <ExpertIcon
                iconUrl={row.icon_url}
                iconName={row.icon_name || DEFAULT_BRIDGE_ICON}
                size={14}
              />
            </span>
            <div className={styles.tableNameText}>
              <span className={styles.tableNameTitle}>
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
                <span className={styles.tableNameNote}>{row.notes}</span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        title: t("advancedSettings.bridge.peerUrl"),
        dataIndex: "peer_base_url",
        key: "peer_base_url",
        ellipsis: true,
        render: (url: string, row) => {
          const address = isInboundConnection(row)
            ? inboundPeerAddress(row)
            : url;
          const label = t("advancedSettings.bridge.peerUrl");
          return (
            <PeerSecretValue
              connectionId={row.connection_id}
              field="address"
              fieldLabel={label}
              plain={address}
              maskedText={address ? maskPeerAddress(address) : ""}
              title={address || undefined}
              privacy={privacy}
              onToggle={actions.onToggleReveal}
            />
          );
        },
      },
      {
        title: t("advancedSettings.bridge.peerAccount"),
        dataIndex: "peer_username",
        key: "peer_username",
        width: 160,
        ellipsis: true,
        render: (name: string, row) => {
          const label = t("advancedSettings.bridge.peerAccount");
          return (
            <PeerSecretValue
              connectionId={row.connection_id}
              field="account"
              fieldLabel={label}
              plain={name}
              maskedText={name ? maskPeerAccount(name) : ""}
              privacy={privacy}
              onToggle={actions.onToggleReveal}
            />
          );
        },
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
            <div className={styles.tableActions}>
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
    [actions, agentsByConn, privacy, t],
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
            <span className={styles.viewModeLabel}>
              <LayoutGrid size={14} />
              {t("advancedSettings.bridge.viewCard")}
            </span>
          ),
        },
        {
          value: "table",
          label: (
            <span className={styles.viewModeLabel}>
              <List size={14} />
              {t("advancedSettings.bridge.viewTable")}
            </span>
          ),
        },
      ]}
    />
  );

  const visibleRows = useMemo(
    () =>
      rows.filter((row) =>
        matchesResourceAudience(audience, {
          owned: isOwnedConnection(row),
          shared: row.shared,
        }),
      ),
    [audience, rows],
  );
  const audienceFilter =
    rows.length > 0 ? (
      <ResourceAudienceFilter
        value={audience}
        onChange={(value) => setAudience(value as ResourceAudience)}
      />
    ) : null;

  const atConnectionLimit = rows.length >= MAX_BRIDGE_CONNECTIONS;
  const headerActions = (
    <>
      {rows.length > 0 ? viewToggle : null}
      <Button icon={<RefreshCw size={14} />} onClick={() => void reload()}>
        {t("common.refresh")}
      </Button>
      <Tooltip
        title={
          atConnectionLimit
            ? t("advancedSettings.bridge.addDisabled", {
                limit: MAX_BRIDGE_CONNECTIONS,
              })
            : undefined
        }
      >
        <Button
          type="primary"
          icon={<Plus size={14} />}
          disabled={atConnectionLimit}
          onClick={() => setCreateOpen(true)}
        >
          {t("advancedSettings.bridge.add")}
        </Button>
      </Tooltip>
    </>
  );

  return (
    <>
      {!createOnly ? (
        <>
          {asPage ? (
            <div className={styles.pageToolbar}>
              <div className={styles.pageToolbarStart}>
                <span className={styles.gridCount}>
                  {!loading && rows.length > 0
                    ? t("advancedSettings.bridge.totalConnections", {
                        count: visibleRows.length,
                      })
                    : null}
                </span>
                {audienceFilter}
              </div>
              <div className={styles.pageToolbarActions}>{headerActions}</div>
            </div>
          ) : (
            <TabPanelHeader
              icon={<Share2 size={18} strokeWidth={1.8} />}
              title={t("advancedSettings.bridge.title")}
              description={t("advancedSettings.bridge.description")}
              actions={headerActions}
            />
          )}

          {loading ? (
            <div className={styles.loading}>
              <Spin />
            </div>
          ) : rows.length === 0 ? (
            <StreamSetupGuide
              className={styles.emptyGuide}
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
              {!asPage ? (
                <div className={styles.gridToolbar}>
                  <span className={styles.gridCount}>
                    {t("advancedSettings.bridge.totalConnections", {
                      count: visibleRows.length,
                    })}
                  </span>
                  {audienceFilter}
                </div>
              ) : null}
              {visibleRows.length === 0 ? (
                <div className={styles.filterEmpty}>
                  {t("resourceAudience.empty")}
                </div>
              ) : showCardView ? (
                <OctopCardGrid className={styles.cardGrid}>
                  {visibleRows.map((row) => (
                    <BridgeConnectionCard
                      key={row.connection_id}
                      row={row}
                      agents={agentsByConn[row.connection_id] || []}
                      actions={actions}
                      privacy={privacy}
                    />
                  ))}
                </OctopCardGrid>
              ) : (
                <div className={styles.tableWrap}>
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
          )}
        </>
      ) : null}

      <Drawer
        title={t("advancedSettings.bridge.add")}
        open={createOpen}
        onClose={closeCreateDrawer}
        width={isMobile ? "100%" : 520}
        placement="right"
        destroyOnHidden
        className={styles.createDrawer}
        footer={
          <div className={styles.drawerFooter}>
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
          </div>
        }
      >
        <p className={styles.drawerHint}>
          {t("advancedSettings.bridge.drawerHint")}
        </p>
        <p className={styles.drawerHint}>
          {t("advancedSettings.bridge.directionHint")}
        </p>
        <p className={styles.drawerHint}>
          {t("advancedSettings.bridge.limitHint", {
            limit: MAX_BRIDGE_CONNECTIONS,
          })}
        </p>
        <Form
          form={form}
          layout="vertical"
          requiredMark={false}
          className={styles.createForm}
          initialValues={{
            icon_name: DEFAULT_BRIDGE_ICON,
            icon_url: "",
          }}
        >
          <div className={styles.createSection}>
            <div className={styles.createSectionTitle}>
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
              className={styles.textAssistField}
            >
              <Input.TextArea
                placeholder={t("advancedSettings.bridge.notesPlaceholder")}
                autoSize={{ minRows: 2, maxRows: 5 }}
              />
            </Form.Item>
            <TextAssistBar
              kind="bridge.notes"
              getName={() => String(form.getFieldValue("display_name") ?? "")}
              getText={() => String(form.getFieldValue("notes") ?? "")}
              onApply={(text) =>
                form.setFieldsValue({ notes: text.slice(0, 500) })
              }
            />
          </div>

          <div className={styles.createSection}>
            <div className={styles.createSectionTitle}>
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
                placeholder={t("advancedSettings.bridge.peerUrlPlaceholder")}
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
            <div className={styles.formOptions}>
              <div className={styles.formOptionRowVisibility}>
                <div className={styles.formOptionCopy}>
                  <span className={styles.switchLabel}>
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
          <div className={styles.probePanel}>
            <div className={styles.probePanelHead}>
              <Activity size={14} />
              {t("advancedSettings.bridge.probeResultTitle", {
                name: probeResult.peer_display_name,
                count: probeResult.agent_count,
              })}
            </div>
            <ProbeAgentList agents={probeResult.agents} />
          </div>
        ) : null}
      </Drawer>

      <Drawer
        title={t("advancedSettings.bridge.editTitle")}
        open={editOpen}
        onClose={closeEditDrawer}
        width={isMobile ? "100%" : 520}
        destroyOnClose
        footer={
          <div className={styles.drawerFooter}>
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
          </div>
        }
      >
        <p className={styles.drawerHint}>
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
          className={styles.createForm}
        >
          <div className={styles.createSection}>
            <div className={styles.createSectionTitle}>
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
                      editForm.setFieldsValue({ icon_url: result.icon_url });
                      setEditTarget((prev) =>
                        prev ? { ...prev, icon_url: result.icon_url } : prev,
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
                        await bridgeApi.deleteAvatar(editTarget.connection_id);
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
                          if (editTarget && isUploadedAvatarUrl(editIconUrl)) {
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
              className={styles.textAssistField}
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

          {editTarget && isInboundConnection(editTarget) ? (
            <div className={styles.createSection}>
              <div className={styles.createSectionTitle}>
                {t("advancedSettings.bridge.sectionRemote")}
              </div>
              <InboundPeerFacts
                row={editTarget}
                privacy={PLAIN_PRIVACY}
                onToggleReveal={() => {}}
              />
            </div>
          ) : null}

          {editTarget && !isInboundConnection(editTarget) ? (
            <div className={styles.createSection}>
              <div className={styles.createSectionTitle}>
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
                  placeholder={t("advancedSettings.bridge.peerUrlPlaceholder")}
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
            <div className={styles.formOptions}>
              <div className={styles.formOptionRowVisibility}>
                <div className={styles.formOptionCopy}>
                  <span className={styles.switchLabel}>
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
          <div className={styles.probePanel}>
            <div className={styles.probePanelHead}>
              <Activity size={14} />
              {t("advancedSettings.bridge.probeResultTitle", {
                name: editProbeResult.peer_display_name,
                count: editProbeResult.agent_count,
              })}
            </div>
            <ProbeAgentList agents={editProbeResult.agents} />
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
