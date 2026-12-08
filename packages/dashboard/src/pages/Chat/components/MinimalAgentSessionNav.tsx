import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Dropdown } from "@/ui";
import type { MenuProps } from "@/ui";
import {
  ChevronRight,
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
import type { OctopAgent } from "../../../context/AgentContext";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import {
  confirmDeleteConversation,
  deleteConversation,
} from "../utils/deleteConversation";
import { isAgentChatReady } from "../../../utils/agentError";
import { isImeComposing } from "../../../utils/ime";
import { sortSessions, toSession, type Session } from "../hooks/useSessions";
import { openAgentUnread } from "../utils/openUnreadSession";
import { saveSessionShared } from "../utils/shareSession";
import { formatThreadTitle } from "../utils/threadTitle";
import { onSessionEvent } from "../hooks/chatStore";
import { useExpertSessionCatalog } from "../hooks/useExpertSessionCatalog";
import { useHiddenSharedExperts } from "../hooks/useHiddenSharedExperts";
import HiddenExpertsToggle from "./HiddenExpertsToggle";
import { useExpertSort } from "../hooks/useExpertSort";
import { ChatNavDrawerHost, useChatNavDrawers } from "./useChatNavDrawers";
import { usePinnedExperts } from "../hooks/usePinnedExperts";
import { useSessionWorkIds } from "../hooks/useSessionWorkIds";
import { sortExpertsByPin } from "../utils/pinnedExpertsPrefs";
import {
  initialChatNavScope,
  matchesChatNavScope,
  type ChatNavScope,
} from "../utils/chatNavScope";
import AgentUnreadBadge from "./AgentUnreadBadge";
import ChatNavScopeTabs, {
  ChatNavCreateButton,
  ChatNavScopeEmpty,
} from "./ChatNavScopeTabs";
import ExpertSortMenu from "./ExpertSortMenu";
import SessionRefreshButton from "./SessionRefreshButton";
import {
  expertVisibleInNavSearch,
  matchesNavQuery,
} from "../utils/navSessionSearch";
import {
  resolveSessionWorkStatus,
  type SessionWorkStatus,
} from "../utils/sessionWorkStatus";
import { ExpertOwnerShareFlag } from "./SharedExpertHint";
import RemoteExpertHint from "./RemoteExpertHint";
import SessionShareMark from "./SessionShareMark";
import SessionWorkStatusIcon from "./SessionWorkStatusIcon";
import TeamChatBadge from "./TeamChatBadge";
import { isTeamAgent } from "../../../utils/teamAgent";
import ExpertNameLabel from "./ExpertNameLabel";
import ExpertNavActions, { ExpertPinMark } from "./ExpertNavActions";
import { canEditExpertFromChat } from "./canEditExpertFromChat";

const ChatEditExpertDrawer = lazy(() => import("./ChatEditExpertDrawer"));

const MINIMAL_ROW_CLASS =
  "group/session-row relative flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-[6px] border border-transparent py-[5px] pr-2 pl-2 text-muted-foreground transition-[background,color] duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
const MINIMAL_ROW_ACTIVE_CLASS =
  "border-transparent bg-sidebar-accent text-sidebar-accent-foreground shadow-none hover:bg-sidebar-accent hover:shadow-none";
const MINIMAL_EMPTY_CLASS =
  "px-2 pt-1 pb-1.5 text-[12px] leading-[1.35] text-muted-foreground";

/** Default preview size per expert in minimal nav (matches session page size). */
export const MINIMAL_AGENT_SESSION_PREVIEW = 10;

function storedPreviewLimit(
  limits: Record<string, number>,
  agentId: string,
): number {
  return limits[agentId] ?? MINIMAL_AGENT_SESSION_PREVIEW;
}

/** One extra row tells us whether another page exists, same as the classic list. */
async function fetchAgentPreview(
  agentId: string,
  limit: number,
): Promise<{ sessions: Session[]; hasMore: boolean }> {
  const rows = await octopThreadsApi.list(agentId, limit + 1);
  return {
    sessions: sortSessions(rows.slice(0, limit).map(toSession)),
    hasMore: rows.length > limit,
  };
}

const FOLDER_COLLAPSED_KEY = "octop:minimal-agent-folders-collapsed";

function loadCollapsedFolders(): Set<string> {
  try {
    const raw = localStorage.getItem(FOLDER_COLLAPSED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === "string"));
    }
  } catch {
    /* ignore */
  }
  return new Set();
}

function saveCollapsedFolders(collapsed: Set<string>) {
  try {
    localStorage.setItem(FOLDER_COLLAPSED_KEY, JSON.stringify([...collapsed]));
  } catch {
    /* ignore */
  }
}

interface MinimalAgentSessionNavProps {
  agents: OctopAgent[];
  activeId: string | null;
  activeAgentId: string | null;
  /** Live sessions for the currently active agent (keeps nav in sync). */
  activeSessions: Session[];
  onSelect: (sessionId: string, agentId: string) => void;
  onAgentSelect: (agentId: string) => void;
  /** Start a fresh (unsaved) chat with the given expert. */
  onNewChat: (agentId: string) => void;
  onDeleteActive: (
    id: string,
    compact: boolean,
  ) => void | Promise<boolean | null | void>;
  onRenameActive: (id: string, name: string) => void;
  onPinActive: (id: string, pinned: boolean) => void;
  onFork: (id: string, agentId?: string | null) => void;
  onShare?: (id: string, agentId?: string | null) => void;
  /** Reload the open expert's session list in the chat page store. */
  onRefreshSessions?: () => void | Promise<unknown>;
  activeForkDisabled?: boolean;
  activeForkDisabledHint?: string;
}

const PreviewSessionRow = memo(function PreviewSessionRow({
  session,
  isActive,
  workStatus,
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
}: {
  session: Session;
  isActive: boolean;
  workStatus: SessionWorkStatus;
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
}) {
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
      className={cn(
        MINIMAL_ROW_CLASS,
        isActive && MINIMAL_ROW_ACTIVE_CLASS,
      )}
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
          className="m-0 min-w-0 flex-1 border-0 border-b border-primary bg-transparent px-0.5 py-0 text-[13px] leading-[1.3] font-medium text-foreground outline-none selection:bg-[color-mix(in_srgb,var(--primary)_20%,transparent)]"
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
          <span className="absolute top-1/2 -left-5 inline-flex size-[14px] shrink-0 -translate-y-1/2 items-center justify-center">
            <SessionWorkStatusIcon status={workStatus} />
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              className={cn(
                "min-w-0 flex-[0_1_auto] overflow-hidden text-ellipsis whitespace-nowrap text-[13px] leading-[1.3] font-normal text-inherit",
                isActive && "font-medium text-sidebar-accent-foreground",
              )}
            >
              {session.name}
            </span>
            <SessionShareMark
              contributed={session.contributed}
              owned={session.owned}
            />
          </span>
          {session.pinned ? (
            <span
              className="inline-flex shrink-0 items-center justify-center text-muted-foreground opacity-70"
              title={t("chat.unpin")}
            >
              <Pin size={12} strokeWidth={2} />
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
                className={cn(
                  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground opacity-0 transition-[opacity,background,color] duration-150 hover:bg-black/[0.06] hover:text-muted-foreground group-hover/session-row:opacity-100",
                  isActive && "opacity-100",
                )}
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

export default function MinimalAgentSessionNav({
  agents,
  activeId,
  activeAgentId,
  activeSessions,
  onSelect,
  onAgentSelect,
  onNewChat,
  onDeleteActive,
  onRenameActive,
  onPinActive,
  onFork,
  onShare,
  onRefreshSessions,
  activeForkDisabled,
  activeForkDisabledHint,
}: MinimalAgentSessionNavProps) {
  const { t } = useTranslation();
  const [byAgent, setByAgent] = useState<Record<string, Session[]>>({});
  const [hasMoreByAgent, setHasMoreByAgent] = useState<Record<string, boolean>>(
    {},
  );
  const [loadingMoreByAgent, setLoadingMoreByAgent] = useState<
    Record<string, boolean>
  >({});
  const limitsRef = useRef<Record<string, number>>({});
  const requestedLimitsRef = useRef<Record<string, number>>({});
  const requestIdsRef = useRef<Record<string, number>>({});
  const loadingMoreRef = useRef<Set<string>>(new Set());
  const rosterRef = useRef("");
  const liveWorkingIds = useSessionWorkIds();
  const [loading, setLoading] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() =>
    loadCollapsedFolders(),
  );
  const agentKey = useMemo(
    () =>
      [...agents]
        .map((a) => a.agent_id)
        .sort()
        .join(","),
    [agents],
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  // The editor pulls PDF, JSZip, and the skill catalog. Load it on first edit
  // and keep it mounted so the drawer can animate closed.
  const editDrawerMounted = useRef(false);
  if (editAgent) editDrawerMounted.current = true;
  const [showingHidden, setShowingHidden] = useState(false);
  const [navScope, setNavScope] = useState<ChatNavScope>(() =>
    initialChatNavScope(
      agents.find((agent) => agent.agent_id === activeAgentId),
    ),
  );
  const { pinnedIds, isPinned, togglePin } = usePinnedExperts();
  const { mode: sortMode, setMode: setSortMode } = useExpertSort();
  const navCreate = useChatNavDrawers();
  const { filterVisible, pickHidden, hide, unhide, canHide } =
    useHiddenSharedExperts();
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
  const searching = searchQuery.trim().length > 0;
  const catalog = useExpertSessionCatalog(sortedAgents, searching);
  const visibleAgents = useMemo(() => {
    if (!searching) return sortedAgents;
    return sortedAgents.filter((agent) => {
      const own =
        agent.agent_id === activeAgentId && activeSessions.length > 0
          ? activeSessions
          : catalog.byAgent[agent.agent_id] ?? byAgent[agent.agent_id] ?? [];
      return expertVisibleInNavSearch(
        agent.name,
        own.map((session) => session.name),
        searchQuery,
      );
    });
  }, [
    activeAgentId,
    activeSessions,
    byAgent,
    catalog.byAgent,
    searchQuery,
    searching,
    sortedAgents,
  ]);
  const listedHiddenAgents = useMemo(() => {
    if (!showingHidden) return [];
    const shown = new Set(visibleAgents.map((agent) => agent.agent_id));
    return hiddenAgents.filter((agent) => {
      if (shown.has(agent.agent_id)) return false;
      if (!searching) return true;
      return matchesNavQuery(agent.name, searchQuery);
    });
  }, [hiddenAgents, searchQuery, searching, showingHidden, visibleAgents]);
  const navBlocks = useMemo(() => {
    const blocks: Array<
      | { kind: "agent"; agent: OctopAgent; key: string }
      | { kind: "toggle"; key: string }
    > = visibleAgents.map((agent) => ({
      kind: "agent",
      agent,
      key: agent.agent_id,
    }));
    if (hiddenAgents.length === 0) return blocks;
    blocks.push({ kind: "toggle", key: "hidden-toggle" });
    if (showingHidden) {
      for (const agent of listedHiddenAgents) {
        blocks.push({
          kind: "agent",
          agent,
          key: `hidden-${agent.agent_id}`,
        });
      }
    }
    return blocks;
  }, [hiddenAgents.length, listedHiddenAgents, showingHidden, visibleAgents]);

  // Ensure the active expert folder stays open.
  useEffect(() => {
    if (!activeAgentId) return;
    setCollapsedFolders((prev) => {
      if (!prev.has(activeAgentId)) return prev;
      const next = new Set(prev);
      next.delete(activeAgentId);
      saveCollapsedFolders(next);
      return next;
    });
  }, [activeAgentId]);

  const toggleFolder = useCallback((agentId: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(agentId)) next.delete(agentId);
      else next.add(agentId);
      saveCollapsedFolders(next);
      return next;
    });
  }, []);

  const openFolderAndSelect = useCallback(
    (agentId: string) => {
      setCollapsedFolders((prev) => {
        if (!prev.has(agentId)) return prev;
        const next = new Set(prev);
        next.delete(agentId);
        saveCollapsedFolders(next);
        return next;
      });
      onAgentSelect(agentId);
    },
    [onAgentSelect],
  );

  const applyPreview = useCallback(
    (
      agentId: string,
      page: { sessions: Session[]; hasMore: boolean },
      limit: number,
    ) => {
      limitsRef.current[agentId] = limit;
      setByAgent((prev) => ({ ...prev, [agentId]: page.sessions }));
      setHasMoreByAgent((prev) => ({ ...prev, [agentId]: page.hasMore }));
    },
    [],
  );

  const refreshAgentPreview = useCallback(
    async (agentId: string, limit?: number) => {
      if (!agentId) return;
      const pageSize =
        limit ??
        requestedLimitsRef.current[agentId] ??
        storedPreviewLimit(limitsRef.current, agentId);
      const requestId = (requestIdsRef.current[agentId] ?? 0) + 1;
      requestIdsRef.current[agentId] = requestId;
      try {
        const page = await fetchAgentPreview(agentId, pageSize);
        if (requestIdsRef.current[agentId] !== requestId) return;
        if (!rosterRef.current.split(",").includes(agentId)) return;
        applyPreview(agentId, page, pageSize);
      } catch {
        /* keep the previous page; the expand button stays clickable */
      }
    },
    [applyPreview],
  );

  const [refreshingSessions, setRefreshingSessions] = useState(false);
  const refreshSessions = useCallback(async () => {
    const ids = rosterRef.current.split(",").filter(Boolean);
    setRefreshingSessions(true);
    try {
      await Promise.all([
        ...ids.map((id) => refreshAgentPreview(id)),
        onRefreshSessions?.(),
        catalog.reload(),
      ]);
    } finally {
      setRefreshingSessions(false);
    }
  }, [catalog.reload, onRefreshSessions, refreshAgentPreview]);

  const loadMore = useCallback(
    async (agentId: string) => {
      if (loadingMoreRef.current.has(agentId)) return;
      loadingMoreRef.current.add(agentId);
      const limit =
        storedPreviewLimit(limitsRef.current, agentId) +
        MINIMAL_AGENT_SESSION_PREVIEW;
      requestedLimitsRef.current[agentId] = limit;
      setLoadingMoreByAgent((prev) => ({ ...prev, [agentId]: true }));
      try {
        await refreshAgentPreview(agentId, limit);
      } finally {
        delete requestedLimitsRef.current[agentId];
        loadingMoreRef.current.delete(agentId);
        setLoadingMoreByAgent((prev) => ({ ...prev, [agentId]: false }));
      }
    },
    [refreshAgentPreview],
  );

  // Fetch preview threads for every expert (independent of classic session store).
  // Keep each expert's already-expanded page size across roster refreshes.
  useEffect(() => {
    rosterRef.current = agentKey;
    if (!agentKey) {
      setByAgent({});
      setHasMoreByAgent({});
      setLoading(false);
      return;
    }
    const ids = new Set(agentKey.split(",").filter(Boolean));
    setByAgent((prev) => {
      if (Object.keys(prev).every((id) => ids.has(id))) return prev;
      const next: Record<string, Session[]> = {};
      for (const id of ids) {
        if (prev[id]) next[id] = prev[id];
      }
      return next;
    });
    setHasMoreByAgent((prev) => {
      if (Object.keys(prev).every((id) => ids.has(id))) return prev;
      const next: Record<string, boolean> = {};
      for (const id of ids) {
        if (id in prev) next[id] = prev[id];
      }
      return next;
    });
    let cancelled = false;
    setLoading(true);
    void (async () => {
      await Promise.all([...ids].map((id) => refreshAgentPreview(id)));
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [agentKey, refreshAgentPreview]);

  // Keep the active expert aligned with the live session store.
  // Skip empty lists — a host that passes [] must not wipe fetched previews
  // when the user selects a session. Merge instead of replacing so an
  // expanded page is not clipped back to the live first page.
  useEffect(() => {
    if (!activeAgentId || activeSessions.length === 0) return;
    const agentId = activeAgentId;
    setByAgent((prev) => {
      const limit = storedPreviewLimit(limitsRef.current, agentId);
      const merged = new Map(
        (prev[agentId] ?? []).map((session) => [session.id, session]),
      );
      for (const session of activeSessions) merged.set(session.id, session);
      return {
        ...prev,
        [agentId]: sortSessions([...merged.values()]).slice(0, limit),
      };
    });
  }, [activeAgentId, activeSessions]);

  useEffect(() => {
    return onSessionEvent((event) => {
      if (event.kind === "sessionDeleted") {
        const { sessionId } = event;
        setByAgent((prev) => {
          const next: Record<string, Session[]> = {};
          for (const [aid, list] of Object.entries(prev)) {
            next[aid] = list.filter((s) => s.id !== sessionId);
          }
          return next;
        });
        return;
      }
      if (event.kind === "turnSettled") {
        setByAgent((prev) => {
          let changed = false;
          const next: Record<string, Session[]> = {};
          for (const [aid, list] of Object.entries(prev)) {
            let listChanged = false;
            const updated = list.map((session) => {
              if (
                session.id !== event.sessionId ||
                (!session.turnActive && !event.lastTurn)
              ) {
                return session;
              }
              listChanged = true;
              return {
                ...session,
                turnActive: false,
                lastTurn: event.lastTurn ?? session.lastTurn,
              };
            });
            if (listChanged) {
              changed = true;
              next[aid] = updated;
            } else {
              next[aid] = list;
            }
          }
          return changed ? next : prev;
        });
        if (event.agentId) {
          catalog.patch(event.agentId, (prev) =>
            prev.map((session) =>
              session.id !== event.sessionId ||
              (!session.turnActive && !event.lastTurn)
                ? session
                : {
                    ...session,
                    turnActive: false,
                    lastTurn: event.lastTurn ?? session.lastTurn,
                  },
            ),
          );
        }
        return;
      }
      const target = event.agentId || activeAgentId;
      if (target) void refreshAgentPreview(target);
    });
  }, [activeAgentId, catalog.patch, refreshAgentPreview]);

  const patchLocal = useCallback(
    (agentId: string, updater: (prev: Session[]) => Session[]) => {
      setByAgent((prev) => ({
        ...prev,
        [agentId]: sortSessions(updater(prev[agentId] ?? [])).slice(
          0,
          storedPreviewLimit(limitsRef.current, agentId),
        ),
      }));
      catalog.patch(agentId, updater);
    },
    [catalog.patch],
  );

  const handleDelete = useCallback(
    async (agentId: string, sessionId: string, compact: boolean) => {
      if (agentId === activeAgentId) {
        const deleted = await onDeleteActive(sessionId, compact);
        if (deleted !== true) return deleted;
        patchLocal(agentId, (prev) => prev.filter((s) => s.id !== sessionId));
        return true;
      }
      const deleted = await deleteConversation(agentId, sessionId, compact, t);
      if (deleted !== true) return deleted;
      patchLocal(agentId, (prev) => prev.filter((s) => s.id !== sessionId));
      return true;
    },
    [activeAgentId, onDeleteActive, patchLocal, t],
  );

  const handleRename = useCallback(
    (agentId: string, sessionId: string, name: string) => {
      const next = formatThreadTitle(name) || name.trim();
      if (!next) return;
      if (agentId === activeAgentId) {
        onRenameActive(sessionId, next);
      } else {
        void octopThreadsApi.rename(agentId, sessionId, next).catch(() => {});
      }
      patchLocal(agentId, (prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, name: next } : s)),
      );
    },
    [activeAgentId, onRenameActive, patchLocal],
  );

  const handlePin = useCallback(
    (agentId: string, sessionId: string, pinned: boolean) => {
      if (agentId === activeAgentId) {
        onPinActive(sessionId, pinned);
      } else {
        void octopThreadsApi
          .patch(agentId, sessionId, { pinned })
          .catch(() => {});
      }
      patchLocal(agentId, (prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, pinned } : s)),
      );
    },
    [activeAgentId, onPinActive, patchLocal],
  );

  const handleContribute = useCallback(
    (agentId: string, sessionId: string, contributed: boolean) => {
      void saveSessionShared(
        agentId,
        sessionId,
        contributed,
        () => {
          patchLocal(agentId, (prev) =>
            prev.map((session) =>
              session.id === sessionId ? { ...session, contributed } : session,
            ),
          );
        },
        t("chat.shareFailed", "没能改共享状态，请再试一次"),
      );
    },
    [patchLocal, t],
  );

  return (
    <div className="box-border flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto px-1.5 pt-0.5 pb-2.5">
      {editDrawerMounted.current ? (
        <Suspense fallback={null}>
          <ChatEditExpertDrawer
            agent={editAgent}
            onClose={() => setEditAgent(null)}
          />
        </Suspense>
      ) : null}
      <div className="relative mx-1 mt-0 mb-2 shrink-0">
        <Search
          size={14}
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
          strokeWidth={2}
        />
        <input
          type="search"
          className="box-border h-8 w-full rounded-[9px] border border-input bg-card pr-2.5 pl-8 text-[13px] text-foreground shadow-[var(--shadow-surface)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--faint)] focus:border-[var(--border-strong)] focus:ring-[3px] focus:ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)]"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t("chat.searchSessions", "搜索会话")}
          aria-label={t("chat.searchSessions", "搜索会话")}
        />
      </div>
      <div className="mx-1 mt-0 mb-2 flex shrink-0 items-center gap-1.5">
        <ChatNavScopeTabs value={navScope} onChange={setNavScope} />
      </div>
      <div className="mx-1 mt-0 mb-2 flex shrink-0 items-center gap-1.5">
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
      {visibleAgents.length === 0 &&
      (searching || loading || hiddenAgents.length === 0) ? (
        searching ? (
          <div className={MINIMAL_EMPTY_CLASS}>
            {catalog.loading
              ? t("common.loading")
              : t("chat.noSearchResults", "没有匹配的会话")}
          </div>
        ) : (
          <ChatNavScopeEmpty
            scope={navScope}
            onCreate={() => navCreate.open(navScope)}
          />
        )
      ) : null}
      {navBlocks.map((block) => {
        if (block.kind === "toggle") {
          return (
            <HiddenExpertsToggle
              key={block.key}
              expanded={showingHidden}
              count={hiddenAgents.length}
              onToggle={() => setShowingHidden((open) => !open)}
            />
          );
        }
        const agent = block.agent;
        const preview = byAgent[agent.agent_id] ?? [];
        const catalogList = catalog.byAgent[agent.agent_id] ?? [];
        const live =
          agent.agent_id === activeAgentId && activeSessions.length > 0
            ? activeSessions
            : null;
        const source = searching
          ? live && live.length >= catalogList.length
            ? live
            : catalogList.length > 0
            ? catalogList
            : preview
          : preview;
        const list = searching
          ? source.filter((session) =>
              matchesNavQuery(session.name, searchQuery),
            )
          : source;
        const ready = isAgentChatReady(agent.state);
        const expanded = searching
          ? list.length > 0
          : !collapsedFolders.has(agent.agent_id);

        return (
          <section key={block.key} className="mb-0.5">
            <div className="group/minimal-header flex min-h-[30px] w-full items-center gap-1.5 rounded-[6px] pl-2 transition-[background] duration-150 hover:bg-accent">
              <span className="size-[22px] shrink-0">
                <button
                  type="button"
                  className="inline-flex size-[22px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground hover:text-muted-foreground"
                  aria-expanded={expanded}
                  aria-label={
                    expanded ? t("nav.collapseSidebar") : t("nav.expandSidebar")
                  }
                  onClick={() => toggleFolder(agent.agent_id)}
                >
                  <ChevronRight
                    size={14}
                    strokeWidth={2}
                    className={cn(
                      "transition-transform duration-150 ease-[ease]",
                      expanded && "rotate-90",
                    )}
                    aria-hidden
                  />
                </button>
              </span>
              <button
                type="button"
                className="flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent py-0 pr-0.5 pl-0 text-left text-muted-foreground"
                onClick={() => openFolderAndSelect(agent.agent_id)}
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <ExpertNameLabel
                    name={agent.name}
                    className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[14px] leading-[1.3] font-normal text-muted-foreground"
                  />
                  <ExpertOwnerShareFlag agent={agent} />
                  <ExpertPinMark pinned={isPinned(agent.agent_id)} />
                  <TeamChatBadge agent={agent} compact />
                  <RemoteExpertHint agent={agent} compact />
                </span>
              </button>
              <AgentUnreadBadge
                count={agent.unread_count ?? 0}
                onOpen={() => {
                  void openAgentUnread(agent.agent_id, list, onSelect);
                }}
              />
              <ExpertNavActions
                variant="minimal"
                pinned={isPinned(agent.agent_id)}
                onTogglePin={() => togglePin(agent.agent_id)}
                onNewChat={() => onNewChat(agent.agent_id)}
                onEdit={
                  canEditExpertFromChat(agent)
                    ? () => setEditAgent(agent)
                    : undefined
                }
                editingTeam={isTeamAgent(agent)}
                onHide={
                  canHide(agent) &&
                  !hiddenAgents.some((row) => row.agent_id === agent.agent_id)
                    ? () => hide(agent.agent_id)
                    : undefined
                }
                onUnhide={
                  hiddenAgents.some((row) => row.agent_id === agent.agent_id)
                    ? () => unhide(agent.agent_id)
                    : undefined
                }
              />
            </div>

            {expanded ? (
              <div className="flex flex-col gap-0 pt-px pr-1 pb-1 pl-[26px]">
                {!ready ? (
                  <div className={MINIMAL_EMPTY_CLASS}>
                    {t("chat.agentNotRunningHint")}
                  </div>
                ) : loading && list.length === 0 ? (
                  <div className={MINIMAL_EMPTY_CLASS}>
                    {t("common.loading")}
                  </div>
                ) : list.length === 0 ? (
                  <div className={MINIMAL_EMPTY_CLASS}>
                    {t("chat.noSessionsYet", "直接发消息即可开始对话")}
                  </div>
                ) : (
                  <>
                    {list.map((session) => (
                      <PreviewSessionRow
                        key={session.id}
                        session={session}
                        isActive={session.id === activeId}
                        workStatus={resolveSessionWorkStatus(
                          session,
                          liveWorkingIds,
                        )}
                        onSelect={(id) => onSelect(id, agent.agent_id)}
                        onDelete={(id, compact) =>
                          handleDelete(agent.agent_id, id, compact)
                        }
                        onRename={(id, name) =>
                          handleRename(agent.agent_id, id, name)
                        }
                        onPin={(id, pinned) =>
                          handlePin(agent.agent_id, id, pinned)
                        }
                        onContribute={(id, contributed) =>
                          handleContribute(agent.agent_id, id, contributed)
                        }
                        shareable={Boolean(agent.is_shared)}
                        onShare={
                          onShare
                            ? (id) => onShare(id, agent.agent_id)
                            : undefined
                        }
                        onFork={(id) => onFork(id, agent.agent_id)}
                        forkDisabled={
                          session.id === activeId
                            ? activeForkDisabled
                            : undefined
                        }
                        forkDisabledHint={
                          session.id === activeId
                            ? activeForkDisabledHint
                            : undefined
                        }
                      />
                    ))}
                    {!searching && hasMoreByAgent[agent.agent_id] ? (
                      <button
                        type="button"
                        className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-[10px] border-0 bg-transparent px-2.5 py-[7px] text-[12px] leading-[1.3] font-normal text-muted-foreground transition-[background,color] duration-150 hover:enabled:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] hover:enabled:text-muted-foreground disabled:cursor-default disabled:opacity-70"
                        onClick={() => void loadMore(agent.agent_id)}
                        disabled={loadingMoreByAgent[agent.agent_id]}
                      >
                        {loadingMoreByAgent[agent.agent_id]
                          ? t("common.loading")
                          : t("chat.expandMore", "展开更多")}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
