// dashboard/src/pages/Experts/components/AgentCard.tsx
import { collaborationItems } from "../A2A/menu";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Switch, Tag, Tooltip } from "@octop/ui";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";
import { copyText } from "@/utils/copyText";

import {
  Copy,
  Pencil,
  Trash2,
  AlertCircle,
  FolderOpen,
  RefreshCw,
  Bot,
  Sparkles,
} from "lucide-react";
import WorkspaceDrawer from "../../Agent/Workspace/components/WorkspaceDrawer";
import SubagentCatalogDrawer from "./SubagentCatalogDrawer";
import SkillCatalogDrawer from "./SkillCatalogDrawer";
import ChannelCatalogDrawer from "./ChannelCatalogDrawer";
import { memoryPaths } from "@/routes/memoryPaths";
import MbtiCatalogDrawer from "./MbtiCatalogDrawer";
import ToolCatalogDrawer from "./ToolCatalogDrawer";
import PluginCatalogDrawer from "./PluginCatalogDrawer";
import { request } from "@/api/request";
import type { OctopAgent } from "@/context/AgentContext";
import { useAgent } from "@/context/AgentContext";
import { ExpertIcon } from "@/components/iconForName";
import { ManagedAvatarMark } from "./ManagedAvatarMark";
import {
  formatAgentError,
  formatAgentState,
  isAgentChatReady,
  isAgentModelConfigError,
  shortAgentError,
} from "@/utils/agentError";
import { agentStateStyle } from "@/utils/agentStateStyle";
import { apiErrorMessage } from "@/utils/apiError";
import {
  AGENT_CARD2_CHAT_BTN_CLASS,
  AGENT_CARD2_CHIPS_CLASS,
  AGENT_CARD2_CHIP_CLASS,
  AGENT_CARD2_CLASS,
  AGENT_CARD2_DESC_CLASS,
  AGENT_CARD2_FOOTER_CLASS,
  AGENT_CARD2_FOOTER_RIGHT_CLASS,
  AGENT_CARD2_HEADER_ACTIONS_CLASS,
  AGENT_CARD2_HEADER_CLASS,
  AGENT_CARD2_ICON_CLASS,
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
import RemoteExpertHint from "../../Chat/components/RemoteExpertHint";
import { expertDeleteConfirm } from "@/utils/remoteExpert";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "@/components/SharedResourceBadge";
import {
  canManageExpert,
  canReadAgentRuntimeStatus,
  isSharedExpertViewer,
} from "@/utils/sharedExpert";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import type { PublishedExpert } from "@/api/modules/publishedExperts";
import PublishTemplateButton from "./PublishTemplateButton";
import AgentMoreActions from "./AgentMoreActions";

const TRANSIENT = new Set(["starting", "stopping"]);

export interface AgentCardProps {
  agent: OctopAgent;
  iconName?: string | null;
  iconUrl?: string | null;
  accentColor?: string | null;
  publishedExpert?: PublishedExpert | null;
  onPublishedChange?: () => void;
  onEdit: (agentId: string) => void;
  onDeleted: (agentId: string) => void;
  onStateChange: (agentId: string, newState: string) => void;
  /** Called when a start/stop poll settles (e.g. admin views another user's agents). */
  onPollSettled?: () => void;
}

export const AgentCard = memo(function AgentCard({
  agent,
  iconName,
  iconUrl,
  accentColor,
  publishedExpert = null,
  onPublishedChange,
  onEdit,
  onDeleted,
  onStateChange,
  onPollSettled,
}: AgentCardProps) {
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
  const [subagentCatalogOpen, setSubagentCatalogOpen] = useState(false);
  const [skillCatalogOpen, setSkillCatalogOpen] = useState(false);
  const [toolSettingsOpen, setToolSettingsOpen] = useState(false);
  const [pluginCatalogOpen, setPluginCatalogOpen] = useState(false);
  const [channelCatalogOpen, setChannelCatalogOpen] = useState(false);
  const [mbtiCatalogOpen, setMbtiCatalogOpen] = useState(false);
  const [installedSubagentSlugs, setInstalledSubagentSlugs] = useState<
    Set<string>
  >(() => new Set());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [memorySlimming, setMemorySlimming] = useState(false);
  const maintPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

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
            onPollSettled?.();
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
    onPollSettled,
    refreshAgents,
  ]);

  useEffect(() => {
    if (agent.bridge || !statusReadable || localState !== "running") {
      setMemorySlimming(false);
      if (maintPollRef.current) {
        clearInterval(maintPollRef.current);
        maintPollRef.current = null;
      }
      return;
    }
    let cancelled = false;
    const startedAt = Date.now();
    const pull = () =>
      request<{
        memory_maintenance?: { phase?: string } | null;
      }>(`/agents/${agent.agent_id}/status`)
        .then((s) => {
          if (cancelled) return;
          const phase = s.memory_maintenance?.phase;
          const active =
            phase === "queued" || phase === "pruning" || phase === "compacting";
          setMemorySlimming(!!active);
          // First tick is ~1s after start; don't drop the poll on the
          // idle snapshot before compact begins. Keep going while active.
          if (
            !active &&
            Date.now() - startedAt > 15_000 &&
            maintPollRef.current
          ) {
            clearInterval(maintPollRef.current);
            maintPollRef.current = null;
          }
        })
        .catch(() => {});
    const start = setTimeout(pull, 800);
    maintPollRef.current = setInterval(pull, 2000);
    return () => {
      cancelled = true;
      clearTimeout(start);
      if (maintPollRef.current) {
        clearInterval(maintPollRef.current);
        maintPollRef.current = null;
      }
    };
  }, [localState, agent.agent_id, agent.bridge, statusReadable]);

  const isTransient = TRANSIENT.has(localState);
  const switchChecked = localState === "running" || localState === "starting";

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
          await request(`/agents/${agent.agent_id}`, { method: "DELETE" });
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

  const copyAgentId = useCallback(async () => {
    const ok = await copyText(agent.agent_id);
    if (ok) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  }, [agent.agent_id, t]);

  const reloadInstalledSubagents = useCallback(async () => {
    if (!isAgentChatReady(localState)) {
      setInstalledSubagentSlugs(new Set());
      return;
    }
    try {
      const rows = await request<{ slug: string }[]>(
        `/agents/${agent.agent_id}/subagents`,
      );
      setInstalledSubagentSlugs(new Set(rows.map((r) => r.slug)));
    } catch {
      setInstalledSubagentSlugs(new Set());
    }
  }, [agent.agent_id, localState]);

  const openSubagentCatalog = useCallback(() => {
    setSubagentCatalogOpen(true);
    void reloadInstalledSubagents();
  }, [reloadInstalledSubagents]);

  const accent = accentColor || "#6366f1";
  const stateChrome = agentStateStyle(localState);
  const friendlyError = formatAgentError(localError, t);
  const cardError = shortAgentError(localError, t);
  const modelConfigError = isAgentModelConfigError(localError);
  const chatReady = isAgentChatReady(localState);
  const sharedViewer = isSharedExpertViewer(agent);
  const canManage = canManageExpert(agent, user);

  return (
    <>
      <div
        className={AGENT_CARD2_CLASS}
        style={{ "--agent-accent": accent } as React.CSSProperties}
      >
        {/* Header */}
        <div className={AGENT_CARD2_HEADER_CLASS}>
          <SharedAvatarMark
            shared={agent.is_shared}
            owned={!sharedViewer}
            ownerName={agent.owner_username}
          >
            <ManagedAvatarMark
              runner={
                agent.kind === "managed" &&
                typeof agent.config?.managed_runner === "string"
                  ? agent.config.managed_runner
                  : null
              }
            >
              <div className={AGENT_CARD2_ICON_CLASS} style={{ color: accent }}>
                <ExpertIcon
                  iconUrl={iconUrl ?? agent.icon_url}
                  iconName={iconName ?? agent.icon_name}
                  size={(iconUrl ?? agent.icon_url) ? 44 : 26}
                  className={
                    (iconUrl ?? agent.icon_url)
                      ? AGENT_CARD2_ICON_FILL_CLASS
                      : undefined
                  }
                />
              </div>
            </ManagedAvatarMark>
          </SharedAvatarMark>

          <div className={AGENT_CARD2_TITLE_BLOCK_CLASS}>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className={AGENT_CARD2_NAME_ROW_CLASS}>
                <div className={AGENT_CARD2_NAME_CLASS} title={agent.name}>
                  {agent.name}
                </div>
                {memorySlimming && (
                  <Tag color="processing">{t("experts.memorySlimming")}</Tag>
                )}
                <SharedResourceBadge
                  shared={Boolean(agent.is_shared) && !sharedViewer}
                  owned
                  ownerName={agent.owner_username}
                />
                <RemoteExpertHint agent={agent} compact />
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
                  <PublishTemplateButton
                    agent={agent}
                    published={publishedExpert}
                    onChanged={onPublishedChange ?? (() => {})}
                    buttonClassName={AGENT_CARD2_MORE_CLASS}
                  />
                  <AgentMoreActions
                    buttonClassName={AGENT_CARD2_MORE_CLASS}
                    extraItems={[
                      ...collaborationItems(agent, navigate, t),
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
                        onClick: () => void handleDelete(),
                      },
                    ]}
                    onSkills={() => setSkillCatalogOpen(true)}
                    onSubagents={openSubagentCatalog}
                    onTools={() => setToolSettingsOpen(true)}
                    onPlugins={() => setPluginCatalogOpen(true)}
                    onMbti={() => setMbtiCatalogOpen(true)}
                    onMemory={() => {
                      setActiveAgent(agent.agent_id);
                      navigate(memoryPaths.library);
                    }}
                    onChannels={() => setChannelCatalogOpen(true)}
                  />
                </div>
              )}
            </div>
            <div className={AGENT_CARD_ID_ROW_CLASS}>
              <div
                className="inline-flex h-5 shrink-0 items-center rounded-[4px] px-2 py-1 text-xs leading-5 font-normal tracking-[-0.45px] whitespace-nowrap"
                style={stateChrome}
              >
                {formatAgentState(localState, t)}
              </div>
              <Tooltip title={t("experts.copyAgentId")}>
                <button
                  type="button"
                  className={AGENT_CARD_ID_CLASS}
                  onClick={() => void copyAgentId()}
                >
                  <span className={AGENT_CARD_ID_LABEL_CLASS}>
                    {t("experts.agentId")}
                  </span>
                  <span className={AGENT_CARD_ID_VALUE_CLASS}>
                    {agent.agent_id}
                  </span>
                  <Copy size={11} className={AGENT_CARD_ID_ICON_CLASS} />
                </button>
              </Tooltip>
            </div>
          </div>
        </div>

        {/* Description */}
        <p className={AGENT_CARD2_DESC_CLASS}>
          {agent.description || "\u00a0"}
        </p>

        {/* Error */}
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

        {/* Footer actions */}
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
            <button
              type="button"
              className={AGENT_CARD2_CHIP_CLASS}
              onClick={() => setSubagentCatalogOpen(true)}
            >
              <Bot size={12} />
              {t("experts.chips.subagents", "子智能体")}
            </button>
            <button
              type="button"
              className={AGENT_CARD2_CHIP_CLASS}
              onClick={() => setSkillCatalogOpen(true)}
            >
              <Sparkles size={12} />
              {t("experts.chips.skills", "技能")}
            </button>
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
        agent={{ ...agent, state: localState, last_error: localError }}
        open={workspaceDrawerOpen}
        onClose={() => setWorkspaceDrawerOpen(false)}
      />
      <SubagentCatalogDrawer
        agentId={agent.agent_id}
        agentState={localState}
        open={subagentCatalogOpen}
        installedSlugs={installedSubagentSlugs}
        onClose={() => setSubagentCatalogOpen(false)}
        onInstalled={() => {
          void reloadInstalledSubagents();
        }}
      />
      <SkillCatalogDrawer
        agentId={agent.agent_id}
        open={skillCatalogOpen}
        onClose={() => setSkillCatalogOpen(false)}
      />
      <ToolCatalogDrawer
        agentId={agent.agent_id}
        managed={agent.kind === "managed"}
        open={toolSettingsOpen}
        onClose={() => setToolSettingsOpen(false)}
      />
      <PluginCatalogDrawer
        agentId={agent.agent_id}
        open={pluginCatalogOpen}
        onClose={() => setPluginCatalogOpen(false)}
      />
      <ChannelCatalogDrawer
        agentId={agent.agent_id}
        open={channelCatalogOpen}
        onClose={() => setChannelCatalogOpen(false)}
      />
      <MbtiCatalogDrawer
        open={mbtiCatalogOpen}
        agentId={agent.agent_id}
        onClose={() => setMbtiCatalogOpen(false)}
        onApplied={() => {
          setMbtiCatalogOpen(false);
          void refreshAgents({ silent: true, force: true });
        }}
      />
    </>
  );
});
