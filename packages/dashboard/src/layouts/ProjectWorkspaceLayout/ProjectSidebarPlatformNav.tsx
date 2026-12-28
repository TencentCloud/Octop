import { useState } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from "@octop/ui";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OctopUser } from "../../api/modules/auth";
import AvatarDropdown from "../../components/AvatarDropdown";
import { navSectionLabel, type NavSection } from "../sidebarNav";

interface ProjectSidebarPlatformNavProps {
  navSections: NavSection[];
  selectedNavKey?: string;
  user: OctopUser | null;
  onUserChange?: (user: OctopUser) => void;
  onNavigate?: (path: string) => void;
}

export function ProjectSidebarPlatformNav({
  navSections,
  selectedNavKey,
  user,
  onUserChange,
  onNavigate,
}: ProjectSidebarPlatformNavProps) {
  const { t } = useTranslation();
  const [navMenuOpen, setNavMenuOpen] = useState(false);

  return (
    <div className="shrink-0 border-t border-sidebar-border/80 bg-sidebar/80">
      {navSections.length > 0 && (
        <Collapsible open={navMenuOpen} onOpenChange={setNavMenuOpen}>
          <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between border-0 bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground">
            <span>{t("project.sidebar.platformNav", "平台与设置")}</span>
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform",
                navMenuOpen && "rotate-180",
              )}
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="max-h-56 overflow-y-auto border-t border-sidebar-border/60 px-2 py-1.5">
            {navSections.map((section) => (
              <div key={section.id ?? "primary"} className="mb-1.5 last:mb-0">
                {(section.groupKey || section.title) && (
                  <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground/80 uppercase">
                    {navSectionLabel(section, t)}
                  </div>
                )}
                <div className="space-y-0.5">
                  {section.items.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onNavigate?.(item.path)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs transition-colors",
                        selectedNavKey === item.key
                          ? "bg-sidebar-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                      )}
                    >
                      <span className="shrink-0 opacity-80">{item.icon}</span>
                      <span className="truncate">{t(item.labelKey)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}

      <div
        className="border-t border-sidebar-border/60 p-2"
        style={{
          paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
        }}
      >
        <AvatarDropdown
          user={user}
          onUserChange={onUserChange}
          placement="sidebar"
        />
      </div>
    </div>
  );
}
