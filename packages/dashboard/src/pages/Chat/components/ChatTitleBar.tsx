import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Dropdown, Switch } from "@/ui";
import type { MenuProps } from "@/ui";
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
import { Button, cn } from "@octop/ui";
import { confirmDeleteConversation } from "../utils/deleteConversation";
import type { Session } from "../hooks/useSessions";
import SessionChannelIcon from "./SessionChannelIcon";
import SessionShareMark from "./SessionShareMark";
import TeamChatBadge from "./TeamChatBadge";
import RemoteExpertHint from "./RemoteExpertHint";
import { isImeComposing } from "../../../utils/ime";
import { useCollapseThinking } from "../hooks/useCollapseThinking";

const TITLE_ACTION_BTN_CLASS =
  "static size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground";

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

  return (
    <div
      data-slot="chat-title-bar"
      className="chat-title-bar relative z-[2] box-border flex h-[52px] max-h-[52px] min-h-[52px] flex-[0_0_52px] items-center gap-2 overflow-visible border-b-0 bg-background py-0 ps-[var(--chat-title-pad-x)] pe-[12px] text-foreground [--chat-title-pad-x:var(--chat-column-pad-x)] max-md:[--chat-title-pad-x:var(--chat-column-pad-x-narrow)] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border after:content-['']"
    >
      <div
        data-slot="chat-title-left"
        className="group/title-left box-border flex min-w-0 flex-1 items-center justify-start gap-2 pe-[60px]"
      >
        <span
          data-slot="chat-title-channel"
          className="inline-flex size-7 shrink-0 items-center justify-center text-muted-foreground"
        >
          <SessionChannelIcon
            channelType={session.channelType}
            size={16}
            className="size-4 shrink-0 stroke-2"
          />
        </span>
        <div
          data-slot="chat-title-cluster"
          className="relative flex min-w-0 max-w-full flex-[0_1_auto] items-center"
        >
          {isEditing ? (
            <input
              ref={inputRef}
              className="h-[30px] w-[min(420px,100%)] min-w-0 rounded-[6px] border border-input bg-background px-[10px] py-0 text-left text-[14px] font-medium text-foreground outline-none focus:border-ring focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_25%,transparent)]"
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
                className="m-0 min-w-0 flex-[0_1_auto] overflow-hidden text-left text-[14px] leading-[1.3] font-medium tracking-[-0.01em] text-ellipsis whitespace-nowrap text-foreground"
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
              "pointer-events-none absolute start-full top-1/2 flex shrink-0 -translate-y-1/2 items-center gap-1 ps-1 opacity-0 transition-opacity duration-150 ease-[ease] group-hover/title-left:pointer-events-auto group-hover/title-left:opacity-100 group-focus-within/title-left:pointer-events-auto group-focus-within/title-left:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
              (isEditing || moreOpen) && "pointer-events-auto opacity-100",
            )}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={TITLE_ACTION_BTN_CLASS}
              onClick={() => setIsEditing(true)}
              onPointerDown={(event) => {
                // 避免失焦解除禁用后，同一次点击又重新打开编辑。
                if (isEditing) event.preventDefault();
              }}
              disabled={isEditing}
              aria-label={t("common.edit")}
              title={t("common.edit")}
            >
              <Pencil className="size-4 stroke-2" aria-hidden />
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
                className={TITLE_ACTION_BTN_CLASS}
                aria-label={t("common.more", "更多")}
              >
                <MoreVertical className="size-4 stroke-2" aria-hidden />
              </Button>
            </Dropdown>
          </div>
        </div>
      </div>
      {sideSlot}
    </div>
  );
}
