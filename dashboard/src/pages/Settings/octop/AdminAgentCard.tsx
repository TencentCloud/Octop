import { memo, useCallback, useState, type CSSProperties } from "react";
import { Popconfirm, Tag, Tooltip } from "antd";
import { message } from "@/utils/antdMessage";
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
} from "../../../components/OctopCard";
import { request } from "../../../api/request";
import type { OctopAgent } from "../../../context/AgentContext";
import MbtiPersonaTag from "../../../components/MbtiPersonaTag";
import { formatAgentError } from "../../../utils/agentError";
import { iconForName } from "../../Experts/components/iconForName";
import styles from "./agents.module.less";

const STATE_META: Record<string, { color: string; bg: string }> = {
  running: { color: "#088f50", bg: "#e7f8f0" },
  stopped: { color: "rgba(0,0,0,0.6)", bg: "rgba(0,0,0,0.04)" },
  created: { color: "rgba(0,0,0,0.6)", bg: "rgba(0,0,0,0.04)" },
  failed: { color: "#d93026", bg: "#fdecec" },
  error: { color: "#d93026", bg: "#fdecec" },
  starting: { color: "#1a73e8", bg: "#e8f0fe" },
  stopping: { color: "#1a73e8", bg: "#e8f0fe" },
};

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
  const meta = STATE_META[agent.state] ?? STATE_META.stopped;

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
        <OctopCardIcon style={{ color: accent, background: `${accent}1a` }}>
          {iconForName(agent.icon_name, 22)}
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            {onOpenDetail ? (
              <button
                type="button"
                className={styles.agentCardNameBtn}
                onClick={() => onOpenDetail(agent)}
                title={agent.name}
              >
                {agent.name}
              </button>
            ) : (
              <OctopCardName title={agent.name}>{agent.name}</OctopCardName>
            )}
            <OctopCardState style={{ color: meta.color, background: meta.bg }}>
              {t(`adminAgents.state.${agent.state}`, agent.state)}
            </OctopCardState>
          </OctopCardNameRow>
          <OctopCardId
            value={agent.agent_id}
            label={t("adminAgents.agentId")}
            copyTitle={t("adminAgents.copyAgentId")}
          />
          <div className={styles.agentCardMeta}>
            {agent.owner_username ? (
              <Tag icon={<User size={11} />} className={styles.ownerTag}>
                {agent.owner_username}
              </Tag>
            ) : agent.user_id != null ? (
              <Tag icon={<User size={11} />} className={styles.ownerTag}>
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
        <div className={styles.agentCardModel}>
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
                className={loading ? styles.spinIcon : undefined}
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
