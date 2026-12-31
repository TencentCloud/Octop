import { Fragment } from "react";
import type { TFunction } from "i18next";
import { ArrowLeftRight } from "lucide-react";
import { Separator, Tooltip, cn } from "@octop/ui";
import { prefetchRoute } from "../routes/prefetch";
import { navItemLabel, type NavItem, type NavSection } from "./sidebarNav";

export interface CollapsedChatRailExpand {
  label: string;
  hint: string;
  shortcut: string;
  onExpand: () => void;
}

export default function SidebarCollapsedIconNav({
  sections,
  items,
  selectedKey,
  onNavigate,
  role,
  hasUpdate,
  t,
  expandChatRail,
}: {
  sections?: NavSection[];
  items?: NavItem[];
  selectedKey: string;
  onNavigate: (path: string) => void;
  role: string | null;
  hasUpdate: boolean;
  t: TFunction<"translation", undefined>;
  /** Shown on the chat icon while the conversation list is closed. */
  expandChatRail?: CollapsedChatRailExpand;
}) {
  const visibleSections = (sections ?? (items ? [{ items }] : [])).filter(
    (section) => section.items.length > 0,
  );
  return (
    <div
      data-slot="sidebar-collapsed-nav"
      className="flex flex-col items-center gap-1 pt-1 pb-2"
    >
      {visibleSections.map((section, sectionIndex) => (
        <Fragment key={section.id ?? `flat-${sectionIndex}`}>
          {sectionIndex > 0 ? (
            <Separator
              data-slot="sidebar-collapsed-nav-divider"
              className="my-1 w-6 bg-sidebar-border"
            />
          ) : null}
          {section.items.map((item) => {
            const active = selectedKey === item.key;
            const label = navItemLabel(item, t);
            const showChatExpand =
              item.key === "chat" && Boolean(expandChatRail);
            const showUpdateBadge =
              item.key === "admin-advanced" && role === "admin" && hasUpdate;
            const navButton = (
              <button
                type="button"
                data-slot="sidebar-collapsed-nav-btn"
                data-nav-key={item.key}
                data-active={active ? "true" : undefined}
                className={cn(
                  "relative flex size-8.5 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 p-0 transition-colors duration-150",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "bg-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
                onClick={() => onNavigate(item.path)}
                onMouseEnter={() => prefetchRoute(item.path)}
                aria-label={label}
                aria-current={active ? "page" : undefined}
              >
                {showChatExpand ? (
                  <span className="transition-opacity duration-150 group-hover/chat:opacity-0 group-focus-within/chat:opacity-0">
                    {item.icon}
                  </span>
                ) : (
                  item.icon
                )}
                {showUpdateBadge ? (
                  <span className="pointer-events-none absolute top-1 right-1 z-2 flex h-3.5 w-auto min-w-3.5 items-center justify-center rounded-[7px] bg-destructive px-0.75 text-[8px] leading-[1.2] font-semibold tracking-normal whitespace-nowrap text-white max-md:text-[9px]">
                    {t("nav.newVersionBadgeShort", "新")}
                  </span>
                ) : null}
                {item.badge && (
                  <span className="nav-badge-new nav-badge-new--collapsed pointer-events-none absolute top-px right-px z-2 flex size-3.5 items-center justify-center rounded-full text-[7px] leading-none font-bold">
                    {item.badge.charAt(0).toUpperCase()}
                  </span>
                )}
              </button>
            );
            const chatExpand =
              showChatExpand && expandChatRail ? (
                <button
                  type="button"
                  className={cn(
                    "pointer-events-none absolute top-1/2 left-1/2 z-1 inline-flex size-7 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border-0 bg-sidebar p-0 text-muted-foreground opacity-0 transition-[opacity,color,background-color] duration-150",
                    "hover:bg-sidebar-accent hover:text-foreground",
                    "focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12",
                    "group-hover/chat:pointer-events-auto group-hover/chat:opacity-100",
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                    expandChatRail.onExpand();
                  }}
                  aria-expanded={false}
                  aria-label={expandChatRail.label}
                  aria-keyshortcuts={expandChatRail.shortcut}
                  title={expandChatRail.hint}
                >
                  <ArrowLeftRight size={14} strokeWidth={1.8} aria-hidden />
                </button>
              ) : null;
            return (
              <Tooltip
                key={item.key}
                title={`${label}${
                  showUpdateBadge
                    ? ` (${t("nav.newVersionBadge", "有新版本")})`
                    : item.badge
                      ? ` (${item.badge})`
                      : ""
                }`}
                placement="right"
                mouseEnterDelay={0.2}
              >
                {chatExpand ? (
                  <div className="group/chat relative size-8.5 shrink-0">
                    {navButton}
                    {chatExpand}
                  </div>
                ) : (
                  navButton
                )}
              </Tooltip>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
