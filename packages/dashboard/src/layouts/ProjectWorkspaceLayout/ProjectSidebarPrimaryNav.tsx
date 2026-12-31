import { useTranslation } from "react-i18next";
import { Badge, cn } from "@octop/ui";
import { SquarePen } from "lucide-react";

interface ProjectSidebarPrimaryNavProps {
  isNewChatRoute?: boolean;
  hasDraft?: boolean;
  onNewPrimaryChat?: () => void;
  onNewUngroupedChat?: () => void;
}

export function ProjectSidebarPrimaryNav({
  isNewChatRoute = false,
  hasDraft = false,
  onNewPrimaryChat,
  onNewUngroupedChat,
}: ProjectSidebarPrimaryNavProps) {
  const { t } = useTranslation();

  return (
    <div className="shrink-0 space-y-0.5 px-2">
      <button
        type="button"
        onClick={() => {
          if (onNewPrimaryChat) {
            onNewPrimaryChat();
          } else {
            onNewUngroupedChat?.();
          }
        }}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md border-0 px-2 text-left text-[13px] transition-colors",
          isNewChatRoute
            ? "bg-sidebar-accent font-medium text-foreground"
            : "bg-transparent text-sidebar-foreground/90 hover:bg-sidebar-accent/70 hover:text-foreground",
        )}
      >
        <SquarePen
          data-project-icon-keep=""
          className={cn(
            "size-4 shrink-0",
            isNewChatRoute ? "text-foreground" : "text-muted-foreground",
          )}
        />
        <span className="min-w-0 flex-1 truncate">
          {t("project.sidebar.newTask", "新建对话")}
        </span>
        {hasDraft && (
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
            {t("project.sidebar.draft", "草稿")}
          </Badge>
        )}
      </button>
    </div>
  );
}
