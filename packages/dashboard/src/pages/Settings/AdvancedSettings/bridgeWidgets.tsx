import { useState, type ReactNode } from "react";
import { Button, Tag, Tooltip } from "@octop/ui";
import { useTranslation } from "react-i18next";

import {
  DEFAULT_BRIDGE_AVATAR_ICON,
  isUploadedAvatarUrl,
} from "@/components/AvatarPicker";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { ExpertIcon } from "@/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../../Experts/components/ManagedAvatarMark";
import {
  type BridgeConnection,
  type BridgeProbeAgent,
  type BridgeRemoteAgent,
} from "@/api/modules/bridge";
import { type TabBarItem } from "@/components/TabLabel/TabBar";

export const PROBE_BOX_CLASS =
  "flex w-full items-center gap-3 rounded-[10px] border border-border bg-muted px-3 py-2.5 text-left text-foreground";
export const CREATE_SECTION_CLASS = "flex flex-col gap-3";
export const CREATE_SECTION_DIVIDED_CLASS =
  "flex flex-col gap-3 border-t border-border pt-3.5";
export const CREATE_SECTION_TITLE_CLASS =
  "m-0 text-xs font-semibold uppercase tracking-[0.4px] text-muted-foreground";
export const CREATE_FORM_CLASS =
  "flex flex-col gap-3.5 [&_.octop-form-item-extra]:mt-1 [&_.octop-form-item-extra]:text-xs [&_.octop-form-item-extra]:leading-normal [&_.octop-form-item-extra]:text-muted-foreground";
export const DRAWER_HINT_CLASS =
  "m-0 mb-3 rounded-[10px] border border-border bg-muted/40 px-3 py-2.5 text-xs leading-5 text-muted-foreground";
export const PROBE_PANEL_CLASS = "mt-5 border-t border-border pt-4";
export const PROBE_PANEL_HEAD_CLASS =
  "mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-foreground";
export const VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1";

export const BRIDGE_ACCENT = "var(--primary)";
export const DEFAULT_BRIDGE_ICON = DEFAULT_BRIDGE_AVATAR_ICON;
export const MAX_BRIDGE_CONNECTIONS = 10;

export type BridgeScope = "all" | "outbound" | "inbound";

export const BRIDGE_SCOPE_TABS: TabBarItem<BridgeScope>[] = [
  { key: "all", labelKey: "advancedSettings.bridge.tabAll" },
  { key: "outbound", labelKey: "advancedSettings.bridge.tabOutbound" },
  { key: "inbound", labelKey: "advancedSettings.bridge.tabInbound" },
];

export function matchesBridgeScope(
  row: BridgeConnection,
  scope: BridgeScope,
): boolean {
  if (scope === "outbound") return !row.inbound;
  if (scope === "inbound") return Boolean(row.inbound);
  return true;
}

export function visibilityFromRow(row: {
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

export function visibilityFields(
  visibility: ResourceVisibilityMode,
  groupIds: string[],
) {
  return {
    visibility,
    group_ids: visibility === "groups" ? groupIds : [],
    shared: visibility !== "owner",
  };
}

export function isOwnedConnection(row: BridgeConnection): boolean {
  return row.is_owner !== false;
}

export function bridgeOwnerLabel(row: BridgeConnection): string {
  return (row.owner_display_name || row.owner_username || "").trim();
}

export const FIELD_ICON = {
  size: 16 as const,
  style: { color: "var(--muted-foreground)" },
};

export function BridgeConnectionAvatar({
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

export function bridgePhotoUrl(url?: string | null): string | null {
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

export function statusColor(status: string): string {
  if (status === "connected") return "success";
  if (status === "connecting" || status === "error") return "warning";
  return "default";
}

export function isInboundConnection(row: BridgeConnection): boolean {
  return Boolean(row.inbound) || !row.has_password;
}

export function connectionStatusText(
  row: BridgeConnection,
  t: (key: string) => string,
): string {
  if (isInboundConnection(row) && row.status !== "connected") {
    return t("advancedSettings.bridge.status.offline");
  }
  return t(`advancedSettings.bridge.status.${row.status}`);
}

export function InboundLockedControl({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Tooltip title={t("advancedSettings.bridge.inboundActionDisabled")}>
      <span className="inline-flex cursor-not-allowed items-center *:pointer-events-none">
        {children}
      </span>
    </Tooltip>
  );
}

export const CARD_AGENT_PREVIEW_LIMIT = 4;

export function AgentAvatar({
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
        className="relative inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted/70 leading-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/10 dark:after:border-white/[0.16] has-[[data-avatar-frame]]:bg-transparent! has-[[data-avatar-frame]]:after:hidden"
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

export function KindTag({ kind }: { kind?: string | null }) {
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

export function AgentListItem({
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

export function AgentListToggle({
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

export function ProbeAgentList({ agents }: { agents: BridgeProbeAgent[] }) {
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

export function RemoteAgentsBlock({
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
    <div className="mt-0 mb-1.5 text-xs leading-4.5 font-normal text-muted-foreground">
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
        <p className="m-0 text-xs leading-normal wrap-break-word text-muted-foreground">
          {t("advancedSettings.bridge.noAgents")}
        </p>
      </div>
    );
  }
  return null;
}
