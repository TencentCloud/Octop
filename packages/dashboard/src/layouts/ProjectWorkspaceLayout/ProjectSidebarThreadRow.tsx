import {
  Badge,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  cn,
} from "@octop/ui";
import { MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { formatCompactRelativeAge } from "./relativeAge";

interface ProjectSidebarThreadRowProps {
  thread: WorkspaceThreadItem;
  active: boolean;
  expertName: string;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
}

export function ProjectSidebarThreadRow({
  thread,
  active,
  expertName,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onDeleteThread,
}: ProjectSidebarThreadRowProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const title = formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
  const unread = thread.unread_count ?? 0;
  const ageLabel = formatCompactRelativeAge(thread.last_active, t, timeZone);
  const hasMenu = Boolean(onRenameThread || onPinThread || onDeleteThread);

  return (
    <div
      className={cn(
        "group/thread relative flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors",
        active
          ? "bg-sidebar-accent font-medium text-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <button
        type="button"
        onClick={() => onSelectThread(thread)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-inherit"
      >
        {thread.turn_active ? (
          <span
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
            aria-hidden
          />
        ) : thread.awaiting_user ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-amber-500"
            aria-hidden
          />
        ) : thread.pinned ? (
          <Pin
            className="size-3 shrink-0 text-muted-foreground/75"
            aria-hidden
          />
        ) : null}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {unread > 0 && (
          <Badge variant="secondary" className="h-4 shrink-0 px-1 text-[10px]">
            {unread}
          </Badge>
        )}
      </button>

      <div className="relative flex shrink-0 items-center">
        {ageLabel && (
          <span
            className={cn(
              "text-[11px] text-muted-foreground/70 tabular-nums transition-opacity",
              hasMenu &&
                "group-hover/thread:opacity-0 group-focus-within/thread:opacity-0",
            )}
          >
            {ageLabel}
          </span>
        )}
        {hasMenu && (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={t("common.more", "更多")}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-foreground group-hover/thread:opacity-100 focus-visible:opacity-100",
                    ageLabel && "absolute right-0",
                  )}
                >
                  <MoreHorizontal className="size-3.5" />
                </button>
              }
            />
            <MenuContent align="end" className="w-40">
              <div className="px-2 py-1 text-[10px] text-muted-foreground">
                {expertName}
              </div>
              <MenuSeparator />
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
                <MenuItem onClick={() => onPinThread(thread, !thread.pinned)}>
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
        )}
      </div>
    </div>
  );
}
