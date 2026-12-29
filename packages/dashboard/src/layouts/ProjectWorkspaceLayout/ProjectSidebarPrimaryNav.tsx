import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { PlusCircle } from "lucide-react";

interface ProjectSidebarPrimaryNavProps {
  isNewChatRoute?: boolean;
  isMobile?: boolean;
  newChatShortcut: string;
  onNewPrimaryChat?: () => void;
  onNewUngroupedChat?: () => void;
}

export function ProjectSidebarPrimaryNav({
  isNewChatRoute = false,
  isMobile = false,
  newChatShortcut,
  onNewPrimaryChat,
  onNewUngroupedChat,
}: ProjectSidebarPrimaryNavProps) {
  const { t } = useTranslation();

  return (
    <div className="shrink-0 space-y-0.5 px-2 pb-2">
      <button
        type="button"
        onClick={() => onNewPrimaryChat?.() ?? onNewUngroupedChat?.()}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 px-2 text-left text-[13px] transition-colors",
          isNewChatRoute
            ? "bg-sidebar-accent font-medium text-foreground"
            : "bg-transparent text-sidebar-foreground/90 hover:bg-sidebar-accent/70 hover:text-foreground",
        )}
      >
        <PlusCircle
          className={cn(
            "size-4 shrink-0",
            isNewChatRoute ? "text-foreground" : "text-muted-foreground",
          )}
        />
        <span className="min-w-0 flex-1 truncate">
          {t("project.sidebar.newTask", "新建对话")}
        </span>
        {!isMobile && (
          <span className="shrink-0 text-[11px] text-muted-foreground/70">
            {newChatShortcut}
          </span>
        )}
      </button>
    </div>
  );
}
