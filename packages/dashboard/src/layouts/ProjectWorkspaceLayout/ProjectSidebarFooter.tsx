import { useMemo, useState } from "react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import { LayoutGrid, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OctopUser } from "../../api/modules/auth";
import AvatarDropdown from "../../components/AvatarDropdown";
import { navItemLabel, navSectionLabel, type NavSection } from "../sidebarNav";

interface ProjectSidebarFooterProps {
  navSections: NavSection[];
  selectedNavKey?: string;
  user: OctopUser | null;
  onUserChange?: (user: OctopUser) => void;
  onNavigate?: (path: string) => void;
}

export function ProjectSidebarFooter({
  navSections,
  selectedNavKey,
  user,
  onUserChange,
  onNavigate,
}: ProjectSidebarFooterProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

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
      className="flex shrink-0 items-center gap-1 border-t border-sidebar-border/60 px-2 pt-2"
      style={{
        paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
      }}
    >
      <div className="min-w-0 flex-1">
        <AvatarDropdown
          user={user}
          onUserChange={onUserChange}
          placement="sidebar"
        />
      </div>

      {navSections.length > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("project.sidebar.platformNav", "更多页面")}
                      className="size-8 shrink-0 rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <LayoutGrid className="size-4" aria-hidden />
                    </Button>
                  }
                />
              }
            />
            <TooltipContent side="top">
              {t("project.sidebar.platformNav", "更多页面")}
            </TooltipContent>
          </Tooltip>

          <PopoverContent
            align="end"
            side="top"
            className="max-h-[min(70vh,460px)] w-60 overflow-y-auto p-1.5"
          >
            {navSections.map((section) => (
              <div key={section.id ?? "primary"} className="mb-1.5 last:mb-0">
                {(section.groupKey || section.title) && (
                  <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground/80 uppercase">
                    {navSectionLabel(section, t)}
                  </div>
                )}
                <div className="space-y-0.5">
                  {section.items.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onNavigate?.(item.path);
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs transition-colors",
                        selectedNavKey === item.key
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                      )}
                    >
                      <span className="shrink-0 opacity-80">{item.icon}</span>
                      <span className="truncate">{navItemLabel(item, t)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </PopoverContent>
        </Popover>
      )}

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
                className="size-8 shrink-0 rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              >
                <Settings className="size-4" aria-hidden />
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
