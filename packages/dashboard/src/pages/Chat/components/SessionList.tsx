import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useMemo,
  useState,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useNavigate } from "react-router-dom";
import { Dropdown } from "@/ui";
import type { MenuProps } from "@/ui";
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
import { cn } from "@octop/ui";
import { type Session } from "../hooks/useSessions";
import { saveSessionShared } from "../utils/shareSession";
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
import { openAgentUnread } from "../utils/openUnreadSession";

const SESSION_ROW_CLASS =
  "group/session-row flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-[8px] border-0 bg-transparent px-2 text-[13px] text-sidebar-foreground outline-none transition-[background-color,color,transform] duration-150 ease-[var(--octop-ease)] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-1";
const SESSION_ROW_ACTIVE_CLASS =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground hover:bg-sidebar-accent";
const SESSION_NAME_INPUT_CLASS =
  "m-0 min-w-0 flex-1 border-0 border-b border-[var(--focus-accent)] bg-transparent px-0.5 py-0 text-[13px] leading-none font-medium text-foreground outline-none selection:bg-[color-mix(in_srgb,var(--focus-accent)_20%,transparent)]";
const SESSION_ROW_MORE_CLASS =
  "absolute top-0 right-0 inline-flex size-5 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-sidebar-accent p-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/session-row:opacity-100 focus-visible:opacity-100 hover:text-foreground";
const SESSION_EMPTY_MSG_CLASS =
  "px-2 py-1 text-xs leading-[1.4] text-muted-foreground";
const AGENT_NAME_CLUSTER_CLASS = "flex min-w-0 flex-1 items-center gap-1.5";
const AGENT_HEADER_CLASS =
  "group/agent-profile group/agent-row flex h-[30px] min-w-0 items-center gap-2 rounded-[8px] border-0 bg-transparent px-2 text-left text-[13px] text-sidebar-foreground transition-[background-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-1";
const SESSION_LOAD_MORE_CLASS =
  "flex h-7 w-full cursor-pointer items-center rounded-[8px] border-0 bg-transparent px-2 text-left text-xs text-muted-foreground transition-colors duration-150 hover:enabled:bg-sidebar-accent hover:enabled:text-sidebar-accent-foreground disabled:cursor-default disabled:opacity-70";

function sessionAgeLabel(iso: string | null, t: TFunction): string | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return t("chat.sessionAgeNow", { defaultValue: "刚刚" });
  if (diffSec < 3600) {
    return t("chat.sessionAgeMinutes", {
      n: Math.floor(diffSec / 60),
      defaultValue: "{{n}}分",
    });
  }
  if (diffSec < 86400) {
    return t("chat.sessionAgeHours", {
      n: Math.floor(diffSec / 3600),
      defaultValue: "{{n}}时",
    });
  }
  return t("chat.sessionAgeDays", {
    n: Math.floor(diffSec / 86400),
    defaultValue: "{{n}}天",
  });
}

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
  const age = sessionAgeLabel(session.updatedAt, t);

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
      className={cn(SESSION_ROW_CLASS, isActive && SESSION_ROW_ACTIVE_CLASS)}
      onClick={() => {
        if (!isEditing) onSelect(session.id);
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !isEditing) onSelect(session.id);
      }}
    >
      {isEditing ? (
        <input
          ref={inputRef}
          className={SESSION_NAME_INPUT_CLASS}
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
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {workStatus !== "idle" ? (
              <SessionWorkStatusIcon status={workStatus} />
            ) : null}
            <span className="min-w-0 flex-[0_1_auto] overflow-hidden text-ellipsis whitespace-nowrap leading-snug">
              {session.name}
            </span>
            <SessionShareMark
              contributed={session.contributed}
              owned={session.owned}
            />
            {session.pinned ? (
              <span
                className="inline-flex shrink-0 items-center justify-center text-muted-foreground"
                title={t("chat.unpin")}
              >
                <Pin size={12} strokeWidth={2} />
              </span>
            ) : null}
          </span>
          <span className="relative flex h-5 min-w-5 shrink-0 items-center justify-end">
            {age ? (
              <span className="text-[11px] leading-none text-muted-foreground tabular-nums group-hover/session-row:invisible">
                {age}
              </span>
            ) : null}
            {menuItems && menuItems.length > 0 ? (
              <Dropdown
                menu={{ items: menuItems }}
                trigger={["click"]}
                placement="bottomRight"
              >
                <button
                  type="button"
                  className={SESSION_ROW_MORE_CLASS}
                  aria-label={t("common.more", "More")}
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal size={15} />
                </button>
              </Dropdown>
            ) : null}
          </span>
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
    <div className="flex flex-col gap-1 pb-1.5">
      <div className={cn(AGENT_HEADER_CLASS, "font-medium")}>
        <SharedExpertHint agent={agent}>
          <ManagedAvatarMark runner={managedRunnerId(agent)}>
            <div
              className={cn(
                "flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full",
                !agent.icon_url?.trim() &&
                  "ring-1 ring-inset ring-black/[0.07] dark:ring-white/[0.14]",
              )}
              style={{
                color: accent,
                background: agent.icon_url?.trim() ? undefined : `${accent}14`,
              }}
            >
              <ExpertIcon
                iconUrl={agent.icon_url}
                iconName={agent.icon_name}
                size={agent.icon_url?.trim() ? 16 : 11}
              />
            </div>
          </ManagedAvatarMark>
        </SharedExpertHint>
        <div className={AGENT_NAME_CLUSTER_CLASS}>
          <ExpertNameLabel
            name={agent.name}
            className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap leading-snug"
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

      {!sessionsEnabled || sessions.length !== 0 || showExpandMore ? (
        <div className="flex flex-col gap-1 pl-6">
          {!sessionsEnabled ? (
            <div className={SESSION_EMPTY_MSG_CLASS}>
              {t("chat.agentNotRunningHint")}
            </div>
          ) : sessions.length === 0 ? null : filteredSessions.length === 0 ? (
            <div className={SESSION_EMPTY_MSG_CLASS}>
              {t("chat.noSearchResults", "没有匹配的会话")}
            </div>
          ) : (
            <>
              {filteredSessions.map((s) => (
                <SessionItem
                  key={s.id}
                  session={s}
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
              ))}
              {showExpandMore ? (
                <button
                  type="button"
                  className={SESSION_LOAD_MORE_CLASS}
                  onClick={onLoadMore}
                  disabled={loadingMore}
                >
                  {loadingMore
                    ? t("common.loading")
                    : t("chat.expandMore", "展开更多")}
                </button>
              ) : null}
            </>
          )}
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
      className={cn(
        AGENT_HEADER_CLASS,
        "cursor-pointer transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
      )}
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
            className={cn(
              "flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full",
              !agent.icon_url?.trim() &&
                "ring-1 ring-inset ring-black/[0.07] dark:ring-white/[0.14]",
            )}
            style={{
              color: accent,
              background: agent.icon_url?.trim() ? undefined : `${accent}12`,
            }}
          >
            <ExpertIcon
              iconUrl={agent.icon_url}
              iconName={agent.icon_name}
              size={agent.icon_url?.trim() ? 16 : 11}
            />
          </div>
        </ManagedAvatarMark>
      </SharedExpertHint>
      <div className={AGENT_NAME_CLUSTER_CLASS}>
        <ExpertNameLabel
          name={agent.name}
          className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap leading-snug"
        />
        <ExpertOwnerShareFlag agent={agent} />
        <ExpertPinMark pinned={pinned} />
        <TeamChatBadge agent={agent} compact />
        <RemoteExpertHint agent={agent} compact />
      </div>
      <AgentUnreadBadge count={agent.unread_count ?? 0} onOpen={onOpenUnread} />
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
  onRename: (id: string, name: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFork: (id: string, agentId?: string | null) => void;
  onShare?: (id: string, agentId?: string | null) => void;
  activeForkDisabled?: boolean;
  activeForkDisabledHint?: string;
  /** Mobile sheet close control, inside the search field. */
  headerEnd?: ReactNode;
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
  onRename,
  onPin,
  onFork,
  onShare,
  activeForkDisabled,
  activeForkDisabledHint,
  headerEnd,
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
    <div className="box-border flex min-h-0 flex-1 flex-col gap-0 pt-3 pr-0 pb-2.5 pl-0 md:pt-0">
      {editDrawerMounted.current ? (
        <Suspense fallback={null}>
          <ChatEditExpertDrawer
            agent={editAgent}
            onClose={() => setEditAgent(null)}
          />
        </Suspense>
      ) : null}
      {agents.length > 0 || headerEnd ? (
        <div className="mb-2.5 flex shrink-0 items-center px-3 md:mb-0 md:box-border md:h-[61px] md:pt-2 md:pb-0">
          {agents.length > 0 ? (
            <div className="relative m-0 min-w-0 flex-1" data-octop-no-drag>
              <Search
                size={14}
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                strokeWidth={2}
              />
              <input
                type="search"
                className={cn(
                  "box-border h-8 w-full rounded-[9px] border border-border bg-card pr-2.5 pl-8 text-[13px] text-foreground shadow-[var(--shadow-surface)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--faint)] focus:border-[var(--border-strong)] focus:ring-[3px] focus:ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)] [&::-webkit-search-cancel-button]:appearance-none",
                  headerEnd && "pr-9",
                )}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("chat.searchSessions", "搜索会话")}
                aria-label={t("chat.searchSessions", "搜索会话")}
              />
              {headerEnd ? (
                <div className="absolute top-1/2 right-1 -translate-y-1/2">
                  {headerEnd}
                </div>
              ) : null}
            </div>
          ) : headerEnd ? (
            <div className="ml-auto shrink-0">{headerEnd}</div>
          ) : null}
        </div>
      ) : null}

      <div className="mb-2 flex shrink-0 items-center gap-1.5 px-3">
        <ChatNavScopeTabs value={navScope} onChange={setNavScope} />
      </div>
      <div className="mb-2 flex shrink-0 items-center gap-1.5 px-3">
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

      <div className="flex min-w-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-0">
        {listedAgents.length === 0 &&
        (searching || catalog.loading || hiddenAgents.length === 0) ? (
          searching || catalog.loading ? (
            <div className={SESSION_EMPTY_MSG_CLASS}>
              {catalog.loading
                ? t("common.loading")
                : t("chat.noSearchResults", "没有匹配的会话")}
            </div>
          ) : navScope === "experts" && unreadyExperts > 0 ? (
            <div className="flex flex-col items-start gap-2 px-3 py-4">
              <p className="m-0 text-[13px] leading-[1.4] font-semibold text-muted-foreground">
                {t("chat.noAgentsTitle")}
              </p>
              <p className="m-0 text-[13px] leading-[1.5] text-muted-foreground">
                {t("chat.noChattableAgentsHint")}
              </p>
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] font-medium text-primary hover:underline"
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
