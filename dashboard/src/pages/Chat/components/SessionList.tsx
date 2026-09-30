import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useMemo,
  useState,
  useRef,
  useEffect,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Checkbox, Dropdown } from "antd";
import type { MenuProps } from "antd";
import {
  GitFork,
  Link2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import cx from "classnames";
import { type Session } from "../hooks/useSessions";
import { saveSessionShared } from "../utils/shareSession";
import SessionBatchSelection, {
  type BatchDeleteSessions,
  type SessionSelection,
} from "./SessionBatchSelection";
import type { OctopAgent } from "../../../context/AgentContext";
import { isAgentChatReady } from "../../../utils/agentError";
import {
  confirmDeleteConversation,
  deleteConversation,
} from "../utils/deleteConversation";
import { isImeComposing } from "../../../utils/ime";
import { ExpertIcon } from "../../Experts/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../../Experts/components/ManagedAvatarMark";
import { useHiddenSharedExperts } from "../hooks/useHiddenSharedExperts";
import HiddenExpertsToggle from "./HiddenExpertsToggle";
import SessionChannelIcon from "./SessionChannelIcon";
import SessionShareMark from "./SessionShareMark";
import SessionWorkStatusIcon from "./SessionWorkStatusIcon";
import SharedExpertHint, { ExpertOwnerShareFlag } from "./SharedExpertHint";
import RemoteExpertHint from "./RemoteExpertHint";
import TeamChatBadge from "./TeamChatBadge";
import { isTeamAgent } from "../../../utils/teamAgent";
import { useExpertSessionCatalog } from "../hooks/useExpertSessionCatalog";
import { useExpertSort } from "../hooks/useExpertSort";
import { usePinnedExperts } from "../hooks/usePinnedExperts";
import { useSessionWorkIds } from "../hooks/useSessionWorkIds";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { formatThreadTitle } from "../utils/threadTitle";
import {
  expertVisibleInNavSearch,
  matchesNavQuery,
} from "../utils/navSessionSearch";
import { sortExpertsByPin } from "../utils/pinnedExpertsPrefs";
import {
  initialChatNavScope,
  matchesChatNavScope,
  type ChatNavScope,
} from "../utils/chatNavScope";
import ChatNavScopeTabs, {
  ChatNavCreateButton,
  ChatNavScopeEmpty,
} from "./ChatNavScopeTabs";
import { ChatNavDrawerHost, useChatNavDrawers } from "./useChatNavDrawers";
import ExpertSortMenu from "./ExpertSortMenu";
import SessionRefreshButton from "./SessionRefreshButton";
import AgentUnreadBadge from "./AgentUnreadBadge";
import ExpertNameLabel from "./ExpertNameLabel";
import ExpertNavActions, { ExpertPinMark } from "./ExpertNavActions";
import { canEditExpertFromChat } from "./canEditExpertFromChat";

const ChatEditExpertDrawer = lazy(() => import("./ChatEditExpertDrawer"));
import {
  resolveSessionWorkStatus,
  type SessionWorkStatus,
} from "../utils/sessionWorkStatus";
import styles from "../index.module.less";
import { openAgentUnread } from "../utils/openUnreadSession";

interface SessionItemProps {
  session: Session;
  isActive: boolean;
  workStatus?: SessionWorkStatus;
  onSelect: (id: string) => void;
  onDelete: (
    id: string,
    compact: boolean,
  ) => void | Promise<boolean | null | void>;
  onRename: (id: string, name: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFork: (id: string) => void;
  onShare?: (id: string) => void;
  onContribute: (id: string, contributed: boolean) => void;
  shareable: boolean;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  selection?: SessionSelection;
}

const SessionItem = memo(function SessionItem({
  session,
  isActive,
  workStatus = "idle",
  onSelect,
  onDelete,
  onRename,
  onPin,
  onFork,
  onShare,
  onContribute,
  shareable,
  forkDisabled,
  forkDisabledHint,
  selection,
}: SessionItemProps) {
  const { t } = useTranslation();
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(session.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEditing) setEditValue(session.name);
  }, [session.name, isEditing]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commitEdit = useCallback(() => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== session.name) {
      onRename(session.id, trimmed);
    } else {
      setEditValue(session.name);
    }
    setIsEditing(false);
  }, [editValue, session.name, session.id, onRename]);

  const itemForkDisabled = Boolean(forkDisabled) || !session.hasActivity;
  const itemForkHint = !session.hasActivity
    ? t("chat.forkNoAssistant")
    : forkDisabledHint;
  const owned = session.owned !== false;

  const menuItems: MenuProps["items"] = owned
    ? [
        ...(onShare
          ? [
              {
                key: "share",
                label: t("chat.publicShare.action", "分享链接"),
                icon: <Link2 size={14} />,
                onClick: ({
                  domEvent,
                }: {
                  domEvent: { stopPropagation(): void };
                }) => {
                  domEvent.stopPropagation();
                  onShare(session.id);
                },
              },
            ]
          : []),
        ...(shareable
          ? [
              {
                key: "contribute",
                label: session.contributed
                  ? t("chat.uncontribute", "取消共享")
                  : t("chat.contribute", "共享会话"),
                icon: <Share2 size={14} />,
                onClick: (event: { domEvent: { stopPropagation(): void } }) => {
                  event.domEvent.stopPropagation();
                  onContribute(session.id, !session.contributed);
                },
              },
            ]
          : []),
        {
          key: "pin",
          label: session.pinned
            ? t("chat.unpin", "取消置顶")
            : t("chat.pin", "置顶"),
          icon: session.pinned ? <PinOff size={14} /> : <Pin size={14} />,
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            onPin(session.id, !session.pinned);
          },
        },
        {
          key: "fork",
          label: t("chat.fork", "分叉"),
          icon: <GitFork size={14} />,
          disabled: itemForkDisabled,
          title: itemForkDisabled && itemForkHint ? itemForkHint : undefined,
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            onFork(session.id);
          },
        },
        {
          key: "rename",
          label: t("common.rename"),
          icon: <Pencil size={14} />,
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            setIsEditing(true);
          },
        },
        {
          key: "delete",
          label: t("common.delete", "Delete"),
          icon: <Trash2 size={14} />,
          danger: true,
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            confirmDeleteConversation(t, (compact) =>
              onDelete(session.id, compact),
            );
          },
        },
      ]
    : [];

  return (
    <div
      className={cx(
        styles.sessionRow,
        isActive && styles.sessionRowActive,
        session.pinned && styles.sessionRowPinned,
      )}
      onClick={() => {
        if (selection) selection.toggle(session.id);
        else if (!isEditing) onSelect(session.id);
      }}
      role={selection ? undefined : "button"}
      tabIndex={selection ? undefined : 0}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !isEditing && !selection) onSelect(session.id);
      }}
    >
      {selection ? (
        <Checkbox
          aria-label={t("chat.selectSession", { name: session.name })}
          checked={selection.selectedIds.has(session.id)}
          disabled={
            selection.disabled || !selection.selectableIds.has(session.id)
          }
          onClick={(e) => e.stopPropagation()}
          onChange={() => selection.toggle(session.id)}
        />
      ) : null}
      <span className={styles.sessionRowLead}>
        {workStatus !== "idle" ? (
          <SessionWorkStatusIcon status={workStatus} />
        ) : (
          <SessionChannelIcon
            channelType={session.channelType}
            size={12}
            className={styles.sessionRowIcon}
          />
        )}
      </span>
      {isEditing && !selection ? (
        <input
          ref={inputRef}
          className={styles.sessionNameInput}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter") commitEdit();
            if (e.key === "Escape") {
              setEditValue(session.name);
              setIsEditing(false);
            }
          }}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <>
          <span className={styles.sessionRowTitleGroup}>
            {session.lastTurn &&
              !session.turnActive &&
              ["failed", "aborted", "limit_reached"].includes(
                session.lastTurn.status,
              ) && (
                <span className={styles.turnResult}>
                  {t("chat.turn." + session.lastTurn.status)}
                </span>
              )}
            <span className={styles.sessionRowTitle}>{session.name}</span>
            <SessionShareMark
              contributed={session.contributed}
              owned={session.owned}
            />
          </span>
          {session.pinned ? (
            <span
              className={styles.sessionRowPinIndicator}
              title={t("chat.unpin")}
            >
              <Pin size={12} strokeWidth={2} />
            </span>
          ) : null}
          {!selection && menuItems && menuItems.length > 0 ? (
            <Dropdown
              menu={{ items: menuItems }}
              trigger={["click"]}
              placement="bottomRight"
            >
              <button
                type="button"
                className={styles.sessionRowMore}
                aria-label={t("common.more", "More")}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal size={15} />
              </button>
            </Dropdown>
          ) : null}
        </>
      )}
    </div>
  );
});

interface AgentCardProps {
  agent: OctopAgent;
  sessions: Session[];
  activeId: string | null;
  searchQuery: string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onFetchAllSessions: () => void;
  onSelect: (sessionId: string, agentId: string) => void;
  onNewChat: (agentId: string) => void;
  onDelete: (
    id: string,
    compact: boolean,
  ) => void | Promise<boolean | null | void>;
  onBatchDelete: BatchDeleteSessions;
  onRename: (id: string, name: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFork: (id: string, agentId?: string | null) => void;
  onShare?: (id: string, agentId?: string | null) => void;
  onContribute: (id: string, contributed: boolean) => void;
  activeForkDisabled?: boolean;
  activeForkDisabledHint?: string;
  onHide?: () => void;
  onUnhide?: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
  onEdit?: () => void;
  liveWorkingIds: ReadonlySet<string>;
}

function ActiveAgentCard({
  agent,
  sessions,
  activeId,
  searchQuery,
  hasMore,
  loadingMore,
  onLoadMore,
  onFetchAllSessions,
  onSelect,
  onNewChat,
  onDelete,
  onBatchDelete,
  onRename,
  onPin,
  onFork,
  onShare,
  onContribute,
  activeForkDisabled,
  activeForkDisabledHint,
  onHide,
  onUnhide,
  pinned = false,
  onTogglePin,
  onEdit,
  liveWorkingIds,
}: AgentCardProps) {
  const { t } = useTranslation();
  const accent = agent.color || "#6366f1";

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.name.toLowerCase().includes(q));
  }, [sessions, searchQuery]);

  const fetchAllRequestedRef = useRef(false);
  useEffect(() => {
    const searching = Boolean(searchQuery.trim());
    if (!searching) {
      fetchAllRequestedRef.current = false;
      return;
    }
    if (fetchAllRequestedRef.current) return;
    fetchAllRequestedRef.current = true;
    onFetchAllSessions();
  }, [searchQuery, onFetchAllSessions]);

  const showExpandMore = hasMore && !searchQuery.trim();
  const sessionsEnabled = isAgentChatReady(agent.state);

  return (
    <div className={styles.agentCardActive}>
      <div className={styles.agentCardProfile}>
        <SharedExpertHint agent={agent}>
          <ManagedAvatarMark runner={managedRunnerId(agent)}>
            <div
              className={styles.agentCardAvatar}
              style={{
                color: accent,
                background: `${accent}14`,
              }}
            >
              <ExpertIcon
                iconUrl={agent.icon_url}
                iconName={agent.icon_name}
                size={agent.icon_url?.trim() ? 26 : 14}
              />
            </div>
          </ManagedAvatarMark>
        </SharedExpertHint>
        <div className={styles.agentCardInfo}>
          <div className={styles.agentCardNameRow}>
            <div className={styles.agentNameCluster}>
              <ExpertNameLabel
                name={agent.name}
                className={styles.agentCardName}
              />
              <ExpertOwnerShareFlag agent={agent} />
              <ExpertPinMark pinned={pinned} />
              <TeamChatBadge agent={agent} compact />
              <RemoteExpertHint agent={agent} compact />
            </div>
            <AgentUnreadBadge
              count={agent.unread_count ?? 0}
              onOpen={() => {
                void openAgentUnread(agent.agent_id, sessions, onSelect);
              }}
            />
            {onTogglePin ? (
              <ExpertNavActions
                variant="classic"
                pinned={pinned}
                onTogglePin={onTogglePin}
                onNewChat={() => onNewChat(agent.agent_id)}
                onHide={onHide}
                onUnhide={onUnhide}
                onEdit={onEdit}
                editingTeam={isTeamAgent(agent)}
              />
            ) : null}
          </div>
          {agent.description ? (
            <div className={styles.agentCardDesc}>{agent.description}</div>
          ) : (
            <div className={styles.agentCardDescMuted}>
              {t("chat.agentNoDescription", "暂无描述")}
            </div>
          )}
        </div>
      </div>

      {/* Skip the (padded) sessions container entirely when there is nothing
          to show, so the card bottom matches the collapsed row spacing. */}
      {!sessionsEnabled || sessions.length !== 0 || showExpandMore ? (
        <div className={styles.agentCardSessions}>
          {!sessionsEnabled ? (
            <div className={styles.agentCardSessionsEmpty}>
              {t("chat.agentNotRunningHint")}
            </div>
          ) : sessions.length === 0 ? null : filteredSessions.length === 0 ? (
            <div className={styles.agentCardSessionsEmpty}>
              {t("chat.noSearchResults", "没有匹配的会话")}
            </div>
          ) : (
            <SessionBatchSelection
              agentId={agent.agent_id}
              sessions={filteredSessions}
              onDelete={onBatchDelete}
            >
              {(selection) =>
                filteredSessions.map((s) => (
                  <SessionItem
                    key={s.id}
                    session={s}
                    selection={selection}
                    isActive={activeId === s.id}
                    workStatus={resolveSessionWorkStatus(s, liveWorkingIds)}
                    onSelect={(id) => onSelect(id, agent.agent_id)}
                    onDelete={onDelete}
                    onRename={onRename}
                    onPin={onPin}
                    onContribute={onContribute}
                    shareable={Boolean(agent.is_shared)}
                    onShare={
                      onShare ? (id) => onShare(id, agent.agent_id) : undefined
                    }
                    onFork={(id) => onFork(id, agent.agent_id)}
                    forkDisabled={
                      activeId === s.id ? activeForkDisabled : undefined
                    }
                    forkDisabledHint={
                      activeId === s.id ? activeForkDisabledHint : undefined
                    }
                  />
                ))
              }
            </SessionBatchSelection>
          )}
          {sessionsEnabled && showExpandMore ? (
            <button
              type="button"
              className={styles.sessionLoadMore}
              onClick={onLoadMore}
              disabled={loadingMore}
            >
              {loadingMore
                ? t("common.loading")
                : t("chat.expandMore", "展开更多")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface AgentRowProps {
  agent: OctopAgent;
  onSelect: () => void;
  onNewChat?: () => void;
  onHide?: () => void;
  onUnhide?: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
  onEdit?: () => void;
  onOpenUnread: () => void;
}

function InactiveAgentRow({
  agent,
  onSelect,
  onNewChat,
  onHide,
  onUnhide,
  pinned = false,
  onTogglePin,
  onEdit,
  onOpenUnread,
}: AgentRowProps) {
  const accent = agent.color || "#6366f1";

  return (
    <div
      className={styles.agentRow}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <SharedExpertHint agent={agent}>
        <ManagedAvatarMark runner={managedRunnerId(agent)}>
          <div
            className={styles.agentRowAvatar}
            style={{ color: accent, background: `${accent}12` }}
          >
            <ExpertIcon
              iconUrl={agent.icon_url}
              iconName={agent.icon_name}
              size={agent.icon_url?.trim() ? 26 : 14}
            />
          </div>
        </ManagedAvatarMark>
      </SharedExpertHint>
      <div className={styles.agentRowInfo}>
        <div className={styles.agentRowNameRow}>
          <div className={styles.agentNameCluster}>
            <ExpertNameLabel
              name={agent.name}
              className={styles.agentRowName}
            />
            <ExpertOwnerShareFlag agent={agent} />
            <ExpertPinMark pinned={pinned} />
            <TeamChatBadge agent={agent} compact />
            <RemoteExpertHint agent={agent} compact />
          </div>
          <AgentUnreadBadge
            count={agent.unread_count ?? 0}
            onOpen={onOpenUnread}
          />
          {onNewChat && onTogglePin ? (
            <ExpertNavActions
              variant="classic"
              pinned={pinned}
              onTogglePin={onTogglePin}
              onNewChat={onNewChat}
              onHide={onHide}
              onUnhide={onUnhide}
              onEdit={onEdit}
              editingTeam={isTeamAgent(agent)}
            />
          ) : null}
        </div>
        <div className={styles.agentRowDesc}>{agent.description || "—"}</div>
      </div>
    </div>
  );
}

interface SessionListProps {
  agents: OctopAgent[];
  /**
   * Experts the user owns that are not chat-ready (stopped, failed, still
   * starting). The rail lists only agents that can chat, so without this count
   * "no agents here" cannot tell "you have none" from "none are running".
   */
  unreadyExperts?: number;
  sessions: Session[];
  activeId: string | null;
  activeAgentId: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onFetchAllSessions: () => void;
  /** Reload the open expert's session list from the server. */
  onRefreshSessions?: () => void | Promise<unknown>;
  onSelect: (sessionId: string, agentId: string) => void;
  onAgentSelect: (agentId: string) => void;
  onNewChat: (agentId: string) => void;
  onDelete: (
    id: string,
    compact: boolean,
  ) => void | Promise<boolean | null | void>;
  onBatchDelete: BatchDeleteSessions;
  onRename: (id: string, name: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFork: (id: string, agentId?: string | null) => void;
  onShare?: (id: string, agentId?: string | null) => void;
  activeForkDisabled?: boolean;
  activeForkDisabledHint?: string;
}

export default function SessionList({
  agents,
  unreadyExperts = 0,
  sessions,
  activeId,
  activeAgentId,
  hasMore,
  loadingMore,
  onLoadMore,
  onFetchAllSessions,
  onRefreshSessions,
  onSelect,
  onAgentSelect,
  onNewChat,
  onDelete,
  onBatchDelete,
  onRename,
  onPin,
  onFork,
  onShare,
  activeForkDisabled,
  activeForkDisabledHint,
}: SessionListProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const liveWorkingIds = useSessionWorkIds();
  const [searchQuery, setSearchQuery] = useState("");
  const [showingHidden, setShowingHidden] = useState(false);
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  const editDrawerMounted = useRef(false);
  if (editAgent) editDrawerMounted.current = true;
  const [navScope, setNavScope] = useState<ChatNavScope>(() =>
    initialChatNavScope(
      agents.find((agent) => agent.agent_id === activeAgentId),
    ),
  );
  const { filterVisible, pickHidden, hide, unhide, canHide } =
    useHiddenSharedExperts();
  const { pinnedIds, isPinned, togglePin } = usePinnedExperts();
  const { mode: sortMode, setMode: setSortMode } = useExpertSort();
  const navCreate = useChatNavDrawers();
  const [refreshingSessions, setRefreshingSessions] = useState(false);

  const hiddenAgents = useMemo(
    () =>
      sortExpertsByPin(pickHidden(agents), pinnedIds, sortMode).filter(
        (agent) => matchesChatNavScope(agent, navScope),
      ),
    [agents, pickHidden, pinnedIds, navScope, sortMode],
  );

  const sortedAgents = useMemo(() => {
    const visible = filterVisible(agents);
    return sortExpertsByPin(visible, pinnedIds, sortMode).filter((agent) =>
      matchesChatNavScope(agent, navScope),
    );
  }, [agents, filterVisible, pinnedIds, navScope, sortMode]);

  const expandedAgentId = useMemo(() => {
    const activeInScope = sortedAgents.some(
      (agent) => agent.agent_id === activeAgentId,
    );
    if (activeInScope) return activeAgentId;
    // Browsing another tab keeps the open chat; don't expand a stranger.
    if (activeAgentId) return null;
    return sortedAgents[0]?.agent_id ?? null;
  }, [activeAgentId, sortedAgents]);
  const searching = searchQuery.trim().length > 0;
  const fetchAllRequestedRef = useRef(false);
  useEffect(() => {
    if (!searching) {
      fetchAllRequestedRef.current = false;
      return;
    }
    if (fetchAllRequestedRef.current) return;
    fetchAllRequestedRef.current = true;
    onFetchAllSessions();
  }, [onFetchAllSessions, searching]);
  const catalog = useExpertSessionCatalog(sortedAgents, searching);
  const refreshSessions = useCallback(async () => {
    setRefreshingSessions(true);
    try {
      await Promise.all([onRefreshSessions?.(), catalog.reload()]);
    } finally {
      setRefreshingSessions(false);
    }
  }, [catalog.reload, onRefreshSessions]);
  const sessionsFor = useCallback(
    (agentId: string): Session[] => {
      const catalogList = catalog.byAgent[agentId] ?? [];
      if (agentId === activeAgentId && sessions.length >= catalogList.length) {
        return sessions;
      }
      return catalogList.length > 0
        ? catalogList
        : agentId === activeAgentId
        ? sessions
        : [];
    },
    [activeAgentId, catalog.byAgent, sessions],
  );
  const listedAgents = useMemo(() => {
    if (!searching) return sortedAgents;
    return sortedAgents.filter((agent) =>
      expertVisibleInNavSearch(
        agent.name,
        sessionsFor(agent.agent_id).map((session) => session.name),
        searchQuery,
      ),
    );
  }, [searchQuery, searching, sessionsFor, sortedAgents]);
  const listedHiddenAgents = useMemo(() => {
    if (!showingHidden) return [];
    const shown = new Set(listedAgents.map((agent) => agent.agent_id));
    return hiddenAgents.filter((agent) => {
      if (shown.has(agent.agent_id)) return false;
      if (!searching) return true;
      return matchesNavQuery(agent.name, searchQuery);
    });
  }, [hiddenAgents, listedAgents, searchQuery, searching, showingHidden]);

  const handleBatchDelete = useCallback(
    async (agentId: string, ids: string[]) => {
      const result = await onBatchDelete(agentId, ids);
      if (result.deletedIds.length > 0) {
        const deleted = new Set(result.deletedIds);
        catalog.patch(agentId, (prev) =>
          prev.filter((session) => !deleted.has(session.id)),
        );
      }
      return result;
    },
    [onBatchDelete, catalog],
  );

  const deleteOther = useCallback(
    async (agentId: string, id: string, compact: boolean) => {
      const deleted = await deleteConversation(agentId, id, compact, t);
      if (deleted !== true) return deleted;
      catalog.patch(agentId, (prev) =>
        prev.filter((session) => session.id !== id),
      );
      return true;
    },
    [catalog, t],
  );
  const renameOther = useCallback(
    (agentId: string, id: string, name: string) => {
      const next = formatThreadTitle(name) || name.trim();
      if (!next) return;
      void octopThreadsApi.rename(agentId, id, next).catch(() => {});
      catalog.patch(agentId, (prev) =>
        prev.map((session) =>
          session.id === id ? { ...session, name: next } : session,
        ),
      );
    },
    [catalog],
  );
  const pinOther = useCallback(
    (agentId: string, id: string, pinned: boolean) => {
      void octopThreadsApi.patch(agentId, id, { pinned }).catch(() => {});
      catalog.patch(agentId, (prev) =>
        prev.map((session) =>
          session.id === id ? { ...session, pinned } : session,
        ),
      );
    },
    [catalog],
  );
  const contributeSession = useCallback(
    (agentId: string, id: string, contributed: boolean) => {
      void saveSessionShared(
        agentId,
        id,
        contributed,
        () => {
          catalog.patch(agentId, (prev) =>
            prev.map((session) =>
              session.id === id ? { ...session, contributed } : session,
            ),
          );
        },
        t("chat.shareFailed", "没能改共享状态，请再试一次"),
      );
    },
    [catalog, t],
  );

  /**
   * The rail only lists experts that can chat right now, so "no agents here"
   * has two very different causes: the user has none, or the ones they have
   * are stopped / waiting on a model. Only the first one should be answered
   * with "create your first expert".
   */
  const renderAgentRow = (agent: OctopAgent, hiddenRow: boolean) => {
    const isActive = agent.agent_id === activeAgentId;
    const hits = searching
      ? sessionsFor(agent.agent_id).filter((session) =>
          matchesNavQuery(session.name, searchQuery),
        )
      : [];
    const expanded = hiddenRow
      ? isActive
      : searching
      ? hits.length > 0
      : agent.agent_id === expandedAgentId;
    if (expanded) {
      return (
        <ActiveAgentCard
          key={agent.agent_id}
          agent={agent}
          sessions={isActive ? sessions : hits}
          activeId={activeId}
          searchQuery={isActive ? searchQuery : ""}
          hasMore={isActive ? hasMore : false}
          loadingMore={isActive ? loadingMore : false}
          onLoadMore={isActive ? onLoadMore : () => undefined}
          onFetchAllSessions={isActive ? onFetchAllSessions : () => undefined}
          onSelect={onSelect}
          onNewChat={onNewChat}
          onDelete={
            isActive
              ? onDelete
              : (id, compact) => deleteOther(agent.agent_id, id, compact)
          }
          onBatchDelete={handleBatchDelete}
          onRename={
            isActive
              ? onRename
              : (id, name) => renameOther(agent.agent_id, id, name)
          }
          onPin={
            isActive
              ? onPin
              : (id, pinned) => pinOther(agent.agent_id, id, pinned)
          }
          onContribute={(id, contributed) =>
            contributeSession(agent.agent_id, id, contributed)
          }
          onShare={onShare}
          onFork={onFork}
          activeForkDisabled={activeForkDisabled}
          activeForkDisabledHint={activeForkDisabledHint}
          onHide={
            !hiddenRow && canHide(agent)
              ? () => hide(agent.agent_id)
              : undefined
          }
          onUnhide={hiddenRow ? () => unhide(agent.agent_id) : undefined}
          pinned={isPinned(agent.agent_id)}
          onTogglePin={() => togglePin(agent.agent_id)}
          onEdit={
            canEditExpertFromChat(agent) ? () => setEditAgent(agent) : undefined
          }
          liveWorkingIds={liveWorkingIds}
        />
      );
    }
    return (
      <InactiveAgentRow
        key={agent.agent_id}
        agent={agent}
        onSelect={() => onAgentSelect(agent.agent_id)}
        onNewChat={() => onNewChat(agent.agent_id)}
        onHide={
          !hiddenRow && canHide(agent) ? () => hide(agent.agent_id) : undefined
        }
        onUnhide={hiddenRow ? () => unhide(agent.agent_id) : undefined}
        pinned={isPinned(agent.agent_id)}
        onTogglePin={() => togglePin(agent.agent_id)}
        onEdit={
          canEditExpertFromChat(agent) ? () => setEditAgent(agent) : undefined
        }
        onOpenUnread={() => {
          void openAgentUnread(
            agent.agent_id,
            sessionsFor(agent.agent_id),
            onSelect,
          );
        }}
      />
    );
  };

  return (
    <div className={styles.sessionList}>
      {editDrawerMounted.current ? (
        <Suspense fallback={null}>
          <ChatEditExpertDrawer
            agent={editAgent}
            onClose={() => setEditAgent(null)}
          />
        </Suspense>
      ) : null}
      {agents.length > 0 ? (
        <div className={styles.sessionHeaderRow}>
          <div className={styles.sessionSearchWrap} data-octop-no-drag>
            <Search
              size={14}
              className={styles.sessionSearchIcon}
              strokeWidth={2}
            />
            <input
              type="search"
              className={styles.sessionSearchInput}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("chat.searchSessions", "搜索会话")}
              aria-label={t("chat.searchSessions", "搜索会话")}
            />
          </div>
        </div>
      ) : null}

      <div className={styles.sessionScopeRow}>
        <ChatNavScopeTabs value={navScope} onChange={setNavScope} />
      </div>
      <div className={styles.sessionCreateRow}>
        <ChatNavCreateButton
          scope={navScope}
          onCreate={() => navCreate.open(navScope)}
        />
        <SessionRefreshButton
          busy={refreshingSessions}
          onClick={() => void refreshSessions()}
        />
        <ExpertSortMenu mode={sortMode} onChange={setSortMode} />
      </div>
      <ChatNavDrawerHost scope={navCreate.scope} onClose={navCreate.close} />

      <div className={styles.sessionItems}>
        {listedAgents.length === 0 &&
        (searching || catalog.loading || hiddenAgents.length === 0) ? (
          searching || catalog.loading ? (
            <div className={styles.agentCardSessionsEmpty}>
              {catalog.loading
                ? t("common.loading")
                : t("chat.noSearchResults", "没有匹配的会话")}
            </div>
          ) : navScope === "experts" && unreadyExperts > 0 ? (
            <div className={styles.sessionEmptyAgents}>
              <p className={styles.sessionEmptyAgentsTitle}>
                {t("chat.noAgentsTitle")}
              </p>
              <p className={styles.sessionEmptyAgentsText}>
                {t("chat.noChattableAgentsHint")}
              </p>
              <button
                type="button"
                className={styles.sessionEmptyAgentsLink}
                onClick={() => navigate("/experts")}
              >
                {t("chat.goToExperts")}
              </button>
            </div>
          ) : (
            <ChatNavScopeEmpty
              scope={navScope}
              onCreate={() => navCreate.open(navScope)}
            />
          )
        ) : (
          listedAgents.map((agent) => renderAgentRow(agent, false))
        )}
        {hiddenAgents.length > 0 ? (
          <>
            <HiddenExpertsToggle
              expanded={showingHidden}
              count={hiddenAgents.length}
              onToggle={() => setShowingHidden((open) => !open)}
            />
            {listedHiddenAgents.map((agent) => renderAgentRow(agent, true))}
          </>
        ) : null}
      </div>
    </div>
  );
}
