import { useMemo } from "react";
import { Button, Tooltip, TooltipContent, TooltipTrigger } from "@octop/ui";
import { Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OctopUser } from "../../api/modules/auth";
import AvatarDropdown from "../../components/AvatarDropdown";
import type { NavSection } from "../sidebarNav";

interface ProjectSidebarFooterProps {
  navSections: NavSection[];
  user: OctopUser | null;
  onUserChange?: (user: OctopUser) => void;
  onNavigate?: (path: string) => void;
}

export function ProjectSidebarFooter({
  navSections,
  user,
  onUserChange,
  onNavigate,
}: ProjectSidebarFooterProps) {
  const { t } = useTranslation();

  const settingsPath = useMemo(() => {
    for (const key of ["personalization", "models"]) {
      for (const section of navSections) {
        const hit = section.items.find((item) => item.key === key);
        if (hit) return hit.path;
      }
    }
    for (const section of navSections) {
      if (section.id === "settings" || section.id === "admin") {
        if (section.items[0]) return section.items[0].path;
      }
    }
    return null;
  }, [navSections]);

  return (
    <div
      className="flex shrink-0 items-center gap-1 border-t border-sidebar-border/45 px-2 pt-1.5 dark:border-white/5"
      style={{
        paddingBottom: "calc(6px + env(safe-area-inset-bottom, 0px))",
      }}
    >
      <div className="min-w-0 flex-1">
        <AvatarDropdown
          user={user}
          onUserChange={onUserChange}
          placement="sidebar"
          dense
        />
      </div>

      {settingsPath && onNavigate && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onNavigate(settingsPath)}
                aria-label={t("project.sidebar.settings", "设置")}
                className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              >
                <Settings className="size-3.5" aria-hidden />
              </Button>
            }
          />
          <TooltipContent side="top">
            {t("project.sidebar.settings", "设置")}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
