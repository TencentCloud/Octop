import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LiveControlButton from "../components/LiveControl/LiveControlButton";
import AvatarDropdown from "../components/AvatarDropdown";
import CurrentVersionBadge from "../components/CurrentVersionBadge";
import { PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { SidebarContent, SidebarFooter, SidebarHeader, cn } from "@octop/ui";
import { useTheme } from "../context/ThemeContext";
import { useLayoutMode } from "../context/LayoutModeContext";
import { useDesktopChromeStyle } from "../hooks/useDesktopChrome";
import { useUserRole } from "../hooks/useUserRole";
import { useCurrentUser, useSetCurrentUser } from "../hooks/useCurrentUser";
import { useUpdateStatus } from "../hooks/useUpdateStatus";
import { useServerCapabilities } from "../hooks/useServerCapabilities";
import { EXPAND_CHAT_RAIL_EVENT } from "../pages/Chat/chatRailEvents";
import {
  CHAT_HISTORY_RAIL_ID,
  OPEN_NAV_RECORDS_EVENT,
  isChatPath,
} from "./chatHistoryRail";
import type { MinimalNavPane } from "./layoutModeStorage";
import SidebarCollapsedIconNav from "./SidebarCollapsedIconNav";
import SidebarMinimalPaneToggle from "./SidebarMinimalPaneToggle";
import { useChatSidebarOpen } from "../pages/Chat/hooks/useChatSidebarState";
import {
  isMacPlatform,
  railShortcutAria,
  railShortcutLabel,
} from "../utils/railShortcuts";
import { preferencesApi } from "../api/modules/preferences";
import { pluginsApi, type PluginAppItem } from "../api/modules/plugins";
import { PLUGINS_CHANGED_EVENT } from "../pages/Admin/Plugins/pluginsEvents";
import { publicUrl } from "../utils/publicUrl";
import { useBranding, wordmark, brandMark } from "../context/branding";
import {
  COLLAPSED_WIDTH,
  EXPANDED_WIDTH,
  buildNavSections,
  navSectionLabel,
  type NavSection,
} from "./sidebarNav";
import { sectionsFromLayout, type SidebarNavLayout } from "./sidebarNavLayout";
import { NAV_RAIL_SIZE_TRANSITION } from "./navRailWidth";
import SidebarNavCustomizer from "./SidebarNavCustomizer";
import OnboardingGuide from "../components/OnboardingGuide";
import { historyRailLabels, NavList } from "./sidebarHistoryNav";

const MinimalRecordsHost = lazy(() => import("./MinimalRecordsHost"));

const NAV_GROUPS_STORAGE_KEY = "octop:sidebar-nav-groups";
const LEGACY_COLLAPSED_GROUP_IDS: Record<string, string> = {
  "nav.settings": "settings",
  "nav.control": "control",
  "nav.admin": "admin",
};

function loadCollapsedGroups(): Set<string> {
  try {
    const raw = localStorage.getItem(NAV_GROUPS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(
        parsed
          .filter((x): x is string => typeof x === "string")
          .map((id) => LEGACY_COLLAPSED_GROUP_IDS[id] ?? id),
      );
    }
  } catch {
    /* ignore */
  }
  return new Set();
}

function saveCollapsedGroups(collapsed: Set<string>) {
  try {
    localStorage.setItem(
      NAV_GROUPS_STORAGE_KEY,
      JSON.stringify([...collapsed]),
    );
  } catch {
    /* ignore */
  }
}

function useNavGroupCollapse(navSections: NavSection[], selectedKey: string) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() =>
    loadCollapsedGroups(),
  );
  const activeGroupId = navSections.find(
    (section) =>
      section.id && section.items.some((item) => item.key === selectedKey),
  )?.id;

  const toggleGroup = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      saveCollapsedGroups(next);
      return next;
    });
  }, []);

  const isGroupCollapsed = useCallback(
    (groupId: string) => collapsedGroups.has(groupId),
    [collapsedGroups],
  );

  useEffect(() => {
    if (!activeGroupId) return;
    setCollapsedGroups((prev) => {
      if (!prev.has(activeGroupId)) return prev;
      const next = new Set(prev);
      next.delete(activeGroupId);
      saveCollapsedGroups(next);
      return next;
    });
  }, [activeGroupId, selectedKey]);

  return { toggleGroup, isGroupCollapsed };
}

interface SidebarProps {
  onGuideReady?: (userId: number | null) => void;
  selectedKey: string;
  collapsed: boolean;
  onToggle: () => void;
  /** Desktop brand-row fold. Falls back to `onToggle`. */
  onNavFold?: () => void;
  isMobile?: boolean;
  /** Expanded rail width in pixels. Ignored while collapsed. */
  expandedWidth?: number;
  /** True while the user is dragging the rail edge. */
  resizing?: boolean;
  railRef?: Ref<HTMLDivElement>;
}

export default function Sidebar({
  onGuideReady,
  selectedKey,
  collapsed,
  onToggle,
  onNavFold,
  isMobile,
  expandedWidth = EXPANDED_WIDTH,
  resizing = false,
  railRef,
}: SidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const { isDark } = useTheme();
  const branding = useBranding();
  const role = useUserRole();
  const user = useCurrentUser();
  const setUser = useSetCurrentUser();
  const { hasUpdate } = useUpdateStatus();
  const { mobileEnabled } = useServerCapabilities();
  const { layoutMode, minimalPane, setMinimalPane } = useLayoutMode();
  const isMinimal = layoutMode === "minimal";
  const onChatPath = isChatPath(location.pathname);
  const [chatSidebarOpen, setChatSidebarOpen] = useChatSidebarOpen();
  const showChatRailToggle = !isMinimal;
  const chatRailOpen = showChatRailToggle && onChatPath && chatSidebarOpen;
  const [pluginApps, setPluginApps] = useState<PluginAppItem[]>([]);
  const locale = i18n.resolvedLanguage || i18n.language;
  const catalog = useMemo(
    () => buildNavSections(user, { mobileEnabled, pluginApps, locale }),
    [user, mobileEnabled, pluginApps, locale],
  );
  const [savedLayout, setSavedLayout] = useState<SidebarNavLayout | null>(null);
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const onboardingChecked = useRef(false);
  const [guideDoneFor, setGuideDoneFor] = useState<number | null>(null);
  useEffect(() => {
    onGuideReady?.(onboardingOpen ? null : guideDoneFor);
  }, [guideDoneFor, onboardingOpen, onGuideReady]);
  const navSections = useMemo(
    () => sectionsFromLayout(catalog, savedLayout),
    [catalog, savedLayout],
  );
  const { toggleGroup, isGroupCollapsed } = useNavGroupCollapse(
    navSections,
    selectedKey,
  );

  useEffect(() => {
    if (!user) {
      setPluginApps([]);
      return;
    }
    let cancelled = false;
    const loadPluginApps = () => {
      void pluginsApi
        .listApps()
        .then((apps) => {
          if (!cancelled) setPluginApps(apps);
        })
        .catch(() => {
          /* plugin apps are optional */
        });
    };
    loadPluginApps();
    window.addEventListener(PLUGINS_CHANGED_EVENT, loadPluginApps);
    return () => {
      cancelled = true;
      window.removeEventListener(PLUGINS_CHANGED_EVENT, loadPluginApps);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void preferencesApi
      .get()
      .then((prefs) => {
        if (cancelled) return;
        setSavedLayout(prefs.sidebar_nav ?? null);
        setGuideDoneFor(prefs.onboarding_completed ? user.id : null);
        // Open the welcome guide once per session for users who have not
        // finished or skipped it yet.
        if (!onboardingChecked.current) {
          onboardingChecked.current = true;
          if (!prefs.onboarding_completed) setOnboardingOpen(true);
        }
      })
      .catch(() => {
        /* keep the default nav */
      });
    return () => {
      cancelled = true;
    };
  }, [user]);
  const isRailCollapsed = collapsed && !isMobile;
  const desktopChrome = useDesktopChromeStyle();
  // macOS traffic lights sit above the brand; Windows already has its own
  // caption row, so the logo starts at the top of the rail.
  const reserveTrafficLightBand = desktopChrome === "mac";
  const wordmarkSrc = wordmark(branding, isDark);

  const selectMinimalPane = useCallback(
    (pane: MinimalNavPane, opts?: { expand?: boolean }) => {
      setMinimalPane(pane);
      if (opts?.expand && collapsed) {
        onToggle();
      }
    },
    [collapsed, onToggle, setMinimalPane],
  );

  // Pane choice is user-controlled; do not flip 记录/设置 when the route changes.
  // Both records-open events map to the same pane switch in minimal mode.
  useEffect(() => {
    if (!isMinimal) return;
    const handler = () => {
      selectMinimalPane("records", { expand: true });
    };
    window.addEventListener(OPEN_NAV_RECORDS_EVENT, handler);
    window.addEventListener(EXPAND_CHAT_RAIL_EVENT, handler);
    return () => {
      window.removeEventListener(OPEN_NAV_RECORDS_EVENT, handler);
      window.removeEventListener(EXPAND_CHAT_RAIL_EVENT, handler);
    };
  }, [isMinimal, selectMinimalPane]);

  const handleNavigate = (path: string) => {
    // When navigating to /chat, preserve the current chatId in the URL so the
    // Chat component is not remounted (key stays the same) and the user stays
    // on their most recent conversation instead of seeing a blank welcome screen.
    if (path === "/chat" && window.location.pathname.startsWith("/chat/")) {
      if (isMobile) onToggle();
      return;
    }
    navigate(path);
    if (isMobile) onToggle();
  };

  const centerDrawerLogo = isMobile && !branding.show_version;
  const brandInner = (
    <>
      <img
        src={
          isRailCollapsed
            ? (brandMark(branding) ?? publicUrl("logo_mark.svg"))
            : wordmarkSrc
        }
        alt="Octop"
        data-slot={isRailCollapsed ? "sidebar-brand-mark-collapsed" : undefined}
        className={
          isRailCollapsed
            ? "shrink-0 transition-opacity duration-150 group-hover/brand:opacity-0 group-focus-within/brand:opacity-0"
            : undefined
        }
        style={{
          height: isRailCollapsed ? 26 : isMobile ? 38 : 36,
          width: "auto",
          maxWidth: isRailCollapsed
            ? 36
            : centerDrawerLogo
              ? "calc(100% - 80px)"
              : isMobile
                ? 190
                : "100%",
          minWidth: 0,
          flex: isRailCollapsed ? "0 0 auto" : "0 1 auto",
          objectFit: "contain",
          objectPosition: "left center",
          display: "block",
        }}
      />
      {!isRailCollapsed && !isMobile && branding.show_version && (
        /* Let the version badges shrink without squeezing the wordmark. */
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <CurrentVersionBadge isMobile={isMobile} />
        </div>
      )}
    </>
  );

  const userFooter = (
    <div
      style={{
        flexShrink: 0,
        // Collapsed avatar is centered, so its left gap is half the leftover
        // rail width. The same gap sits under it. 32px is `.accountAvatar`.
        padding: isRailCollapsed
          ? `10px 0 calc((max(${COLLAPSED_WIDTH}px, var(--window-controls-inset-start, 0px)) - 32px) / 2)`
          : "10px 12px",
        display: "flex",
        flexDirection: isRailCollapsed ? "column" : "row",
        alignItems: "center",
        gap: 4,
      }}
    >
      <LiveControlButton
        className={isRailCollapsed ? undefined : "order-last"}
        onOpen={isMobile && !collapsed ? onToggle : undefined}
      />
      <AvatarDropdown
        user={user}
        onUserChange={setUser}
        placement="sidebar"
        compact={isRailCollapsed}
        onBeforeOpenSettings={isMobile && !collapsed ? onToggle : undefined}
        onCustomizeNav={() => setCustomizerOpen(true)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
      />
    </div>
  );

  const customizer = (
    <SidebarNavCustomizer
      open={customizerOpen}
      catalog={catalog}
      layout={savedLayout}
      onClose={() => setCustomizerOpen(false)}
      onSaved={setSavedLayout}
    />
  );

  const onboarding = (
    <OnboardingGuide
      open={onboardingOpen}
      onCompleted={() => setGuideDoneFor(user?.id ?? null)}
      onClose={() => setOnboardingOpen(false)}
    />
  );

  const primaryItems = navSections.find((section) => !section.id)?.items ?? [];
  const namedSections = navSections.filter((section) => section.id);
  const firstNamed = namedSections[0];
  const settingsPaneLabel = firstNamed ? navSectionLabel(firstNamed, t) : null;
  const visibleGroupedSections = namedSections.filter(
    (section) =>
      !(section.id && isGroupCollapsed(section.id)) && section.items.length > 0,
  );
  const visibleCollapsedSections = navSections.filter(
    (section) =>
      !(section.id && isGroupCollapsed(section.id)) && section.items.length > 0,
  );

  useEffect(() => {
    if (isMinimal && !settingsPaneLabel && minimalPane === "settings") {
      setMinimalPane("records");
    }
  }, [isMinimal, settingsPaneLabel, minimalPane, setMinimalPane]);

  const handleToggleChatRail = useCallback(() => {
    if (onChatPath && chatSidebarOpen) {
      setChatSidebarOpen(false);
      return;
    }
    window.dispatchEvent(new Event(EXPAND_CHAT_RAIL_EVENT));
    setChatSidebarOpen(true);
    if (!onChatPath) navigate("/chat");
  }, [chatSidebarOpen, navigate, onChatPath, setChatSidebarOpen]);

  const paneToggle = settingsPaneLabel ? (
    <SidebarMinimalPaneToggle
      settingsLabel={settingsPaneLabel}
      minimalPane={minimalPane}
      collapsed={isRailCollapsed}
      onSelect={selectMinimalPane}
    />
  ) : null;

  const closedHistoryRail = historyRailLabels(t, false);
  const expandChatRail =
    showChatRailToggle && !chatRailOpen
      ? {
          label: closedHistoryRail.label,
          hint: closedHistoryRail.hint,
          shortcut: railShortcutAria("toggle-history"),
          onExpand: handleToggleChatRail,
        }
      : undefined;

  const classicNavBody = isRailCollapsed ? (
    <SidebarCollapsedIconNav
      sections={visibleCollapsedSections}
      selectedKey={selectedKey}
      onNavigate={handleNavigate}
      role={role}
      hasUpdate={hasUpdate}
      t={t}
      expandChatRail={expandChatRail}
    />
  ) : (
    <NavList
      sections={navSections}
      selectedKey={selectedKey}
      onNavigate={handleNavigate}
      onToggleChatRail={handleToggleChatRail}
      showChatRailToggle={showChatRailToggle}
      chatRailOpen={chatRailOpen}
      isMobile={isMobile}
      isGroupCollapsed={isGroupCollapsed}
      toggleGroup={toggleGroup}
    />
  );

  const minimalNavBody = (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {isRailCollapsed ? (
        <div style={{ flexShrink: 0 }}>
          <SidebarCollapsedIconNav
            items={primaryItems}
            selectedKey={selectedKey}
            onNavigate={handleNavigate}
            role={role}
            hasUpdate={hasUpdate}
            t={t}
          />
          {paneToggle}
          {minimalPane === "settings" ? (
            <SidebarCollapsedIconNav
              sections={visibleGroupedSections}
              selectedKey={selectedKey}
              onNavigate={handleNavigate}
              role={role}
              hasUpdate={hasUpdate}
              t={t}
            />
          ) : null}
        </div>
      ) : (
        <>
          <div className="shrink-0">
            <NavList
              sections={navSections}
              selectedKey={selectedKey}
              onNavigate={handleNavigate}
              isMobile={isMobile}
              isGroupCollapsed={isGroupCollapsed}
              toggleGroup={toggleGroup}
              sectionFilter="primary"
            />
            {paneToggle}
          </div>
          <div
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            hidden={minimalPane !== "settings"}
          >
            <NavList
              sections={navSections}
              selectedKey={selectedKey}
              onNavigate={handleNavigate}
              isMobile={isMobile}
              isGroupCollapsed={isGroupCollapsed}
              toggleGroup={toggleGroup}
              sectionFilter="grouped"
              hideHeaderIds={
                firstNamed?.id ? new Set([firstNamed.id]) : undefined
              }
            />
          </div>
        </>
      )}
      {/*
        Chat route: empty mount point — Chat portals live sessions here.
        Other routes: MinimalRecordsHost keeps expert/session nav available.
      */}
      <div
        id={CHAT_HISTORY_RAIL_ID}
        className="flex min-h-0 flex-1 flex-col overflow-hidden [[hidden]]:hidden!"
        hidden={isRailCollapsed || minimalPane !== "records"}
      >
        {!onChatPath ? (
          <Suspense fallback={null}>
            <MinimalRecordsHost />
          </Suspense>
        ) : null}
      </div>
    </div>
  );

  const navScrollBody = isMinimal ? minimalNavBody : classicNavBody;

  // Mobile: fixed overlay drawer
  if (isMobile) {
    return (
      <div
        className="border-r border-sidebar-border bg-sidebar motion-reduce:transition-none!"
        style={{
          position: "fixed",
          top: 0,
          bottom: 0,
          left: 0,
          height: "auto",
          width: EXPANDED_WIDTH,
          boxSizing: "border-box",
          paddingLeft: "env(safe-area-inset-left, 0px)",
          zIndex: 100,
          display: "flex",
          flexDirection: "column",
          transform: collapsed ? "translateX(-100%)" : "translateX(0)",
          transition: "transform 320ms cubic-bezier(0.22, 1, 0.36, 1)",
          boxShadow: collapsed ? "none" : "4px 0 24px rgba(0,0,0,0.12)",
        }}
      >
        <div
          style={{
            // Match Header: iOS PWA draws under the status bar (#664).
            height: "calc(56px + env(safe-area-inset-top, 0px))",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            position: "relative",
            padding: centerDrawerLogo
              ? "env(safe-area-inset-top, 0px) 12px 0"
              : "env(safe-area-inset-top, 0px) 12px 0 16px",
            boxSizing: "border-box",
            flexShrink: 0,
            gap: 8,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: centerDrawerLogo ? "center" : undefined,
              gap: 6,
              minWidth: 0,
              flex: 1,
            }}
          >
            {brandInner}
          </div>
          <button
            type="button"
            onClick={onToggle}
            aria-label={t("nav.collapseSidebar")}
            className={cn(
              "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
              centerDrawerLogo && "absolute right-3",
            )}
          >
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>

        <div
          style={{
            flex: 1,
            overflow:
              isMinimal && minimalPane === "records" ? "hidden" : "auto",
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          {navScrollBody}
        </div>

        <div
          style={{
            paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
          }}
        >
          {userFooter}
          {customizer}
          {onboarding}
        </div>
      </div>
    );
  }

  const navFoldLabel = t(
    collapsed ? "layout.expandNav" : "layout.collapseNav",
    collapsed ? "展开导航栏" : "收起导航栏",
  );
  const navFoldHint = `${navFoldLabel} (${railShortcutLabel("toggle-nav", isMacPlatform())})`;
  const navFoldButton = isRailCollapsed ? (
    <button
      type="button"
      className={cn(
        "absolute top-1/2 left-1/2 z-1 inline-flex size-7 -translate-x-1/2 -translate-y-1/2 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-sidebar p-0 text-muted-foreground opacity-0 transition-[opacity,color,background-color] duration-150",
        "hover:bg-sidebar-accent hover:text-foreground",
        "focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "group-hover/brand:opacity-100 group-focus-within/brand:opacity-100",
        "[@media(hover:none)]:opacity-100",
      )}
      onClick={onNavFold ?? onToggle}
      aria-expanded={false}
      aria-label={navFoldLabel}
      aria-keyshortcuts={railShortcutAria("toggle-nav")}
      title={navFoldHint}
    >
      <PanelLeftOpen size={16} strokeWidth={1.8} aria-hidden />
    </button>
  ) : (
    <button
      type="button"
      className="ml-auto inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={onNavFold ?? onToggle}
      aria-expanded={!collapsed}
      aria-label={navFoldLabel}
      aria-keyshortcuts={railShortcutAria("toggle-nav")}
      title={navFoldHint}
    >
      <PanelLeftClose size={16} strokeWidth={1.8} aria-hidden />
    </button>
  );

  // Desktop: sidebar-01 collapsible rail with icon-only collapsed mode.
  // Expanded: fold control sits in the brand row, right of the version.
  // Collapsed: hovering the logo reveals the expand control over the mark.
  return (
    <div className="relative z-3 flex min-h-0 shrink-0 self-stretch">
      <div
        ref={railRef}
        data-slot="sidebar-nav-rail"
        className="motion-reduce:transition-none!"
        style={{
          width: isRailCollapsed ? COLLAPSED_WIDTH : expandedWidth,
          // On macOS the collapsed rail is the traffic-light column.
          // Icons, logo and footer center on it; the shell centers the
          // lights on the same line.
          minWidth: `max(${
            isRailCollapsed ? COLLAPSED_WIDTH : expandedWidth
          }px, var(--window-controls-inset-start, 0px))`,
          background: "var(--sidebar)",
          transition: resizing ? "none" : NAV_RAIL_SIZE_TRANSITION,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          alignSelf: "stretch",
          minHeight: 0,
        }}
      >
        <SidebarHeader className="gap-0 p-0">
          {/* macOS only: room for the traffic lights. Windows caption is a
              separate full-width row above the shell, so no blank here. */}
          {reserveTrafficLightBand ? (
            <div
              className="relative box-border h-7 flex-[0_0_28px]"
              aria-hidden
            />
          ) : null}
          <div
            data-slot="sidebar-brand-row"
            className={cn(
              "relative flex min-w-0 shrink-0 items-center",
              isRailCollapsed
                ? reserveTrafficLightBand
                  ? "min-h-10 justify-center px-0 pt-2.5 pb-3"
                  : "min-h-12 justify-center px-0 pt-2.5 pb-3"
                : reserveTrafficLightBand
                  ? "min-h-10 gap-1.5 py-2.5 pr-1.5 pl-3.5"
                  : "h-14.5 gap-1.5 py-2.5 pr-1.5 pl-3.5",
            )}
          >
            {isRailCollapsed ? (
              <div className="group/brand relative flex size-9 shrink-0 items-center justify-center">
                {brandInner}
                {navFoldButton}
              </div>
            ) : (
              <>
                {brandInner}
                {navFoldButton}
              </>
            )}
          </div>
        </SidebarHeader>
        <SidebarContent
          className={cn("gap-0", isRailCollapsed && "octop-no-scrollbar")}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY:
              isMinimal && minimalPane === "records" ? "hidden" : "auto",
            overflowX: "hidden",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {navScrollBody}
        </SidebarContent>

        <SidebarFooter className="gap-0 p-0">{userFooter}</SidebarFooter>
        {customizer}
        {onboarding}
      </div>
    </div>
  );
}
