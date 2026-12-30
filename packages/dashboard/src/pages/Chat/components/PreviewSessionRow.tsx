import { memo, useCallback, useEffect, useRef, useState } from "react";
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
import { confirmDeleteConversation } from "../utils/deleteConversation";
import { isImeComposing } from "@/utils/ime";
import { type Session } from "../hooks/useSessions";
import { type SessionWorkStatus } from "../utils/sessionWorkStatus";
import type { SessionSelection } from "./SessionBatchSelection";
import SessionShareMark from "./SessionShareMark";
import SessionWorkStatusIcon from "./SessionWorkStatusIcon";

const MINIMAL_ROW_CLASS =
  "group/session-row relative flex min-h-7.5 cursor-pointer items-center gap-1.5 rounded-[6px] border border-transparent py-1.25 pr-2 pl-2 text-muted-foreground transition-[background,color] duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

const MINIMAL_ROW_ACTIVE_CLASS =
  "border-transparent bg-sidebar-accent text-sidebar-accent-foreground shadow-none hover:bg-sidebar-accent hover:shadow-none";

export const PreviewSessionRow = memo(function PreviewSessionRow({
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
  selection,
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
  selection?: SessionSelection;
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
      className={cn(MINIMAL_ROW_CLASS, isActive && MINIMAL_ROW_ACTIVE_CLASS)}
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
      {isEditing && !selection ? (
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
          <span className="absolute top-1/2 -left-5 inline-flex size-3.5 shrink-0 -translate-y-1/2 items-center justify-center">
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
          {!selection && menuItems && menuItems.length > 0 ? (
            <Dropdown
              menu={{ items: menuItems }}
              trigger={["click"]}
              placement="bottomRight"
            >
              <button
                type="button"
                className={cn(
                  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground opacity-0 transition-[opacity,background,color] duration-150 hover:bg-black/6 hover:text-muted-foreground group-hover/session-row:opacity-100",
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
