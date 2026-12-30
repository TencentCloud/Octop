import { memo, useCallback, useMemo, useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox, Dropdown, cn, type MenuProps } from "@octop/ui";
import {
  GitFork,
  Link2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Share2,
  Trash2,
} from "lucide-react";
import { type Session } from "../hooks/useSessions";
import type { OctopAgent } from "@/context/AgentContext";
import { isAgentChatReady } from "@/utils/agentError";
import { confirmDeleteConversation } from "../utils/deleteConversation";
import { isImeComposing } from "@/utils/ime";
import { ExpertIcon } from "@/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../../Experts/components/ManagedAvatarMark";
import SessionBatchSelection, {
  type BatchDeleteSessions,
  type SessionSelection,
} from "./SessionBatchSelection";
import SessionChannelIcon from "./SessionChannelIcon";
import SessionShareMark from "./SessionShareMark";
import SessionWorkStatusIcon from "./SessionWorkStatusIcon";
import SharedExpertHint, { ExpertOwnerShareFlag } from "./SharedExpertHint";
import RemoteExpertHint from "./RemoteExpertHint";
import TeamChatBadge from "./TeamChatBadge";
import { isTeamAgent } from "@/utils/teamAgent";
import AgentUnreadBadge from "./AgentUnreadBadge";
import ExpertNameLabel from "./ExpertNameLabel";
import ExpertNavActions, { ExpertPinMark } from "./ExpertNavActions";
import {
  resolveSessionWorkStatus,
  type SessionWorkStatus,
} from "../utils/sessionWorkStatus";
import { openAgentUnread } from "../utils/openUnreadSession";

const SESSION_ROW_CLASS =
  "group/session-row flex min-h-0 min-w-0 cursor-pointer items-center gap-2 rounded-[10px] border-0 bg-transparent px-2.5 py-1.75 text-[13px] text-muted-foreground outline-none transition-[background-color,color] duration-150 hover:bg-foreground/4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-1";

const SESSION_ROW_ACTIVE_CLASS =
  "bg-background text-foreground hover:bg-background";

const SESSION_NAME_INPUT_CLASS =
  "m-0 min-w-0 flex-1 border-0 border-b border-(--focus-accent) bg-transparent px-0.5 py-0 text-[13px] leading-[1.3] font-medium text-foreground outline-none selection:bg-[color-mix(in_srgb,var(--focus-accent)_20%,transparent)]";

const SESSION_ROW_MORE_CLASS =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground/70 opacity-0 transition-[opacity,background-color,color] duration-150 group-hover/session-row:opacity-100 focus-visible:opacity-100 hover:bg-foreground/6 hover:text-foreground";

export const SESSION_EMPTY_MSG_CLASS =
  "px-0.5 pt-1 pb-0.5 text-xs leading-[1.4] text-muted-foreground/75";

const AGENT_NAME_CLUSTER_CLASS = "flex min-w-0 flex-1 items-center gap-1.5";

const SESSION_LOAD_MORE_CLASS =
  "flex w-full cursor-pointer items-center justify-center gap-1 rounded-[10px] border-0 bg-transparent px-2.5 py-1.75 text-xs leading-[1.3] font-normal text-muted-foreground/75 transition-colors duration-150 hover:enabled:bg-foreground/4 hover:enabled:text-foreground disabled:cursor-default disabled:opacity-70";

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
      className={cn(SESSION_ROW_CLASS, isActive && SESSION_ROW_ACTIVE_CLASS)}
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
          className="data-disabled:cursor-not-allowed data-disabled:opacity-40"
          aria-label={t("chat.selectSession", { name: session.name })}
          checked={selection.selectedIds.has(session.id)}
          disabled={
            selection.disabled || !selection.selectableIds.has(session.id)
          }
          onClick={(e) => e.stopPropagation()}
          onChange={() => selection.toggle(session.id)}
        />
      ) : null}
      <span className="inline-flex size-3 shrink-0 items-center justify-center">
        {workStatus !== "idle" ? (
          <SessionWorkStatusIcon status={workStatus} />
        ) : (
          <SessionChannelIcon
            channelType={session.channelType}
            size={12}
            className={cn(
              "shrink-0",
              isActive ? "text-muted-foreground opacity-70" : "opacity-55",
            )}
          />
        )}
      </span>
      {isEditing && !selection ? (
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
            {session.lastTurn &&
              !session.turnActive &&
              ["failed", "limit_reached"].includes(session.lastTurn.status) && (
                <span className="me-1 flex-none text-[11px] text-[var(--ant-color-warning-text,#ad6800)]">
                  {t("chat.turn." + session.lastTurn.status)}
                </span>
              )}
            <span className="min-w-0 flex-[0_1_auto] overflow-hidden text-ellipsis whitespace-nowrap leading-[1.3] font-normal">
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
          {!selection && menuItems && menuItems.length > 0 ? (
            <Dropdown
              menu={{ items: menuItems }}
              trigger={["click"]}
              placement="bottomRight"
            >
              <button
                type="button"
                className={cn(
                  SESSION_ROW_MORE_CLASS,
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

export function ActiveAgentCard({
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
    <div
      data-active-agent-card="true"
      className="m-0 rounded-[8px] border-0 bg-foreground/4 px-1 py-2 shadow-none"
    >
      <div className="group/agent-profile group/agent-row flex items-start gap-2 px-2">
        <SharedExpertHint agent={agent}>
          <ManagedAvatarMark runner={managedRunnerId(agent)}>
            <div
              className={cn(
                "flex size-6.5 shrink-0 items-center justify-center overflow-hidden rounded-full shadow-none",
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
                size={agent.icon_url?.trim() ? 26 : 14}
              />
            </div>
          </ManagedAvatarMark>
        </SharedExpertHint>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <div className={AGENT_NAME_CLUSTER_CLASS}>
              <ExpertNameLabel
                name={agent.name}
                className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[14px] leading-5.5 font-medium text-foreground"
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
            <div className="mt-1 line-clamp-1 text-[13px] leading-5.25 font-normal text-foreground/30">
              {agent.description}
            </div>
          ) : (
            <div className="mt-1 text-[13px] leading-5.25 font-normal text-foreground/30">
              {t("chat.agentNoDescription", "暂无描述")}
            </div>
          )}
        </div>
      </div>

      {!sessionsEnabled || sessions.length !== 0 || showExpandMore ? (
        <div className="flex flex-col gap-0.5 px-0.5 pt-2 pb-0.5">
          {!sessionsEnabled ? (
            <div className={SESSION_EMPTY_MSG_CLASS}>
              {t("chat.agentNotRunningHint")}
            </div>
          ) : sessions.length === 0 ? null : filteredSessions.length === 0 ? (
            <div className={SESSION_EMPTY_MSG_CLASS}>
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
              className={SESSION_LOAD_MORE_CLASS}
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

export function InactiveAgentRow({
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
      className="group/agent-profile group/agent-row flex min-w-0 flex-none cursor-pointer items-start gap-2 rounded-[8px] border-0 bg-transparent px-3 py-2 text-left transition-colors duration-150 hover:bg-foreground/4 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-1"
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
              "flex size-6.5 shrink-0 items-center justify-center overflow-hidden rounded-full shadow-none",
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
              size={agent.icon_url?.trim() ? 26 : 14}
            />
          </div>
        </ManagedAvatarMark>
      </SharedExpertHint>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className={AGENT_NAME_CLUSTER_CLASS}>
            <ExpertNameLabel
              name={agent.name}
              className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[14px] leading-5.5 font-normal text-foreground"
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
        <div className="mt-1 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] leading-5.25 font-normal text-foreground/30">
          {agent.description || "—"}
        </div>
      </div>
    </div>
  );
}
