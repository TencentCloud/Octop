import { useState } from "react";
import {
  Badge,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import {
  Loader2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { formatCompactRelativeAge } from "./relativeAge";

interface ProjectSidebarThreadRowProps {
  thread: WorkspaceThreadItem;
  active: boolean;
  expertName?: string | null;
  /** Project folder shown in the hover card (falls back to thread.cwd). */
  locationLabel?: string | null;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
}

export function ProjectSidebarThreadRow({
  thread,
  active,
  expertName,
  locationLabel,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onDeleteThread,
}: ProjectSidebarThreadRowProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [menuOpen, setMenuOpen] = useState(false);

  const title = formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
  const unread = thread.unread_count ?? 0;
  const ageLabel = formatCompactRelativeAge(thread.last_active, t, timeZone);
  const hasMenu = Boolean(onRenameThread || onPinThread || onDeleteThread);
  const location = locationLabel || thread.cwd || null;
  const cleanExpertName = expertName?.trim() || "";
  const statusLabel = thread.turn_active
    ? t("project.thread.statusRunning", "运行中")
    : thread.awaiting_user
      ? t("project.thread.statusAwaiting", "等待你确认")
      : t("project.thread.statusIdle", "空闲");
  const statusDotClass = thread.turn_active
    ? "bg-primary"
    : thread.awaiting_user
      ? "bg-amber-500"
      : "bg-muted-foreground/50";

  return (
    <Tooltip open={menuOpen ? false : undefined}>
      <TooltipTrigger
        delay={600}
        render={
          <div
            data-testid={`thread-row-${thread.thread_id}`}
            className={cn(
              "group/thread relative flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors",
              active
                ? "bg-sidebar-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
            )}
          >
            <button
              type="button"
              onClick={() => onSelectThread(thread)}
              data-status={
                thread.turn_active
                  ? "running"
                  : thread.awaiting_user
                    ? "awaiting"
                    : "idle"
              }
              className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-inherit after:absolute after:inset-0 after:rounded-md after:content-['']"
            >
              {thread.turn_active ? (
                <Loader2
                  className="size-3 shrink-0 animate-spin text-primary"
                  aria-label={statusLabel}
                />
              ) : thread.awaiting_user ? (
                <span
                  className="relative flex size-3 shrink-0 items-center justify-center"
                  aria-label={statusLabel}
                >
                  <span className="absolute size-2 animate-ping rounded-full bg-amber-500/50" />
                  <span className="size-1.5 rounded-full bg-amber-500" />
                </span>
              ) : thread.pinned ? (
                <Pin
                  className="size-3 shrink-0 text-muted-foreground/75"
                  aria-hidden
                />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{title}</span>
              {unread > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 shrink-0 px-1 text-[10px]"
                >
                  {unread}
                </Badge>
              )}
            </button>

            <div className="pointer-events-none relative z-1 flex h-6 shrink-0 items-center">
              {ageLabel && (
                <span
                  className={cn(
                    "text-[11px] text-muted-foreground/70 tabular-nums",
                    hasMenu &&
                      "group-has-focus-visible/thread:hidden group-hover/thread:hidden group-has-data-popup-open/thread:hidden",
                  )}
                >
                  {ageLabel}
                </span>
              )}
              {hasMenu && (
                <div className="hidden h-6 items-center gap-0.5 group-has-focus-visible/thread:flex group-hover/thread:flex group-has-data-popup-open/thread:flex">
                  {onPinThread && (
                    <button
                      type="button"
                      aria-label={
                        thread.pinned
                          ? t("chat.unpinSession", "取消置顶")
                          : t("chat.pinSession", "置顶对话")
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onPinThread(thread, !thread.pinned);
                      }}
                      className="pointer-events-auto inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      {thread.pinned ? (
                        <PinOff className="size-3.5" />
                      ) : (
                        <Pin className="size-3.5" />
                      )}
                    </button>
                  )}
                  <Menu open={menuOpen} onOpenChange={setMenuOpen}>
                    <MenuTrigger
                      render={
                        <button
                          type="button"
                          aria-label={t("common.more", "更多")}
                          onClick={(e) => e.stopPropagation()}
                          className="pointer-events-auto inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                        >
                          <MoreHorizontal className="size-3.5" />
                        </button>
                      }
                    />
                    <MenuContent align="end" className="w-40">
                      {cleanExpertName && (
                        <>
                          <div className="px-2 py-1 text-[10px] text-muted-foreground">
                            {cleanExpertName}
                          </div>
                          <MenuSeparator />
                        </>
                      )}
                      {onRenameThread && (
                        <MenuItem
                          onClick={() => {
                            const next = window.prompt(
                              t("chat.renameSession", "重命名对话"),
                              title,
                            );
                            if (next && next.trim()) {
                              onRenameThread(thread, next.trim());
                            }
                          }}
                        >
                          <Pencil className="mr-2 size-3.5" />
                          {t("common.rename", "重命名")}
                        </MenuItem>
                      )}
                      {onPinThread && (
                        <MenuItem
                          onClick={() => onPinThread(thread, !thread.pinned)}
                        >
                          {thread.pinned ? (
                            <>
                              <PinOff className="mr-2 size-3.5" />
                              {t("chat.unpinSession", "取消置顶")}
                            </>
                          ) : (
                            <>
                              <Pin className="mr-2 size-3.5" />
                              {t("chat.pinSession", "置顶对话")}
                            </>
                          )}
                        </MenuItem>
                      )}
                      {onDeleteThread && (
                        <>
                          <MenuSeparator />
                          <MenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => onDeleteThread(thread)}
                          >
                            <Trash2 className="mr-2 size-3.5" />
                            {t("common.delete", "删除")}
                          </MenuItem>
                        </>
                      )}
                    </MenuContent>
                  </Menu>
                </div>
              )}
            </div>
          </div>
        }
      />
      <TooltipContent
        side="right"
        align="start"
        sideOffset={14}
        className="max-w-72 flex-col items-start gap-1 px-3 py-2 font-normal"
      >
        <span className="line-clamp-2 text-[13px] font-medium">{title}</span>
        {location && (
          <span className="max-w-full truncate text-[11px] opacity-70">
            {location}
          </span>
        )}
        {(ageLabel || cleanExpertName) && (
          <span className="flex items-center gap-1.5 text-[11px] opacity-70">
            {ageLabel && <span>{ageLabel}</span>}
            {ageLabel && cleanExpertName && <span aria-hidden>·</span>}
            {cleanExpertName && <span>{cleanExpertName}</span>}
          </span>
        )}
        <span className="flex items-center gap-1.5 text-[11px] opacity-80">
          <span
            className={cn("size-1.5 rounded-full", statusDotClass)}
            aria-hidden
          />
          {statusLabel}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
