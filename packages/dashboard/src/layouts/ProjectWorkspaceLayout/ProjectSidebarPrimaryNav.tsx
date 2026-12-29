import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { PlusCircle } from "lucide-react";
import { navItemLabel, type NavItem, type NavSection } from "../sidebarNav";

const PRIMARY_NAV_KEYS = [
  "experts",
  "tasks",
  "skill-packages",
  "token-usage",
] as const;

interface ProjectSidebarPrimaryNavProps {
  navSections: NavSection[];
  selectedNavKey?: string;
  isNewChatRoute?: boolean;
  isMobile?: boolean;
  newChatShortcut: string;
  onNewPrimaryChat?: () => void;
  onNewUngroupedChat?: () => void;
  onNavigate?: (path: string) => void;
}

export function ProjectSidebarPrimaryNav({
  navSections,
  selectedNavKey,
  isNewChatRoute = false,
  isMobile = false,
  newChatShortcut,
  onNewPrimaryChat,
  onNewUngroupedChat,
  onNavigate,
}: ProjectSidebarPrimaryNavProps) {
  const { t } = useTranslation();

  const quickNavItems = useMemo<NavItem[]>(() => {
    if (!onNavigate) return [];
    const byKey = new Map<string, NavItem>();
    for (const section of navSections) {
      for (const item of section.items) {
        byKey.set(item.key, item);
      }
    }
    const items: NavItem[] = [];
    for (const key of PRIMARY_NAV_KEYS) {
      const found = byKey.get(key);
      if (found) items.push(found);
    }
    return items;
  }, [navSections, onNavigate]);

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

      {quickNavItems.map((item) => {
        const active = selectedNavKey === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate?.(item.path)}
            className={cn(
              "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 px-2 text-left text-[13px] transition-colors",
              active
                ? "bg-sidebar-accent font-medium text-foreground"
                : "bg-transparent text-sidebar-foreground/85 hover:bg-sidebar-accent/70 hover:text-foreground",
            )}
          >
            <span
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center",
                active ? "text-foreground" : "text-muted-foreground",
              )}
              aria-hidden
            >
              {item.icon}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {navItemLabel(item, t)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
