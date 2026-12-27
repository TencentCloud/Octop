import { useTranslation } from "react-i18next";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import { AlertTriangle, Folder, FolderPlus, PanelLeftOpen } from "lucide-react";
import type { WorkspaceTreeItem } from "../../api/modules/workspaces";
import type { OctopUser } from "../../api/modules/auth";
import AvatarDropdown from "../../components/AvatarDropdown";

interface ProjectSidebarCollapsedProps {
  workspaces: WorkspaceTreeItem[];
  activeWorkspaceId: string | null;
  reserveTrafficLightBand?: boolean;
  user: OctopUser | null;
  onUserChange?: (user: OctopUser) => void;
  onToggleCollapse?: () => void;
  onAddWorkspace: () => void;
  onNewChatInWorkspace: (workspace: WorkspaceTreeItem) => void;
}

export function ProjectSidebarCollapsed({
  workspaces,
  activeWorkspaceId,
  reserveTrafficLightBand = false,
  user,
  onUserChange,
  onToggleCollapse,
  onAddWorkspace,
  onNewChatInWorkspace,
}: ProjectSidebarCollapsedProps) {
  const { t } = useTranslation();

  return (
    <div
      data-testid="project-sidebar-collapsed"
      className="flex h-full w-14 shrink-0 flex-col items-center border-r border-sidebar-border bg-sidebar py-2"
    >
      {reserveTrafficLightBand && (
        <div className="h-9 w-full shrink-0" aria-hidden />
      )}
      <TooltipProvider delay={150}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                onClick={onToggleCollapse}
                aria-label={t("layout.expandNav", "展开侧栏")}
              >
                <PanelLeftOpen className="size-4" />
              </Button>
            }
          />
          <TooltipContent side="right">
            {t("layout.expandNav", "展开侧栏")}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-2 size-7"
                onClick={onAddWorkspace}
                aria-label={t("project.sidebar.addWorkspace", "添加工作区")}
              >
                <FolderPlus className="size-4" />
              </Button>
            }
          />
          <TooltipContent side="right">
            {t("project.sidebar.addWorkspace", "添加工作区")}
          </TooltipContent>
        </Tooltip>

        <div className="mt-2 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-1">
          {workspaces.map((ws) => {
            const active = ws.workspace_id === activeWorkspaceId;
            const missing = ws.path_status === "missing_dir";
            return (
              <Tooltip key={ws.workspace_id}>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant={active ? "secondary" : "ghost"}
                      size="icon"
                      disabled={missing}
                      onClick={() => onNewChatInWorkspace(ws)}
                      aria-label={ws.title}
                      className={cn("size-8", missing && "opacity-50")}
                    >
                      {missing ? (
                        <AlertTriangle className="size-4 text-amber-500" />
                      ) : (
                        <Folder className="size-4" />
                      )}
                    </Button>
                  }
                />
                <TooltipContent side="right">
                  {ws.title}
                  {missing
                    ? ` (${t("project.sidebar.missingDir", "目录不存在")})`
                    : ""}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </TooltipProvider>

      <div className="mt-auto pt-2">
        <AvatarDropdown
          user={user}
          onUserChange={onUserChange}
          placement="sidebar"
          compact
        />
      </div>
    </div>
  );
}
