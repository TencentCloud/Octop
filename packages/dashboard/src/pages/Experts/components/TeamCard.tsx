import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Dropdown, Switch, Tooltip, type MenuProps } from "@octop/ui";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";
import { copyText } from "@/utils/copyText";

import {
  AlertCircle,
  Copy,
  FolderOpen,
  MoreHorizontal,
  Notebook,
  Pencil,
  RefreshCw,
  Trash2,
  Users,
  Waypoints,
} from "lucide-react";
import WorkspaceDrawer from "../../Agent/Workspace/components/WorkspaceDrawer";
import ChannelCatalogDrawer from "./ChannelCatalogDrawer";
import { memoryPaths } from "@/routes/memoryPaths";
import { teamsApi } from "@/api/modules/teams";
import { request } from "@/api/request";
import type { OctopAgent } from "@/context/AgentContext";
import { useAgent } from "@/context/AgentContext";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import {
  canManageExpert,
  canReadAgentRuntimeStatus,
} from "@/utils/sharedExpert";
import { ExpertIcon } from "@/components/iconForName";
import { ManagedAvatarMark, managedRunnerId } from "./ManagedAvatarMark";
import {
  formatAgentError,
  formatAgentState,
  isAgentChatReady,
  isAgentModelConfigError,
  shortAgentError,
} from "@/utils/agentError";
import { apiErrorMessage } from "@/utils/apiError";
import { agentStateStyle } from "@/utils/agentStateStyle";
import { TEAM_ICON_NAME, teamPortraitUrl } from "@/utils/teamAgent";
import {
  incomingShareProps,
  SharedAvatarMark,
} from "@/components/SharedResourceBadge";
import RemoteExpertHint from "../../Chat/components/RemoteExpertHint";
import { expertDeleteConfirm, isRemoteShadowAgent } from "@/utils/remoteExpert";
import {
  AGENT_CARD2_CHAT_BTN_CLASS,
  AGENT_CARD2_CHIPS_CLASS,
  AGENT_CARD2_CHIP_CLASS,
  AGENT_CARD2_CLASS,
  AGENT_CARD2_FOOTER_CLASS,
  AGENT_CARD2_FOOTER_RIGHT_CLASS,
  AGENT_CARD2_HEADER_ACTIONS_CLASS,
  AGENT_CARD2_ICON_FILL_CLASS,
  AGENT_CARD2_MORE_CLASS,
  AGENT_CARD2_NAME_CLASS,
  AGENT_CARD2_NAME_ROW_CLASS,
  AGENT_CARD2_SWITCH_CLASS,
  AGENT_CARD2_TITLE_BLOCK_CLASS,
  AGENT_CARD_ERROR_ACTION_CLASS,
  AGENT_CARD_ERROR_CLASS,
  AGENT_CARD_ERROR_ICON_CLASS,
  AGENT_CARD_ERROR_TEXT_CLASS,
  AGENT_CARD_ERROR_WRAP_CLASS,
  AGENT_CARD_ID_CLASS,
  AGENT_CARD_ID_ICON_CLASS,
  AGENT_CARD_ID_LABEL_CLASS,
  AGENT_CARD_ID_ROW_CLASS,
  AGENT_CARD_ID_VALUE_CLASS,
} from "../expertStyles";

const TRANSIENT = new Set(["starting", "stopping"]);

function getStateMeta(state: string) {
  const chrome = agentStateStyle(state);
  return {
    color: String(chrome.color),
    bg: String(chrome.background),
    spin: TRANSIENT.has(state),
  };
}
const MAX_VISIBLE_MEMBERS = 6;

export interface TeamCardProps {
  agent: OctopAgent;
  experts: OctopAgent[];
  onEdit: (agentId: string) => void;
  onDeleted: (agentId: string) => void;
  onStateChange: (agentId: string, newState: string) => void;
}

interface MemberChip {
  id: string;
  name: string;
  color: string;
  iconName?: string | null;
  iconUrl?: string | null;
  runner?: string | null;
  shared?: boolean;
  owned?: boolean;
  ownerName?: string | null;
}

function resolveMembers(
  memberIds: string[] | undefined,
  experts: OctopAgent[],
  summaries: OctopAgent["members"],
  viewerId: number | null | undefined,
): MemberChip[] {
  const byId = new Map(experts.map((item) => [item.agent_id, item]));
  const extra = new Map((summaries ?? []).map((item) => [item.agent_id, item]));
  const chips: MemberChip[] = [];
  for (const id of memberIds ?? []) {
    const expert = byId.get(id);
    if (expert) {
      chips.push({
        id,
        name: expert.name,
        color: expert.color || "#0d9488",
        iconName: expert.icon_name,
        iconUrl: expert.icon_url,
        runner: managedRunnerId(expert),
        ...incomingShareProps(expert),
      });
      continue;
    }
    const member = extra.get(id);
    if (!member) continue;
    const owned =
      viewerId != null &&
      member.user_id != null &&
      Number(member.user_id) === Number(viewerId);
    chips.push({
      id,
      name: member.name,
      color: member.color || "#0d9488",
      iconName: member.icon_name,
      iconUrl: member.icon_url,
      runner: member.managed_runner ?? null,
      shared: Boolean(member.is_shared),
      owned,
      ownerName: null,
    });
  }
  return chips;
}

export const TeamCard = memo(function TeamCard({
  agent,
  experts,
  onEdit,
  onDeleted,
  onStateChange,
}: TeamCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useCurrentUser();
  const { setActiveAgent, refresh: refreshAgents } = useAgent((state) => ({
    setActiveAgent: state.setActiveAgent,
    refresh: state.refresh,
  }));
  const statusReadable = canReadAgentRuntimeStatus(agent, user);

  const [localState, setLocalState] = useState(agent.state);
  const [localError, setLocalError] = useState(agent.last_error);
  const [actionLoading, setActionLoading] = useState(false);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(false);
  const [channelCatalogOpen, setChannelCatalogOpen] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const members = useMemo(
    () =>
      agent.roster_state === "unknown"
        ? []
        : resolveMembers(agent.member_ids, experts, agent.members, user?.id),
    [agent.roster_state, agent.member_ids, agent.members, experts, user?.id],
  );
  const visibleMembers = members.slice(0, MAX_VISIBLE_MEMBERS);
  const hiddenCount = Math.max(0, members.length - visibleMembers.length);

  useEffect(() => {
    setLocalState(agent.state);
    setLocalError(agent.last_error);
  }, [agent.state, agent.last_error]);

  // Poll during transient states. Bridge shadows and shared viewers have no readable status.
  useEffect(() => {
    if (agent.bridge || !statusReadable || !TRANSIENT.has(localState)) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      return;
    }
    pollRef.current = setInterval(() => {
      request<{ state: string; last_error: string | null }>(
        `/agents/${agent.agent_id}/status`,
      )
        .then((s) => {
          setLocalState(s.state);
          setLocalError(s.last_error);
          onStateChange(agent.agent_id, s.state);
          if (!TRANSIENT.has(s.state)) {
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = null;
            void refreshAgents({ silent: true });
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [
    localState,
    agent.agent_id,
    agent.bridge,
    statusReadable,
    onStateChange,
    refreshAgents,
  ]);

  const isTransient = TRANSIENT.has(localState);
  const switchChecked = localState === "running" || localState === "starting";
  const chatReady = isAgentChatReady(localState);
  const isOwner = agent.is_owner !== false;
  const canManage = canManageExpert(agent, user);
  const meta = getStateMeta(localState);
  const friendlyError = formatAgentError(localError, t);
  const cardError = shortAgentError(localError, t);
  const modelConfigError = isAgentModelConfigError(localError);

  const handleToggle = useCallback(
    async (checked: boolean) => {
      setActionLoading(true);
      try {
        if (checked) {
          await request(`/agents/${agent.agent_id}/start`, { method: "POST" });
          setLocalState("starting");
          onStateChange(agent.agent_id, "starting");
          message.success(t("experts.agentStarted", { name: agent.name }));
        } else {
          await request(`/agents/${agent.agent_id}/stop`, { method: "POST" });
          setLocalState("stopping");
          onStateChange(agent.agent_id, "stopping");
          message.success(t("experts.agentStopped", { name: agent.name }));
        }
      } catch (error) {
        message.error(
          apiErrorMessage(
            error,
            checked
              ? t("experts.agentStartFailed")
              : t("experts.agentStopFailed"),
            t,
          ),
        );
      } finally {
        setActionLoading(false);
      }
    },
    [agent.agent_id, agent.name, t, onStateChange],
  );

  const handleDelete = useCallback(() => {
    const confirm = expertDeleteConfirm(agent, t);
    showConfirmModal({
      title: confirm.title,
      content: confirm.description,
      okText: t("common.delete", "Delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          if (isRemoteShadowAgent(agent)) {
            await request(`/agents/${agent.agent_id}`, { method: "DELETE" });
          } else {
            await teamsApi.remove(agent.agent_id);
          }
          message.success(t("experts.agentDeleted", { name: agent.name }));
          onDeleted(agent.agent_id);
        } catch {
          message.error(t("experts.agentDeleteFailed"));
        }
      },
    });
  }, [agent, t, onDeleted]);

  const handleReload = useCallback(async () => {
    setActionLoading(true);
    try {
      await request(`/agents/${agent.agent_id}/reload`, { method: "POST" });
      message.success(t("experts.agentReloadSuccess", { name: agent.name }));
    } catch {
      message.error(t("experts.agentReloadFailed"));
    } finally {
      setActionLoading(false);
    }
  }, [agent.agent_id, agent.name, t]);

  const handleOpenChat = useCallback(() => {
    setActiveAgent(agent.agent_id);
    navigate(`/chat/${agent.agent_id}`);
  }, [agent.agent_id, setActiveAgent, navigate]);

  const copyTeamId = useCallback(async () => {
    const ok = await copyText(agent.agent_id);
    if (ok) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  }, [agent.agent_id, t]);

  return (
    <>
      <div className={AGENT_CARD2_CLASS}>
        <div className="flex min-w-0 items-center gap-3 px-4 pt-5 pb-3 max-md:gap-2.5">
          <SharedAvatarMark
            shared={agent.is_shared}
            owned={isOwner}
            ownerName={agent.owner_username}
          >
            <div className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-muted/70 leading-none text-primary after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.10] dark:after:border-white/[0.16] has-[[data-avatar-frame]]:bg-transparent! has-[[data-avatar-frame]]:after:hidden [&_img]:block [&_img]:size-full [&_img]:object-cover [&_svg]:block [&_svg]:size-5.5 [&_svg]:shrink-0">
              <ExpertIcon
                iconUrl={teamPortraitUrl(agent.icon_url)}
                iconName={TEAM_ICON_NAME}
                size={agent.icon_url ? 44 : 26}
                className={
                  agent.icon_url ? AGENT_CARD2_ICON_FILL_CLASS : undefined
                }
              />
            </div>
          </SharedAvatarMark>

          <div className={AGENT_CARD2_TITLE_BLOCK_CLASS}>
            <div className={AGENT_CARD2_NAME_ROW_CLASS}>
              <div className={AGENT_CARD2_NAME_CLASS}>{agent.name}</div>
              <span className="inline-flex h-4.5 shrink-0 items-center gap-0.75 rounded-none bg-transparent p-0 text-[11.5px] leading-none font-semibold tracking-[0.02em] whitespace-nowrap text-primary">
                <Users size={10} strokeWidth={2.4} aria-hidden />
                {t("chat.teamBadge")}
              </span>
              <RemoteExpertHint agent={agent} compact />
              <Tooltip title={formatAgentState(localState, t)}>
                <span
                  className={
                    meta.spin
                      ? "inline-block size-1.75 shrink-0 animate-[spin_1.2s_linear_infinite] rounded-none bg-[conic-gradient(var(--primary)_270deg,transparent_270deg)]"
                      : "inline-block size-2 shrink-0 rounded-full"
                  }
                  style={!meta.spin ? { background: meta.color } : undefined}
                  aria-label={formatAgentState(localState, t)}
                />
              </Tooltip>
            </div>
            <div className={AGENT_CARD_ID_ROW_CLASS}>
              <Tooltip title={t("experts.copyTeamId")}>
                <button
                  type="button"
                  className={AGENT_CARD_ID_CLASS}
                  onClick={() => void copyTeamId()}
                >
                  <span className={AGENT_CARD_ID_LABEL_CLASS}>
                    {t("experts.teamId")}
                  </span>
                  <span className={AGENT_CARD_ID_VALUE_CLASS}>
                    {agent.agent_id}
                  </span>
                  <Copy size={11} className={AGENT_CARD_ID_ICON_CLASS} />
                </button>
              </Tooltip>
            </div>
          </div>

          {canManage && (
            <div className={AGENT_CARD2_HEADER_ACTIONS_CLASS}>
              <Switch
                size="small"
                checked={switchChecked}
                loading={isTransient || actionLoading}
                onChange={(checked) => void handleToggle(checked)}
                className={AGENT_CARD2_SWITCH_CLASS}
              />
              <Dropdown
                menu={{
                  items: [
                    {
                      key: "reload",
                      icon: <RefreshCw size={14} />,
                      label: t("experts.reloadAgent"),
                      disabled: isTransient || actionLoading,
                      onClick: () => void handleReload(),
                    },
                    {
                      key: "edit",
                      icon: <Pencil size={14} />,
                      label: t("common.edit", "Edit"),
                      onClick: () => onEdit(agent.agent_id),
                    },
                    {
                      key: "delete",
                      icon: <Trash2 size={14} />,
                      label: t("common.delete", "Delete"),
                      danger: true,
                      onClick: () => handleDelete(),
                    },
                  ] satisfies MenuProps["items"],
                }}
                trigger={["click"]}
                placement="bottomRight"
              >
                <Tooltip title={t("common.more")} mouseEnterDelay={0.5}>
                  <button
                    type="button"
                    className={AGENT_CARD2_MORE_CLASS}
                    aria-label={t("common.more")}
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </Tooltip>
              </Dropdown>
            </div>
          )}
        </div>

        {agent.description?.trim() ? (
          <p
            className="mx-4 mt-0 mb-2 truncate text-xs leading-normal text-muted-foreground"
            title={agent.description}
          >
            {agent.description}
          </p>
        ) : null}

        <div className="mx-4 mt-1 mb-4 flex flex-wrap items-center gap-1.5">
          <span className="shrink-0 text-xs text-muted-foreground">
            {t(
              agent.roster_state === "unknown"
                ? "experts.teams.membersUnavailable"
                : "experts.teams.memberAvatars",
            )}
          </span>
          {visibleMembers.map((member) => (
            <Tooltip key={member.id} title={member.name}>
              <SharedAvatarMark
                shared={member.shared}
                owned={member.owned ?? true}
                ownerName={member.ownerName}
              >
                <ManagedAvatarMark runner={member.runner}>
                  <div
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-semibold",
                      !member.iconUrl &&
                        "border border-[color-mix(in_srgb,currentColor_22%,transparent)]",
                    )}
                    style={{
                      color: member.color,
                      background: member.iconUrl
                        ? undefined
                        : `${member.color}1a`,
                    }}
                  >
                    {member.iconUrl || member.iconName ? (
                      <ExpertIcon
                        iconUrl={member.iconUrl}
                        iconName={member.iconName}
                        size={member.iconUrl ? 28 : 13}
                      />
                    ) : (
                      member.name.slice(0, 1)
                    )}
                  </div>
                </ManagedAvatarMark>
              </SharedAvatarMark>
            </Tooltip>
          ))}
          {hiddenCount > 0 && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {t("experts.teams.memberMore", { count: hiddenCount })}
            </span>
          )}
        </div>

        {localState === "failed" && friendlyError && (
          <div className={AGENT_CARD_ERROR_WRAP_CLASS}>
            <Tooltip
              title={friendlyError}
              mouseEnterDelay={0.3}
              overlayStyle={{ maxWidth: 360 }}
            >
              <div className={AGENT_CARD_ERROR_CLASS}>
                <AlertCircle
                  size={13}
                  className={AGENT_CARD_ERROR_ICON_CLASS}
                />
                <span className={AGENT_CARD_ERROR_TEXT_CLASS}>{cardError}</span>
              </div>
            </Tooltip>
            {modelConfigError && (
              <button
                type="button"
                className={AGENT_CARD_ERROR_ACTION_CLASS}
                onClick={() => navigate("/admin/models")}
              >
                {t("modelConfig.configureButton")}
              </button>
            )}
          </div>
        )}

        <div className={AGENT_CARD2_FOOTER_CLASS}>
          <div className={AGENT_CARD2_CHIPS_CLASS}>
            <Tooltip
              title={
                chatReady
                  ? t("pageShell.workspace.title")
                  : t("workspace.requiresRunning")
              }
              mouseEnterDelay={0.5}
            >
              <button
                type="button"
                className={AGENT_CARD2_CHIP_CLASS}
                disabled={!chatReady}
                onClick={() => setWorkspaceDrawerOpen(true)}
              >
                <FolderOpen size={12} />
                {t("experts.chips.workspace", "工作区")}
              </button>
            </Tooltip>
            {canManage ? (
              <button
                type="button"
                className={AGENT_CARD2_CHIP_CLASS}
                onClick={() => {
                  setActiveAgent(agent.agent_id);
                  navigate(memoryPaths.library);
                }}
              >
                <Notebook size={12} />
                {t("experts.teams.memoryBtn")}
              </button>
            ) : null}
            {canManage ? (
              <button
                type="button"
                className={AGENT_CARD2_CHIP_CLASS}
                onClick={() => setChannelCatalogOpen(true)}
              >
                <Waypoints size={12} />
                {t("experts.channelsBtn")}
              </button>
            ) : null}
          </div>
          <div className={AGENT_CARD2_FOOTER_RIGHT_CLASS}>
            {chatReady ? (
              <button
                type="button"
                className={AGENT_CARD2_CHAT_BTN_CLASS}
                onClick={handleOpenChat}
              >
                {t("experts.chips.startChat", "开始对话")}
              </button>
            ) : canManage &&
              (localState === "failed" ||
                localState === "stopped" ||
                localState === "created") ? (
              <button
                type="button"
                className={AGENT_CARD2_CHAT_BTN_CLASS}
                disabled={isTransient || actionLoading}
                onClick={() => void handleToggle(true)}
              >
                {localState === "failed"
                  ? t("experts.retryStart", "重试启动")
                  : t("experts.startAgent", "启动")}
              </button>
            ) : null}
          </div>
        </div>
      </div>
      <WorkspaceDrawer
        agentId={agent.agent_id}
        open={workspaceDrawerOpen}
        onClose={() => setWorkspaceDrawerOpen(false)}
      />
      <ChannelCatalogDrawer
        agentId={agent.agent_id}
        open={channelCatalogOpen}
        onClose={() => setChannelCatalogOpen(false)}
      />
    </>
  );
});
