import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useState,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { cn } from "@octop/ui";
import { type Session } from "../hooks/useSessions";
import { saveSessionShared } from "../utils/shareSession";
import type { OctopAgent } from "../../../context/AgentContext";
import { deleteConversation } from "../utils/deleteConversation";
import { useHiddenSharedExperts } from "../hooks/useHiddenSharedExperts";
import HiddenExpertsToggle from "./HiddenExpertsToggle";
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
import { canEditExpertFromChat } from "./canEditExpertFromChat";
import { openAgentUnread } from "../utils/openUnreadSession";
import {
  ActiveAgentCard,
  InactiveAgentRow,
  SESSION_EMPTY_MSG_CLASS,
} from "./SessionListRows";

const ChatEditExpertDrawer = lazy(() => import("./ChatEditExpertDrawer"));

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
        <div className="mb-2.5 flex shrink-0 items-center px-3 md:mb-0 md:box-border md:h-14.5 md:py-0">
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
                  "box-border h-9 w-full rounded-[10px] border border-foreground/8 bg-background pr-3 pl-8.5 text-[13px] text-foreground shadow-none outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground/70 focus:border-(--border-strong) focus:ring-2 focus:ring-[color-mix(in_srgb,var(--focus-accent)_14%,transparent)] [&::-webkit-search-cancel-button]:appearance-none",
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

      <div className="mb-2.5 flex shrink-0 items-center gap-1.5 px-3">
        <ChatNavScopeTabs value={navScope} onChange={setNavScope} />
      </div>
      <div className="mb-2.5 flex shrink-0 items-center gap-1.5 px-3">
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

      <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pt-2 pb-3">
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
              <p className="m-0 text-[13px] leading-normal text-muted-foreground">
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
