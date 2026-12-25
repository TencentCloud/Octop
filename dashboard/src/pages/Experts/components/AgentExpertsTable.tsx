// dashboard/src/pages/Experts/components/AgentExpertsTable.tsx
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Popconfirm, Switch, Tag, Tooltip } from "antd";
import { message } from "@/utils/antdMessage";
import { copyText } from "@/utils/copyText";
import { ResizableTable } from "@/components/ResizableTable";

import type { ColumnsType } from "antd/es/table";
import {
  Copy,
  Pencil,
  Trash2,
  ChevronRight,
  AlertCircle,
  FolderOpen,
  RefreshCw,
  MessageSquare,
  User,
} from "lucide-react";
import WorkspaceDrawer from "../../Agent/Workspace/components/WorkspaceDrawer";
import SubagentCatalogDrawer from "./SubagentCatalogDrawer";
import SkillCatalogDrawer from "./SkillCatalogDrawer";
import ChannelCatalogDrawer from "./ChannelCatalogDrawer";
import { memoryPaths } from "../../../routes/memoryPaths";
import ToolCatalogDrawer from "./ToolCatalogDrawer";
import PluginCatalogDrawer from "./PluginCatalogDrawer";
import { request } from "../../../api/request";
import type { OctopAgent } from "../../../context/AgentContext";
import { useAgent } from "../../../context/AgentContext";
import { useIsMobile } from "../../../hooks/useIsMobile";
import MbtiPersonaTag from "../../../components/MbtiPersonaTag";
import BackendFlag from "./BackendFlag";
import MbtiCatalogDrawer from "./MbtiCatalogDrawer";
import { ExpertIcon } from "./iconForName";
import { ManagedAvatarMark } from "./ManagedAvatarMark";
import {
  isAgentChatReady,
  formatAgentState,
  formatAgentError,
  isAgentModelConfigError,
} from "../../../utils/agentError";
import { apiErrorMessage } from "../../../utils/apiError";
import styles from "../index.module.less";
import RemoteExpertHint from "../../Chat/components/RemoteExpertHint";
import { expertDeleteConfirm } from "../../../utils/remoteExpert";
import {
  incomingShareProps,
  SharedAvatarMark,
  SharedResourceBadge,
} from "../../../components/SharedResourceBadge";
import {
  canManageExpert,
  canReadAgentRuntimeStatus,
  isSharedExpertViewer,
} from "../../../utils/sharedExpert";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { expertOwnerLabel } from "../../../utils/ownerLabel";
import type { PublishedExpert } from "../../../api/modules/publishedExperts";
import PublishTemplateButton from "./PublishTemplateButton";
import AgentMoreActions from "./AgentMoreActions";

const STATE_COLORS: Record<string, string> = {
  running: "success",
  stopped: "default",
  failed: "error",
  starting: "processing",
  stopping: "processing",
  created: "default",
};

const TRANSIENT = new Set(["starting", "stopping"]);

interface AgentExpertsTableProps {
  agents: OctopAgent[];
  /** Show the creator column (admin all-users view). */
  showOwner?: boolean;
  publishedByAgentId?: Record<string, PublishedExpert>;
  onPublishedChange?: () => void;
  onEdit: (agentId: string) => void;
  onDeleted: (agentId: string) => void;
  onStateChange: (agentId: string, newState: string) => void;
}

export default function AgentExpertsTable({
  agents,
  showOwner = false,
  publishedByAgentId = {},
  onPublishedChange,
  onEdit,
  onDeleted,
  onStateChange,
}: AgentExpertsTableProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const user = useCurrentUser();
  const { setActiveAgent, refresh: refreshAgents } = useAgent();
  const [localStates, setLocalStates] = useState<Record<string, string>>({});
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [workspaceAgentId, setWorkspaceAgentId] = useState<string | null>(null);
  const [skillCatalogAgentId, setSkillCatalogAgentId] = useState<string | null>(
    null,
  );
  const [toolSettingsAgentId, setToolSettingsAgentId] = useState<string | null>(
    null,
  );
  const [pluginCatalogAgentId, setPluginCatalogAgentId] = useState<
    string | null
  >(null);
  const [channelCatalogAgentId, setChannelCatalogAgentId] = useState<
    string | null
  >(null);
  const [subagentCatalogAgentId, setSubagentCatalogAgentId] = useState<
    string | null
  >(null);
  const [installedSubagentSlugs, setInstalledSubagentSlugs] = useState<
    Set<string>
  >(() => new Set());
  const [mbtiCatalogOpen, setMbtiCatalogOpen] = useState(false);
  const [mbtiAgentId, setMbtiAgentId] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  /** Keep pagination in view: body scrolls inside remaining viewport height. */
  const [scrollY, setScrollY] = useState(360);

  useLayoutEffect(() => {
    if (isMobile) return;
    const wrap = tableWrapRef.current;
    if (!wrap) return;

    const update = () => {
      const top = wrap.getBoundingClientRect().top;
      // Fixed chrome that must stay visible below the scrollable body:
      //   - table header row
      //   - gap + pagination row (measured live so i18n / pageSize changes
      //     and the body's horizontal scrollbar never overlap it)
      const headerEl =
        wrap.querySelector<HTMLElement>(".ant-table-thead") ??
        wrap.querySelector<HTMLElement>(".ant-table-header");
      const paginationEl = wrap.querySelector<HTMLElement>(
        ".ant-table-pagination",
      );
      const headerH = headerEl ? headerEl.getBoundingClientRect().height : 55;
      let paginationH = 0;
      if (paginationEl) {
        const pStyle = getComputedStyle(paginationEl);
        const marginTop = parseFloat(pStyle.marginTop) || 0;
        const marginBottom = parseFloat(pStyle.marginBottom) || 0;
        const pRect = paginationEl.getBoundingClientRect();
        paginationH = pRect.height + marginTop + marginBottom;
      }
      // Page content bottom padding below the pagination.
      const bottomPad = 24;
      const reserved = headerH + paginationH + bottomPad;
      const next = Math.floor(window.innerHeight - top - reserved);
      setScrollY(Math.max(200, next));
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(document.documentElement);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [agents.length, isMobile]);

  const openMbtiCatalog = useCallback((agentId: string) => {
    setMbtiAgentId(agentId);
    setMbtiCatalogOpen(true);
  }, []);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const a of agents) next[a.agent_id] = a.state;
    setLocalStates(next);
  }, [agents]);

  useEffect(() => {
    const transientIds = agents
      .filter((a) => !a.bridge && canReadAgentRuntimeStatus(a, user))
      .map((a) => a.agent_id)
      .filter((id) => TRANSIENT.has(localStates[id] ?? ""));
    if (transientIds.length === 0) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      return;
    }
    pollRef.current = setInterval(() => {
      for (const id of transientIds) {
        request<{ state: string; last_error: string | null }>(
          `/agents/${id}/status`,
        )
          .then((s) => {
            setLocalStates((prev) => ({ ...prev, [id]: s.state }));
            onStateChange(id, s.state);
            if (!TRANSIENT.has(s.state)) {
              void refreshAgents({ silent: true });
            }
          })
          .catch(() => {});
      }
    }, 2000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [agents, localStates, onStateChange, refreshAgents, user]);

  const handleToggle = useCallback(
    async (agent: OctopAgent, checked: boolean) => {
      setActionLoadingId(agent.agent_id);
      try {
        if (checked) {
          await request(`/agents/${agent.agent_id}/start`, { method: "POST" });
          setLocalStates((prev) => ({ ...prev, [agent.agent_id]: "starting" }));
          onStateChange(agent.agent_id, "starting");
          message.success(t("experts.agentStarted", { name: agent.name }));
        } else {
          await request(`/agents/${agent.agent_id}/stop`, { method: "POST" });
          setLocalStates((prev) => ({ ...prev, [agent.agent_id]: "stopping" }));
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
        setActionLoadingId(null);
      }
    },
    [t, onStateChange],
  );

  const handleDelete = useCallback(
    async (agent: OctopAgent) => {
      setActionLoadingId(agent.agent_id);
      try {
        await request(`/agents/${agent.agent_id}`, { method: "DELETE" });
        message.success(t("experts.agentDeleted", { name: agent.name }));
        onDeleted(agent.agent_id);
      } catch {
        message.error(t("experts.agentDeleteFailed"));
      } finally {
        setActionLoadingId(null);
      }
    },
    [t, onDeleted],
  );

  const handleReload = useCallback(
    async (agent: OctopAgent) => {
      setActionLoadingId(agent.agent_id);
      try {
        await request(`/agents/${agent.agent_id}/reload`, { method: "POST" });
        message.success(t("experts.agentReloadSuccess", { name: agent.name }));
      } catch {
        message.error(t("experts.agentReloadFailed"));
      } finally {
        setActionLoadingId(null);
      }
    },
    [t],
  );

  const handleOpenChat = useCallback(
    (agentId: string) => {
      setActiveAgent(agentId);
      navigate(`/chat/${agentId}`);
    },
    [setActiveAgent, navigate],
  );

  const copyAgentId = useCallback(
    async (agentId: string) => {
      const ok = await copyText(agentId);
      if (ok) message.success(t("common.copied"));
      else message.error(t("common.copyFailed"));
    },
    [t],
  );

  const openSubagentCatalog = useCallback((agentId: string) => {
    setSubagentCatalogAgentId(agentId);
    request<{ slug: string }[]>(`/agents/${agentId}/subagents`)
      .then((rows) =>
        setInstalledSubagentSlugs(new Set(rows.map((r) => r.slug))),
      )
      .catch(() => setInstalledSubagentSlugs(new Set()));
  }, []);

  const closeSubagentCatalog = useCallback(() => {
    setSubagentCatalogAgentId(null);
  }, []);

  const ownerColumn: ColumnsType<OctopAgent> = showOwner
    ? [
        {
          title: t("experts.table.creator", "创建人"),
          dataIndex: "owner_username",
          width: 180,
          ellipsis: true,
          render: (_owner: string | null | undefined, row) => {
            const label = expertOwnerLabel(row);
            if (!label) return "—";
            return (
              <Tooltip title={label}>
                <span className={styles.tableOwnerCell}>
                  <User size={12} />
                  <span className={styles.tableOwnerText}>{label}</span>
                </span>
              </Tooltip>
            );
          },
        },
      ]
    : [];

  const columns: ColumnsType<OctopAgent> = [
    {
      title: t("experts.table.name", "名称"),
      dataIndex: "name",
      width: 160,
      fixed: isMobile ? undefined : "left",
      render: (name: string, row) => (
        <div className={styles.tableNameCell}>
          <SharedAvatarMark {...incomingShareProps(row)}>
            <ManagedAvatarMark
              runner={
                row.kind === "managed" &&
                typeof row.config?.managed_runner === "string"
                  ? row.config.managed_runner
                  : null
              }
            >
              <span
                className={styles.tableIcon}
                style={{
                  color: row.color || "#6366f1",
                  background: "transparent",
                }}
              >
                <ExpertIcon
                  iconUrl={row.icon_url}
                  iconName={row.icon_name}
                  size={row.icon_url ? 28 : 16}
                  className={row.icon_url ? styles.tableIconFill : undefined}
                />
              </span>
            </ManagedAvatarMark>
          </SharedAvatarMark>
          <span className={styles.tableNameText}>{name}</span>
          <SharedResourceBadge
            shared={row.is_shared}
            owned={!isSharedExpertViewer(row)}
            ownerName={row.owner_username}
          />
          <RemoteExpertHint agent={row} compact />
        </div>
      ),
    },
    {
      title: t("experts.table.agentId", "专家 ID"),
      dataIndex: "agent_id",
      width: 100,
      ellipsis: true,
      render: (agentId: string) => (
        <Tooltip title={t("experts.copyAgentId")}>
          <button
            type="button"
            className={styles.tableAgentIdBtn}
            onClick={() => void copyAgentId(agentId)}
          >
            <span className={styles.tableAgentIdValue}>{agentId}</span>
            <Copy size={11} className={styles.tableAgentIdIcon} />
          </button>
        </Tooltip>
      ),
    },
    ...ownerColumn,
    {
      title: t("experts.table.state", "状态"),
      dataIndex: "state",
      width: 200,
      align: "center",
      render: (_state, row) => {
        const state = localStates[row.agent_id] ?? row.state;
        const isTransient = TRANSIENT.has(state);
        const switchChecked = state === "running" || state === "starting";
        const canManage = canManageExpert(row, user);
        const friendlyError =
          state === "failed" && row.last_error
            ? formatAgentError(row.last_error, t)
            : "";
        return (
          <div className={styles.tableStateCell}>
            <div className={styles.tableStateMain}>
              <Tag
                color={STATE_COLORS[state] ?? "default"}
                style={{ marginInlineEnd: 0 }}
              >
                {formatAgentState(state, t)}
              </Tag>
              {canManage && (
                <Switch
                  size="small"
                  checked={switchChecked}
                  loading={isTransient || actionLoadingId === row.agent_id}
                  onChange={(checked) => void handleToggle(row, checked)}
                />
              )}
            </div>
            {friendlyError ? (
              <div className={styles.tableErrorWrap}>
                <Tooltip title={friendlyError} overlayStyle={{ maxWidth: 360 }}>
                  <div className={styles.tableErrorText}>
                    <AlertCircle size={12} />
                    <span>{friendlyError}</span>
                  </div>
                </Tooltip>
                {isAgentModelConfigError(row.last_error) && (
                  <button
                    type="button"
                    className={styles.tableErrorAction}
                    onClick={() => navigate("/admin/models")}
                  >
                    {t("modelConfig.configureButton")}
                  </button>
                )}
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      title: t("experts.table.description", "描述"),
      dataIndex: "description",
      ellipsis: true,
      render: (desc: string | null | undefined) => desc || "—",
    },
    {
      title: t("experts.table.model", "模型"),
      dataIndex: "default_model",
      width: 140,
      ellipsis: true,
      render: (model: string | null | undefined) => model || "—",
    },
    {
      title: t("experts.table.backend", "后端"),
      key: "backend",
      width: 88,
      align: "center",
      render: (_value, row) => <BackendFlag config={row.config} />,
    },
    {
      title: t("experts.table.persona", "人格"),
      dataIndex: "persona_mbti",
      width: 120,
      render: (value: string | null, row) =>
        row.kind === "managed" ? (
          "—"
        ) : (
          <MbtiPersonaTag
            value={value}
            onClick={
              canManageExpert(row, user)
                ? () => openMbtiCatalog(row.agent_id)
                : undefined
            }
          />
        ),
    },
    {
      title: t("experts.table.actions", "操作"),
      key: "actions",
      width: 280,
      fixed: isMobile ? undefined : "right",
      render: (_v, row) => {
        const state = localStates[row.agent_id] ?? row.state;
        const isTransient = TRANSIENT.has(state);
        const chatReady = isAgentChatReady(state);
        const canManage = canManageExpert(row, user);
        const deleteConfirm = expertDeleteConfirm(row, t);
        return (
          <div className={styles.tableActions}>
            {canManage && (
              <>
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
                    className={styles.tableActionBtn}
                    disabled={!chatReady}
                    onClick={() => setWorkspaceAgentId(row.agent_id)}
                    aria-label={t("pageShell.workspace.title")}
                  >
                    <FolderOpen size={13} />
                  </button>
                </Tooltip>
                <Tooltip title={t("experts.reloadAgent")}>
                  <button
                    type="button"
                    className={styles.tableActionBtn}
                    disabled={isTransient || actionLoadingId === row.agent_id}
                    onClick={() => void handleReload(row)}
                    aria-label={t("experts.reloadAgent")}
                  >
                    <RefreshCw size={13} />
                  </button>
                </Tooltip>
                <Tooltip title={t("common.edit", "Edit")} mouseEnterDelay={0.5}>
                  <button
                    type="button"
                    className={styles.tableActionBtn}
                    onClick={() => onEdit(row.agent_id)}
                    aria-label={t("common.edit", "Edit")}
                  >
                    <Pencil size={13} />
                  </button>
                </Tooltip>
                <Popconfirm
                  title={deleteConfirm.title}
                  description={deleteConfirm.description}
                  onConfirm={() => void handleDelete(row)}
                  okText={t("common.delete", "Delete")}
                  cancelText={t("common.cancel")}
                  okButtonProps={{ danger: true }}
                >
                  <Tooltip
                    title={t("common.delete", "Delete")}
                    mouseEnterDelay={0.5}
                  >
                    <button
                      type="button"
                      className={styles.tableActionBtn}
                      aria-label={t("common.delete", "Delete")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </Tooltip>
                </Popconfirm>
                {onPublishedChange && (
                  <PublishTemplateButton
                    agent={row}
                    published={publishedByAgentId[row.agent_id] ?? null}
                    onChanged={onPublishedChange}
                    buttonClassName={styles.tableActionBtn}
                  />
                )}
                <AgentMoreActions
                  buttonClassName={styles.tableActionBtn}
                  managed={row.kind === "managed"}
                  onSkills={() => setSkillCatalogAgentId(row.agent_id)}
                  onSubagents={() => openSubagentCatalog(row.agent_id)}
                  onTools={() => setToolSettingsAgentId(row.agent_id)}
                  onPlugins={() => setPluginCatalogAgentId(row.agent_id)}
                  onMbti={() => openMbtiCatalog(row.agent_id)}
                  onMemory={() => {
                    setActiveAgent(row.agent_id);
                    navigate(memoryPaths.library);
                  }}
                  onChannels={() => setChannelCatalogAgentId(row.agent_id)}
                />
              </>
            )}
            {chatReady ? (
              <button
                type="button"
                className={styles.tableChatBtn}
                onClick={() => handleOpenChat(row.agent_id)}
              >
                <MessageSquare size={13} />
                {t("experts.openChat", "对话")}
                <ChevronRight size={13} />
              </button>
            ) : canManage &&
              (state === "failed" ||
                state === "stopped" ||
                state === "created") ? (
              <button
                type="button"
                className={styles.tableChatBtn}
                disabled={isTransient || actionLoadingId === row.agent_id}
                onClick={() => void handleToggle(row, true)}
              >
                {state === "failed"
                  ? t("experts.retryStart", "重试启动")
                  : t("experts.startAgent", "启动")}
              </button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <div ref={tableWrapRef} className={styles.expertsTable}>
        <ResizableTable
          storageKey="experts-agents"
          rowKey="agent_id"
          dataSource={agents}
          columns={columns}
          scroll={isMobile ? { x: 1280 } : { x: 1280, y: scrollY }}
          pagination={{
            defaultPageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: ["10", "20", "50"],
            showTotal: (total) => t("experts.totalAgents", { count: total }),
          }}
        />
      </div>
      <WorkspaceDrawer
        agentId={workspaceAgentId ?? ""}
        open={workspaceAgentId !== null}
        onClose={() => setWorkspaceAgentId(null)}
      />
      <SkillCatalogDrawer
        agentId={skillCatalogAgentId ?? ""}
        open={skillCatalogAgentId !== null}
        onClose={() => setSkillCatalogAgentId(null)}
      />
      <ToolCatalogDrawer
        agentId={toolSettingsAgentId ?? ""}
        managed={
          agents.find((row) => row.agent_id === toolSettingsAgentId)?.kind ===
          "managed"
        }
        open={toolSettingsAgentId !== null}
        onClose={() => setToolSettingsAgentId(null)}
      />
      <PluginCatalogDrawer
        agentId={pluginCatalogAgentId ?? ""}
        open={pluginCatalogAgentId !== null}
        onClose={() => setPluginCatalogAgentId(null)}
      />
      <ChannelCatalogDrawer
        agentId={channelCatalogAgentId ?? ""}
        open={channelCatalogAgentId !== null}
        onClose={() => setChannelCatalogAgentId(null)}
      />
      <SubagentCatalogDrawer
        agentId={subagentCatalogAgentId ?? ""}
        agentState={
          subagentCatalogAgentId
            ? localStates[subagentCatalogAgentId] ?? "stopped"
            : "stopped"
        }
        open={subagentCatalogAgentId !== null}
        installedSlugs={installedSubagentSlugs}
        onClose={closeSubagentCatalog}
        onInstalled={() => {
          if (subagentCatalogAgentId) {
            request<{ slug: string }[]>(
              `/agents/${subagentCatalogAgentId}/subagents`,
            )
              .then((rows) =>
                setInstalledSubagentSlugs(new Set(rows.map((r) => r.slug))),
              )
              .catch(() => setInstalledSubagentSlugs(new Set()));
          }
        }}
      />
      <MbtiCatalogDrawer
        open={mbtiCatalogOpen}
        agentId={mbtiAgentId}
        onClose={() => {
          setMbtiCatalogOpen(false);
          setMbtiAgentId(null);
        }}
        onApplied={() => {
          setMbtiCatalogOpen(false);
          setMbtiAgentId(null);
          void refreshAgents({ silent: true, force: true });
        }}
      />
    </>
  );
}
