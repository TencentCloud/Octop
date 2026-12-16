import { type ReactNode } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
} from "@octop/ui";
import AgentSelector from "../components/AgentSelector";
import RemoteDisconnectBanner from "../components/RemoteDisconnectBanner";
import { useAgent } from "../context/AgentContext";
import { useCurrentUser } from "../hooks/useCurrentUser";
import { useIsMobile } from "../hooks/useIsMobile";
import { useServerCapabilities } from "../hooks/useServerCapabilities";
import { resolveSelectedKey } from "../routes";
import {
  buildNavSections,
  findNavSectionForKey,
  navSectionLabel,
} from "./sidebarNav";
import {
  titleRowEndPadding,
  DESKTOP_NO_DRAG_CLASS,
} from "../utils/desktopChrome";

/** One option for URL-synced path tabs (Workbench / Personalization). */
export interface PathTabOption {
  value: string;
  label: string;
  icon: ReactNode;
}

export interface PathTabsConfig {
  value: string;
  options: PathTabOption[];
  onChange: (value: string | number) => void;
}

interface PageShellProps {
  title: string;
  subtitle?: string;
  /** Right-aligned action buttons shown alongside the title. */
  actions?: React.ReactNode;
  /**
   * Path tabs shared by Workbench / Personalization:
   * desktop → title-row actions; mobile → full-width bar above content.
   */
  pathTabs?: PathTabsConfig;
  /** Render agent picker below the title row, outside the scrollable content card. */
  agentScoped?: boolean;
  /** Include team hosts in the agent picker (memory / channels). */
  showTeams?: boolean;
  /** Omit managed experts from the agent picker (tools / plugins / MBTI). */
  hideManaged?: boolean;
  /** When true, the content area does not scroll; children fill remaining height. */
  fill?: boolean;
  /**
   * Override the visual gap between the title row and the content below it
   * (default 24px; 12px when agentScoped). Tab shells default this to 8px.
   */
  titleGap?: number;
  /**
   * Override total bottom breathing room. When set, the outer shell removes
   * its bottom padding and applies this value at the end of the content area
   * (plus the safe-area inset on scrolling pages), avoiding double bottom
   * padding or allowing fill layouts to manage their own pinned footer inset.
   */
  bottomGap?: number;
  children: React.ReactNode;
}

function PathTabsSegmented({
  pathTabs,
  isMobile,
}: {
  pathTabs: PathTabsConfig;
  isMobile: boolean;
}) {
  return (
    <Tabs
      value={pathTabs.value}
      onValueChange={(val) => pathTabs.onChange(val)}
      className={isMobile ? "w-full" : undefined}
    >
      <TabsList className={isMobile ? "w-full" : undefined}>
        {pathTabs.options.map((opt) => (
          <TabsTrigger key={opt.value} value={opt.value}>
            {opt.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function PageShellBreadcrumbInner({
  title,
  groupLabel,
}: {
  title: string;
  groupLabel?: string;
}) {
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {groupLabel ? (
          <>
            <BreadcrumbItem className="hidden md:inline-flex">
              <span className="text-muted-foreground">{groupLabel}</span>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden md:inline-flex" />
          </>
        ) : null}
        <BreadcrumbItem className="min-w-0">
          <BreadcrumbPage className="truncate font-semibold tracking-tight text-foreground">
            {title}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function PageShellRouterBreadcrumb({ title }: { title: string }) {
  const location = useLocation();
  const { t } = useTranslation();
  const user = useCurrentUser();
  const { mobileEnabled } = useServerCapabilities();
  const selectedKey = resolveSelectedKey(location.pathname);
  const section = findNavSectionForKey(
    buildNavSections(user, { mobileEnabled }),
    selectedKey,
  );
  const groupLabel = section?.id ? navSectionLabel(section, t) : undefined;
  return <PageShellBreadcrumbInner title={title} groupLabel={groupLabel} />;
}

/**
 * Universal page wrapper for every non-fullscreen, non-Chat page.
 *
 * Visual contract (master spec §5 / sub-project ② spec §6.2):
 *  - Title row: 20px / 600 weight, fixed (does not scroll with content)
 *  - Subtitle: 13px / secondary colour, 4px below title
 *  - Optional agent bar (`agentScoped`): below title, outside content card
 *  - Gap between title row and content: 24px (12px + agent bar when scoped)
 *  - Content bottom inset: 12px. Shell bottom inset: 16px desktop, 12px mobile.
 *  - Only the content area scrolls internally
 *  - `actions` slot: right-aligned in the title row
 *  - `pathTabs`: desktop in title row; mobile full-width bar in content
 *
 * Tabbed helpers: `PageShell.FillTabs` (Ant Tabs) and `PageShell.Tabbed`
 * (custom tab bar) pin the tab chrome and scroll only the body on desktop.
 */
function PageShell({
  title,
  subtitle,
  actions,
  pathTabs,
  agentScoped,
  showTeams,
  hideManaged,
  fill,
  titleGap,
  bottomGap,
  children,
}: PageShellProps) {
  const isMobile = useIsMobile();
  const inRouter = useInRouterContext();
  const { activeAgent } = useAgent();
  const outerPad = isMobile ? 14 : 24;
  const contentPadBottomPx = isMobile ? 12 : 16;
  /** Fill layout, or mobile path-tabs that must stay pinned above the body. */
  const pinBody = Boolean(fill || (isMobile && pathTabs));
  const hasBottomGap = bottomGap !== undefined;
  /**
   * iOS PWA home-indicator band. When the content area scrolls, the inset
   * belongs at the end of the scrollport so it is only spent once the user
   * reaches the bottom; a fixed outer pad would waste it on every screen.
   * Pinned bodies cannot scroll clear of the indicator, so they keep it
   * outside the card.
   */
  const safeBottom = "env(safe-area-inset-bottom, 0px)";
  const contentPadTop = agentScoped ? 12 : titleGap ?? (isMobile ? 12 : 16);
  const contentPadBottom = hasBottomGap
    ? pinBody
      ? `${bottomGap}px`
      : `calc(${bottomGap}px + ${safeBottom})`
    : `calc(${contentPadBottomPx}px + ${safeBottom})`;

  const titleActions =
    !isMobile && pathTabs ? (
      <>
        <PathTabsSegmented pathTabs={pathTabs} isMobile={false} />
        {actions}
      </>
    ) : (
      actions
    );

  return (
    <div className="box-border flex h-full flex-col overflow-hidden p-0">
      {/* Inset panel header */}
      <header
        className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background py-2"
        style={{
          paddingLeft: outerPad,
          paddingRight: `calc(${outerPad}px + ${titleRowEndPadding(outerPad)})`,
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0">
            {inRouter ? (
              <PageShellRouterBreadcrumb title={title} />
            ) : (
              <PageShellBreadcrumbInner title={title} />
            )}
            {subtitle ? (
              <p className="mt-0.5 mb-0 block text-[12.5px] leading-snug text-muted-foreground">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
        {titleActions && (
          <div className="flex shrink-0 items-center gap-2">{titleActions}</div>
        )}
      </header>

      {agentScoped && (
        <div className="mx-6 mt-3.5 mb-0 min-w-0 shrink-0 rounded-[12px] border border-border/80 bg-[var(--tray)]/75 px-3 py-2 shadow-none max-md:mx-3.5 max-md:mt-3 max-md:px-2.5">
          <AgentSelector showTeams={showTeams} hideManaged={hideManaged} />
        </div>
      )}

      {/* Content — scrolls internally. Tighter side padding on mobile so
         tabbed pages get more usable horizontal space. Path tabs on mobile
         pin above the body (same chrome as Workbench / Personalization). */}
      <div
        className={`${DESKTOP_NO_DRAG_CLASS} octop-page-in`}
        style={{
          flex: 1,
          background: "transparent",
          padding: `${contentPadTop}px ${outerPad}px ${contentPadBottom}`,
          // Mobile: never create a page-level horizontal scrollbar; wide
          // tables scroll via antd scroll.x inside their own wrapper.
          overflowX: pinBody || isMobile ? "hidden" : "auto",
          overflowY: pinBody ? "hidden" : "auto",
          minHeight: 0,
          minWidth: 0,
          display: pinBody ? "flex" : undefined,
          flexDirection: pinBody ? "column" : undefined,
        }}
      >
        {isMobile && pathTabs && (
          <div className="-mt-1 mb-3 shrink-0">
            <PathTabsSegmented pathTabs={pathTabs} isMobile />
          </div>
        )}
        {agentScoped && activeAgent?.bridge_disconnected ? (
          <RemoteDisconnectBanner
            connectionName={activeAgent.bridge_connection_name}
            inbound={Boolean(activeAgent.bridge_inbound)}
          />
        ) : null}
        {children}
      </div>
    </div>
  );
}

type TabbedShellProps = Omit<PageShellProps, "fill" | "children"> & {
  children: ReactNode;
};

/** Ant Design Tabs: pin nav, scroll only the active pane (desktop). */
function PageShellFillTabs({ children, titleGap, ...shell }: TabbedShellProps) {
  const isMobile = useIsMobile();
  return (
    <PageShell {...shell} titleGap={titleGap ?? 8} fill={!isMobile}>
      <div className="octop-fill-tabs">{children}</div>
    </PageShell>
  );
}

type PageShellTabbedProps = TabbedShellProps & {
  /** Custom tab bar rendered above the scrollable body. */
  tabBar: ReactNode;
  /** Pin body as a non-scrolling flex column so inner tab content owns scrolling. */
  pinBody?: boolean;
};

/** Custom tab bar + scrollable body (desktop pins the bar). */
function PageShellTabbed({
  tabBar,
  pinBody = false,
  children,
  titleGap,
  ...shell
}: PageShellTabbedProps) {
  const isMobile = useIsMobile();
  return (
    <PageShell {...shell} titleGap={titleGap ?? 8} fill={!isMobile}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-md:flex-none max-md:overflow-visible">
        {tabBar}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 pt-2 max-md:flex-none max-md:overflow-visible max-md:pr-0",
            pinBody
              ? "flex flex-col overflow-hidden pr-0 max-md:block"
              : "overflow-x-hidden overflow-y-auto pr-3 [scrollbar-gutter:stable] max-md:[scrollbar-gutter:auto]",
          )}
        >
          {children}
        </div>
      </div>
    </PageShell>
  );
}

PageShell.FillTabs = PageShellFillTabs;
PageShell.Tabbed = PageShellTabbed;

export const pageShellStyles = {
  fillChild:
    "flex flex-1 min-h-0 flex-col overflow-hidden max-md:flex-none max-md:overflow-visible",
} as const;

export default PageShell;
export type { PageShellProps };
