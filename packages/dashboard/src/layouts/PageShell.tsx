import { type ReactNode } from "react";
import { Tabs, TabsList, TabsTrigger, cn } from "@octop/ui";
import AgentSelector from "../components/AgentSelector";
import RemoteDisconnectBanner from "../components/RemoteDisconnectBanner";
import { useAgent } from "../context/AgentContext";
import { useIsMobile } from "../hooks/useIsMobile";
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
          <TabsTrigger
            key={opt.value}
            value={opt.value}
            className={isMobile ? "min-w-0 flex-1" : undefined}
          >
            {opt.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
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
  const { activeAgent } = useAgent((state) => ({
    activeAgent: state.activeAgent,
  }));
  const outerPad = isMobile ? 12 : 32;
  const outerPadTop = isMobile ? 12 : 24;
  // Bottom is tighter than the sides. Desktop was 32 + 24; keep about half.
  const outerPadBottomPx = isMobile ? outerPad : 16;
  const contentPadBottomPx = 12;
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
  const outerPadBottom = hasBottomGap
    ? "0px"
    : pinBody
      ? `calc(${outerPadBottomPx}px + ${safeBottom})`
      : `${outerPadBottomPx}px`;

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
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        padding: `${outerPadTop}px ${outerPad}px ${outerPadBottom}`,
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      {/* Title row — fixed, never scrolls */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          flexShrink: 0,
          marginBottom: agentScoped ? 12 : (titleGap ?? 24),
          paddingRight: titleRowEndPadding(outerPad),
        }}
      >
        <div className="min-w-0">
          <h4 className="m-0 text-[20px] leading-7 font-semibold text-foreground">
            {title}
          </h4>
          {subtitle ? (
            <p className="mt-1 mb-0 block text-[13px] leading-normal text-muted-foreground">
              {subtitle}
            </p>
          ) : null}
        </div>
        {titleActions && (
          <div
            className={`${DESKTOP_NO_DRAG_CLASS} octop-responsive-actions flex shrink-0 items-center gap-2 pt-0.5`}
          >
            {titleActions}
          </div>
        )}
      </div>

      {agentScoped && (
        <div className="mb-3 min-w-0 shrink-0 rounded-[8px] border border-border bg-card px-4 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] max-md:px-3 max-md:py-2">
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
          borderRadius: 8,
          padding: 0,
          paddingBottom: hasBottomGap
            ? pinBody
              ? `${bottomGap}px`
              : `calc(${bottomGap}px + ${safeBottom})`
            : pinBody
              ? contentPadBottomPx
              : `calc(${contentPadBottomPx}px + ${safeBottom})`,
          // Mobile: never create a page-level horizontal scrollbar; wide
          // tables scroll via table scroll.x inside their own wrapper.
          overflowX: pinBody || isMobile ? "hidden" : "auto",
          overflowY: pinBody ? "hidden" : "auto",
          minHeight: 0,
          minWidth: 0,
          display: pinBody ? "flex" : undefined,
          flexDirection: pinBody ? "column" : undefined,
        }}
      >
        {isMobile && pathTabs && (
          <div className="mb-3 shrink-0">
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
