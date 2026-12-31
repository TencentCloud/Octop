import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ArrowLeftRight, ChevronDown } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  cn,
} from "@octop/ui";
import { useUserRole } from "../hooks/useUserRole";
import { useUpdateStatus } from "../hooks/useUpdateStatus";
import { prefetchRoute } from "../routes/prefetch";
import {
  isMacPlatform,
  railShortcutAria,
  railShortcutLabel,
} from "../utils/railShortcuts";
import {
  navItemLabel,
  navSectionLabel,
  type NavItem,
  type NavSection,
} from "./sidebarNav";
import { typeSize } from "../utils/mobileTypeScale";

export function historyRailLabels(
  t: TFunction<"translation", undefined>,
  open: boolean,
) {
  const label = open
    ? t("chat.collapseHistorySidebar", "收起对话历史")
    : t("chat.expandHistorySidebar", "展开对话历史");
  return {
    label,
    hint: `${label} (${railShortcutLabel("toggle-history", isMacPlatform())})`,
  };
}

function NavItemButton({
  item,
  active,
  isMobile,
  onNavigate,
  onToggleChatRail,
  showChatRailToggle,
  chatRailOpen,
  role,
  hasUpdate,
  t,
}: {
  item: NavItem;
  active: boolean;
  isMobile?: boolean;
  onNavigate: (path: string) => void;
  onToggleChatRail?: () => void;
  showChatRailToggle?: boolean;
  chatRailOpen?: boolean;
  role: string | null;
  hasUpdate: boolean;
  t: TFunction<"translation", undefined>;
}) {
  const showToggle = Boolean(
    showChatRailToggle && item.key === "chat" && onToggleChatRail,
  );
  const { label: railLabel, hint: railHint } = historyRailLabels(
    t,
    Boolean(chatRailOpen),
  );

  return (
    <div
      className={cn(
        "group mb-0.5 flex w-full items-stretch rounded-[8px] transition-[background-color,color] duration-140 ease-(--octop-ease) hover:bg-sidebar-accent/70",
        active && "bg-sidebar-accent hover:bg-sidebar-accent",
      )}
      data-nav-key={item.key}
      data-active={active ? "true" : undefined}
      onMouseEnter={() => prefetchRoute(item.path)}
    >
      <button
        type="button"
        className={cn(
          "flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[8px] border-0 bg-transparent px-3 text-left font-normal transition-colors duration-140 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2",
          active
            ? "text-sidebar-accent-foreground"
            : "text-sidebar-foreground group-hover:text-sidebar-accent-foreground",
        )}
        onClick={() => onNavigate(item.path)}
        style={{
          fontSize: typeSize(14, isMobile),
          paddingRight: showToggle ? 4 : 12,
        }}
      >
        <span
          className={cn(
            "flex shrink-0 items-center transition-colors duration-150",
            active
              ? "text-sidebar-accent-foreground"
              : "text-sidebar-foreground group-hover:text-sidebar-accent-foreground",
          )}
        >
          {item.icon}
        </span>
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            display: "flex",
            alignItems: "center",
            gap: 6,
            minWidth: 0,
          }}
        >
          {navItemLabel(item, t)}
          {item.key === "admin-advanced" && role === "admin" && hasUpdate ? (
            <span className="shrink-0 rounded-[4px] bg-destructive px-1 py-px text-[9px] leading-[1.2] font-semibold tracking-normal whitespace-nowrap text-white max-md:text-[10px]">
              {t("nav.newVersionBadge", "有新版本")}
            </span>
          ) : null}
          {item.badge && (
            <span
              className="nav-badge-new"
              style={{
                fontSize: typeSize(9, isMobile),
                fontWeight: 600,
                padding: "1px 4px",
                borderRadius: "2px",
                whiteSpace: "nowrap",
                flexShrink: 0,
                textTransform: "uppercase",
                lineHeight: 1.2,
                letterSpacing: "0.5px",
              }}
            >
              {item.badge}
            </span>
          )}
        </span>
      </button>
      {showToggle ? (
        <button
          type="button"
          className="my-1.5 mr-1.5 ml-0 flex size-7 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-[8px] border-0 bg-transparent p-0 text-muted-foreground transition-colors duration-150 hover:bg-foreground/8 hover:text-foreground"
          onClick={(e) => {
            e.stopPropagation();
            onToggleChatRail?.();
          }}
          aria-expanded={Boolean(chatRailOpen)}
          aria-label={railLabel}
          aria-keyshortcuts={railShortcutAria("toggle-history")}
          title={railHint}
        >
          <ArrowLeftRight size={14} strokeWidth={1.8} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export function NavList({
  sections,
  selectedKey,
  onNavigate,
  onToggleChatRail,
  showChatRailToggle,
  chatRailOpen,
  isMobile,
  isGroupCollapsed,
  toggleGroup,
  sectionFilter = "all",
  /** Group ids whose headers are omitted (items still render). */
  hideHeaderIds,
}: {
  sections: NavSection[];
  selectedKey: string;
  onNavigate: (path: string) => void;
  onToggleChatRail?: () => void;
  showChatRailToggle?: boolean;
  chatRailOpen?: boolean;
  isMobile?: boolean;
  isGroupCollapsed: (groupId: string) => boolean;
  toggleGroup: (groupId: string) => void;
  /** all = classic; primary = ungrouped; grouped = named groups */
  sectionFilter?: "all" | "primary" | "grouped";
  hideHeaderIds?: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const role = useUserRole();
  const { hasUpdate } = useUpdateStatus();
  const navSections = sections.filter((section) => {
    if (sectionFilter === "primary") return !section.id;
    if (sectionFilter === "grouped") return Boolean(section.id);
    return true;
  });

  const MOBILE_HIDDEN_KEYS = new Set<string>();

  return (
    <SidebarGroup
      style={{
        padding:
          sectionFilter === "grouped"
            ? "0 12px 8px"
            : sectionFilter === "primary"
              ? "8px 12px 0"
              : "8px 12px",
      }}
    >
      {navSections.map((section, sectionIndex) => {
        const visibleItems = isMobile
          ? section.items.filter((item) => !MOBILE_HIDDEN_KEYS.has(item.key))
          : section.items;
        if (visibleItems.length === 0) return null;

        const sectionKey = section.id ?? `flat-${sectionIndex}`;
        const hideHeader = Boolean(
          section.id && hideHeaderIds?.has(section.id),
        );
        const isFlat = !section.id || hideHeader;
        const groupCollapsed = section.id
          ? isGroupCollapsed(section.id)
          : false;

        if (isFlat) {
          return (
            <div key={sectionKey} className="mb-1.5 last:mb-0">
              <SidebarMenu className="gap-0 overflow-hidden">
                {visibleItems.map((item) => (
                  <SidebarMenuItem key={item.key}>
                    <NavItemButton
                      item={item}
                      active={selectedKey === item.key}
                      isMobile={isMobile}
                      onNavigate={onNavigate}
                      onToggleChatRail={onToggleChatRail}
                      showChatRailToggle={showChatRailToggle}
                      chatRailOpen={chatRailOpen}
                      role={role}
                      hasUpdate={hasUpdate}
                      t={t}
                    />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </div>
          );
        }

        return (
          <Collapsible
            key={sectionKey}
            open={!groupCollapsed}
            onOpenChange={() => toggleGroup(section.id!)}
            className="mb-1.5 last:mb-0"
          >
            <CollapsibleTrigger
              type="button"
              className="group flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-left transition-colors duration-140 select-none hover:bg-foreground/3"
              aria-expanded={!groupCollapsed}
            >
              <SidebarGroupLabel className="h-auto min-w-0 flex-1 px-0 text-[11px] leading-[1.2] font-semibold tracking-[0.06em] text-muted-foreground/70 uppercase">
                {navSectionLabel(section, t)}
              </SidebarGroupLabel>
              <ChevronDown
                size={12}
                strokeWidth={2}
                className={cn(
                  "shrink-0 text-muted-foreground opacity-30 transition-[transform,opacity] duration-200 group-hover:opacity-55",
                  groupCollapsed && "-rotate-90",
                )}
                aria-hidden
              />
            </CollapsibleTrigger>

            <CollapsibleContent className="overflow-hidden">
              <SidebarMenu className="gap-0 overflow-hidden">
                {visibleItems.map((item) => (
                  <SidebarMenuItem key={item.key}>
                    <NavItemButton
                      item={item}
                      active={selectedKey === item.key}
                      isMobile={isMobile}
                      onNavigate={onNavigate}
                      onToggleChatRail={onToggleChatRail}
                      showChatRailToggle={showChatRailToggle}
                      chatRailOpen={chatRailOpen}
                      role={role}
                      hasUpdate={hasUpdate}
                      t={t}
                    />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </SidebarGroup>
  );
}
