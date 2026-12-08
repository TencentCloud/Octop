import { memo, useCallback, useState, type CSSProperties } from "react";
import { Popconfirm, Tag, Tooltip } from "@/ui";
import { message } from "@/utils/message";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Cpu,
  Play,
  RefreshCw,
  Square,
  Trash2,
  User,
} from "lucide-react";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
  catalogIconChrome,
  CATALOG_ICON_GLYPH,
  CATALOG_ICON_PHOTO,
  octopCardStyles,
} from "../../../components/OctopCard";
import { request } from "../../../api/request";
import type { OctopAgent } from "../../../context/AgentContext";
import MbtiPersonaTag from "../../../components/MbtiPersonaTag";
import { formatAgentError } from "../../../utils/agentError";
import { agentStateStyle } from "../../../utils/agentStateStyle";
import { ExpertIcon } from "../../Experts/components/iconForName";

const STARTABLE = new Set(["stopped", "created", "error", "failed"]);

interface AdminAgentCardProps {
  agent: OctopAgent;
  onRefresh: () => void;
  onOpenDetail?: (agent: OctopAgent) => void;
}

export const AdminAgentCard = memo(function AdminAgentCard({
  agent,
  onRefresh,
  onOpenDetail,
}: AdminAgentCardProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const accent = agent.color || "#6366f1";
  const stateChrome = agentStateStyle(agent.state);

  const onAct = useCallback(
    async (action: "start" | "stop" | "reload") => {
      setLoading(true);
      try {
        await request(`/agents/${agent.agent_id}/${action}`, {
          method: "POST",
        });
        message.success(t(`adminAgents.action.${action}Success`));
        onRefresh();
      } catch (err) {
        message.error(
          err instanceof Error
            ? err.message
            : t(`adminAgents.action.${action}Failed`),
        );
      } finally {
        setLoading(false);
      }
    },
    [agent.agent_id, onRefresh, t],
  );

  const onDelete = useCallback(async () => {
    setLoading(true);
    try {
      await request(`/agents/${agent.agent_id}`, { method: "DELETE" });
      message.success(t("adminAgents.action.deleteSuccess"));
      onRefresh();
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("common.deleteFailed"),
      );
    } finally {
      setLoading(false);
    }
  }, [agent.agent_id, onRefresh, t]);

  return (
    <OctopCard style={{ "--agent-accent": accent } as CSSProperties}>
      <OctopCardHeader>
        <OctopCardIcon style={catalogIconChrome(accent)}>
          <ExpertIcon
            iconUrl={agent.icon_url}
            iconName={agent.icon_name}
            size={agent.icon_url ? CATALOG_ICON_PHOTO : CATALOG_ICON_GLYPH}
            className={agent.icon_url ? octopCardStyles.iconFill : undefined}
          />
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            {onOpenDetail ? (
              <button
                type="button"
                className="block min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-sm leading-6 font-medium text-foreground hover:enabled:text-primary disabled:cursor-default"
                onClick={() => onOpenDetail(agent)}
                title={agent.name}
              >
                {agent.name}
              </button>
            ) : (
              <OctopCardName title={agent.name}>{agent.name}</OctopCardName>
            )}
            <OctopCardState style={stateChrome}>
              {t(`adminAgents.state.${agent.state}`, agent.state)}
            </OctopCardState>
          </OctopCardNameRow>
          <OctopCardId
            value={agent.agent_id}
            label={t("adminAgents.agentId")}
            copyTitle={t("adminAgents.copyAgentId")}
          />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {agent.owner_username ? (
              <Tag icon={<User size={11} />} className="text-[11px]">
                {agent.owner_username}
              </Tag>
            ) : agent.user_id != null ? (
              <Tag icon={<User size={11} />} className="text-[11px]">
                #{agent.user_id}
              </Tag>
            ) : null}
            {agent.template_name ? (
              <Tag color="blue">{agent.template_name}</Tag>
            ) : null}
            <MbtiPersonaTag value={agent.persona_mbti} />
          </div>
        </OctopCardTitleBlock>
      </OctopCardHeader>

      <OctopCardDesc>{agent.description || "\u00a0"}</OctopCardDesc>

      {agent.default_model ? (
        <div className="mx-5 mt-2 truncate font-mono text-xs text-muted-foreground">
          <Cpu size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
          {agent.default_model}
        </div>
      ) : null}

      <OctopCardFooter>
        <OctopCardFooterStart>
          {agent.last_error ? (
            <Tooltip title={formatAgentError(agent.last_error, t)}>
              <Tag color="error" icon={<AlertCircle size={12} />}>
                {t("adminAgents.hasError")}
              </Tag>
            </Tooltip>
          ) : null}
        </OctopCardFooterStart>
        <OctopCardFooterRight>
          {STARTABLE.has(agent.state) ? (
            <Tooltip title={t("adminAgents.action.start")}>
              <OctopCardIconBtn
                disabled={loading}
                onClick={() => void onAct("start")}
                aria-label={t("adminAgents.action.start")}
              >
                <Play size={14} />
              </OctopCardIconBtn>
            </Tooltip>
          ) : null}
          {agent.state === "running" ? (
            <Tooltip title={t("adminAgents.action.stop")}>
              <OctopCardIconBtn
                disabled={loading}
                onClick={() => void onAct("stop")}
                aria-label={t("adminAgents.action.stop")}
              >
                <Square size={14} />
              </OctopCardIconBtn>
            </Tooltip>
          ) : null}
          <Tooltip title={t("adminAgents.action.reload")}>
            <OctopCardIconBtn
              disabled={loading}
              onClick={() => void onAct("reload")}
              aria-label={t("adminAgents.action.reload")}
            >
              <RefreshCw
                size={14}
                className={
                  loading ? "animate-[spin_0.8s_linear_infinite]" : undefined
                }
              />
            </OctopCardIconBtn>
          </Tooltip>
          <Popconfirm
            title={t("adminAgents.confirmDelete", { name: agent.name })}
            okText={t("common.delete")}
            cancelText={t("common.cancel")}
            okButtonProps={{ danger: true }}
            onConfirm={() => void onDelete()}
          >
            <Tooltip title={t("common.delete")}>
              <OctopCardIconBtn
                disabled={loading}
                aria-label={t("common.delete")}
              >
                <Trash2 size={14} />
              </OctopCardIconBtn>
            </Tooltip>
          </Popconfirm>
        </OctopCardFooterRight>
      </OctopCardFooter>
    </OctopCard>
  );
});
