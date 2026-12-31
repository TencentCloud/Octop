import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Dropdown, Switch, Button, cn, type MenuProps } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  MoreVertical,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  GitFork,
  Link2,
  Share2,
} from "lucide-react";
import { confirmDeleteConversation } from "../utils/deleteConversation";
import type { Session } from "../hooks/useSessions";
import SessionChannelIcon from "./SessionChannelIcon";
import SessionShareMark from "./SessionShareMark";
import TeamChatBadge from "./TeamChatBadge";
import RemoteExpertHint from "./RemoteExpertHint";
import { isImeComposing } from "@/utils/ime";
import { useCollapseThinking } from "../hooks/useCollapseThinking";

const TITLE_ACTION_BTN_CLASS =
  "static size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground";
const INLINE_TITLE_ACTION_BTN_CLASS =
  "static size-6 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground";

interface ChatTitleBarProps {
  session: Session;
  title: string;
  onRename: (id: string, name: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onFork: (id: string) => void;
  onDelete: (
    id: string,
    compact: boolean,
  ) => void | Promise<boolean | null | void>;
  /** Owner-only. Opens the read-only share-link dialog. */
  onShare?: () => void;
  /** Owner-only, when the expert can be shared with other users. */
  onContribute?: (contributed: boolean) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  isTeam?: boolean;
  agent?: {
    bridge?: boolean | null;
    bridge_connection_name?: string | null;
    bridge_connection_icon?: string | null;
  } | null;
  /** Top-right control, usually the side-panel toggle. */
  sideSlot?: ReactNode;
  /** Render only the inline title + actions cluster without outer bar chrome. */
  inline?: boolean;
}

export function ChatSidePanelToggle({
  open,
  disabled = false,
  disabledHint,
  onToggle,
}: {
  open: boolean;
  disabled?: boolean;
  disabledHint?: string;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const label = open
    ? t("chat.closeSidePanel", "收起侧栏")
    : t("chat.openSidePanel", "展开侧栏");

  return (
    <span
      className="chat-side-toggle-wrap ms-auto me-[max(0px,calc(var(--window-controls-inset-end,0px)-12px))] inline-flex shrink-0"
      title={disabled ? disabledHint : label}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={onToggle}
        disabled={disabled}
        aria-label={label}
        aria-expanded={open}
      >
        {open ? (
          <PanelRightClose className="size-4 stroke-2" aria-hidden />
        ) : (
          <PanelRightOpen className="size-4 stroke-2" aria-hidden />
        )}
      </Button>
    </span>
  );
}

export default function ChatTitleBar({
  session,
  title,
  onRename,
  onPin,
  onFork,
  onDelete,
  onShare,
  onContribute,
  forkDisabled,
  forkDisabledHint,
  isTeam = false,
  agent = null,
  sideSlot = null,
  inline = false,
}: ChatTitleBarProps) {
  const { t } = useTranslation();
  const [collapseThinking, setCollapseThinking] = useCollapseThinking(isTeam);
  const [isEditing, setIsEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [editValue, setEditValue] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEditing) setEditValue(title);
  }, [title, isEditing]);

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
      setEditValue(title);
    }
    setIsEditing(false);
  }, [editValue, session.id, session.name, onRename, title]);

  const owned = session.owned !== false;
  const canShare = Boolean(onShare) && owned;
  const canContribute = Boolean(onContribute) && owned;
  const menuItems: MenuProps["items"] = useMemo(
    () => [
      {
        key: "collapse-thinking",
        label: t("chat.collapseThinking"),
        title: t("chat.collapseThinkingHint"),
        icon: (
          <Switch
            size="small"
            checked={collapseThinking}
            tabIndex={-1}
            aria-label={t("chat.collapseThinking")}
          />
        ),
        onClick: () => setCollapseThinking(!collapseThinking),
      },
      { type: "divider" },
      ...(canShare
        ? [
            {
              key: "share",
              label: t("chat.publicShare.action", "分享链接"),
              icon: <Link2 size={14} />,
              onClick: () => onShare?.(),
            },
          ]
        : []),
      ...(canContribute
        ? [
            {
              key: "contribute",
              label: session.contributed
                ? t("chat.uncontribute", "取消共享")
                : t("chat.contribute", "共享会话"),
              icon: <Share2 size={14} />,
              onClick: () => onContribute?.(!session.contributed),
            },
          ]
        : []),
      {
        key: "pin",
        label: session.pinned
          ? t("chat.unpin", "取消置顶")
          : t("chat.pin", "置顶"),
        icon: session.pinned ? <PinOff size={14} /> : <Pin size={14} />,
        onClick: () => onPin(session.id, !session.pinned),
      },
      {
        key: "fork",
        label: t("chat.fork", "分叉"),
        icon: <GitFork size={14} />,
        disabled: forkDisabled,
        title: forkDisabled && forkDisabledHint ? forkDisabledHint : undefined,
        onClick: () => onFork(session.id),
      },
      {
        key: "rename",
        label: t("common.rename"),
        icon: <Pencil size={14} />,
        onClick: () => setIsEditing(true),
      },
      {
        key: "delete",
        label: t("common.delete"),
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => {
          confirmDeleteConversation(t, (compact) =>
            onDelete(session.id, compact),
          );
        },
      },
    ],
    [
      collapseThinking,
      setCollapseThinking,
      session.id,
      session.pinned,
      onPin,
      onFork,
      onDelete,
      canShare,
      onShare,
      canContribute,
      onContribute,
      session.contributed,
      forkDisabled,
      forkDisabledHint,
      t,
    ],
  );

  const actionBtnClass = inline
    ? INLINE_TITLE_ACTION_BTN_CLASS
    : TITLE_ACTION_BTN_CLASS;

  const titleLeft = (
    <div
      data-slot="chat-title-left"
      className={cn(
        "group/title-left box-border flex min-w-0 flex-1 items-center justify-start",
        inline ? "gap-1.5 pe-13" : "gap-2 pe-15",
      )}
    >
      <span
        data-slot="chat-title-channel"
        className={cn(
          "inline-flex shrink-0 items-center justify-center text-muted-foreground",
          inline ? "size-3.5" : "size-7",
        )}
      >
        <SessionChannelIcon
          channelType={session.channelType}
          size={inline ? 14 : 16}
          className={cn("shrink-0", inline ? "size-3.5" : "size-4 stroke-2")}
        />
      </span>
      <div
        data-slot="chat-title-cluster"
        className="relative flex min-w-0 max-w-full flex-[0_1_auto] items-center"
      >
        {isEditing ? (
          <input
            ref={inputRef}
            className={cn(
              "w-[min(420px,100%)] min-w-0 rounded-[6px] border border-input bg-background py-0 text-left font-medium text-foreground outline-none focus:border-ring focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_25%,transparent)]",
              inline ? "h-7 px-2 text-[13px]" : "h-7.5 px-2.5 text-[14px]",
            )}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") commitEdit();
              if (e.key === "Escape") {
                setEditValue(title);
                setIsEditing(false);
              }
            }}
          />
        ) : (
          <div className="flex min-w-0 max-w-full flex-[0_1_auto] items-center gap-1 overflow-hidden">
            <h1
              className={cn(
                "m-0 min-w-0 flex-[0_1_auto] overflow-hidden text-left leading-[1.3] font-medium tracking-normal text-ellipsis whitespace-nowrap text-foreground",
                inline ? "text-[13px]" : "text-[14px]",
              )}
              title={title}
            >
              {title}
            </h1>
            <SessionShareMark
              contributed={session.contributed}
              owned={session.owned}
            />
            <TeamChatBadge show={isTeam} />
            <RemoteExpertHint agent={agent} />
            {session.pinned ? (
              <Pin
                size={13}
                strokeWidth={2}
                className="shrink-0 text-muted-foreground"
                aria-hidden
              />
            ) : null}
          </div>
        )}
        <div
          data-slot="chat-title-actions"
          className={cn(
            "pointer-events-none absolute inset-s-full top-1/2 flex shrink-0 -translate-y-1/2 items-center opacity-0 transition-opacity duration-150 ease-[ease] group-hover/title-left:pointer-events-auto group-hover/title-left:opacity-100 group-focus-within/title-left:pointer-events-auto group-focus-within/title-left:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
            inline ? "gap-0.5 ps-0.5" : "gap-1 ps-1",
            (isEditing || moreOpen) && "pointer-events-auto opacity-100",
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={actionBtnClass}
            onClick={() => setIsEditing(true)}
            onPointerDown={(event) => {
              // 避免失焦解除禁用后，同一次点击又重新打开编辑。
              if (isEditing) event.preventDefault();
            }}
            disabled={isEditing}
            aria-label={t("common.edit")}
            title={t("common.edit")}
          >
            <Pencil
              className={inline ? "size-3.5" : "size-4 stroke-2"}
              aria-hidden
            />
          </Button>
          <Dropdown
            menu={{ items: menuItems }}
            trigger={["click"]}
            placement="bottomRight"
            open={moreOpen}
            onOpenChange={setMoreOpen}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={actionBtnClass}
              aria-label={t("common.more", "更多")}
            >
              <MoreVertical
                className={inline ? "size-3.5" : "size-4 stroke-2"}
                aria-hidden
              />
            </Button>
          </Dropdown>
        </div>
      </div>
    </div>
  );

  if (inline) {
    return titleLeft;
  }

  return (
    <div
      data-slot="chat-title-bar"
      className="chat-title-bar relative z-2 box-border flex h-13 max-h-13 min-h-13 flex-[0_0_52px] items-center gap-2 overflow-visible border-b-0 bg-background px-3 py-0 text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border after:content-['']"
    >
      {titleLeft}
      {sideSlot}
    </div>
  );
}
