import { Layout, SidebarInset, SidebarProvider } from "@octop/ui";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useRef,
  type PointerEvent,
} from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import Sidebar from "../Sidebar";
import Header from "../Header";
import PageLoading from "@/components/PageLoading";
import GlobalErrorBoundary from "@/components/ErrorBoundary";
import { ServiceRestartProvider } from "@/context/ServiceRestartContext";
import { BackupOperationProvider } from "@/context/BackupOperationContext";
import { PwaAutoPrompt } from "@/components/PwaInstallPrompt";
import GlobalSearchHost from "@/components/GlobalSearch/GlobalSearchHost";
import {
  routeConfigs,
  resolveSelectedKey,
  FULLSCREEN_PATHS,
  MOBILE_FULLSCREEN_PATHS,
  SELF_HEADER_PATHS,
  isWorkbenchPath,
} from "@/routes";
import {
  CHAT_HISTORY_RAIL_ID,
  TOGGLE_PROJECT_SIDEBAR_EVENT,
  isChatPath,
  isClassicChatPath,
  isProjectPath,
  resolveProjectLayoutMode,
} from "../chatHistoryRail";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useKeyboardOffset } from "@/hooks/useKeyboardOffset";
import { useChatSidebarOpen } from "@/pages/Chat/hooks/useChatSidebarState";
import { EXPAND_CHAT_RAIL_EVENT } from "@/pages/Chat/chatRailEvents";
import RailEdgeControl from "@/components/RailEdgeControl";
import DesktopWindowDragBand from "@/components/DesktopWindowDragBand";
import { useTranslation } from "react-i18next";
import {
  isMacPlatform,
  railShortcutAria,
  railShortcutLabel,
} from "@/utils/railShortcuts";
import { readNavCollapsed, writeNavCollapsed } from "../navCollapsed";
import { EXPANDED_WIDTH, COLLAPSED_WIDTH } from "../sidebarNav";
import {
  applyNavRailWidth,
  NAV_RAIL_SIZE_TRANSITION,
  NAV_WIDTH_MAX,
  navRailShowsCollapsed,
  readNavWidth,
  resolveNavEdgeDrag,
  writeNavWidth,
} from "../navRailWidth";
import { beginPointerDragSession } from "@/hooks/usePointerDragSession";
import RequirePermission from "@/components/RequirePermission";
import { routeNeedsPermission } from "@/utils/permissions";
import { useLayoutMode } from "@/context/LayoutModeContext";
import { useGitHubStarInvite } from "@/hooks/useGitHubStarInvite";
import { useLiveControlNavigation } from "@/components/LiveControl/useLiveControlNavigation";
import { useDashboardPushToast } from "@/hooks/useDashboardPushToast";
import { useRailShortcuts } from "@/hooks/useRailShortcuts";
import { DESKTOP_CHROME_HEIGHT } from "@/utils/desktopChrome";

const Chat = lazy(() => import("@/pages/Chat"));
const WorkbenchPage = lazy(() => import("@/pages/Control/Workbench"));
const ProjectWorkspaceLayout = lazy(() => import("../ProjectWorkspaceLayout"));

const { Content } = Layout;

function getSavedCollapsed(): boolean {
  return readNavCollapsed();
}

/**
 * Chat route wrapper. Intentionally does NOT key on threadId — switching
 * conversations updates URL params only; chatStore + useChat load history
 * per thread without remounting the whole page.
 */
function ChatWithKey() {
  return <Chat />;
}

export default function MainLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const currentPath = location.pathname;
  const selectedKey = resolveSelectedKey(currentPath);
  const isMobile = useIsMobile();
  const { layoutMode, setLayoutMode } = useLayoutMode();
  useDashboardPushToast();
  useLiveControlNavigation();
  useKeyboardOffset();
  const onProjectRoute = isProjectPath(currentPath);
  const onClassicChatRoute = isClassicChatPath(currentPath);
  const isProjectLayout = resolveProjectLayoutMode(currentPath, layoutMode);

  useEffect(() => {
    if (onProjectRoute) {
      setLayoutMode?.("project");
    } else if (onClassicChatRoute) {
      setLayoutMode?.("classic");
    }
  }, [onProjectRoute, onClassicChatRoute, setLayoutMode]);
  const isFullscreen =
    FULLSCREEN_PATHS.has(currentPath) ||
    [...FULLSCREEN_PATHS].some((p) => currentPath.startsWith(p + "/")) ||
    (isMobile && MOBILE_FULLSCREEN_PATHS.has(currentPath));
  const onWorkbench = isWorkbenchPath(currentPath);
  // Web and desktop share one top row, not a native spacer + a page header.
  // Fullscreen keeps that layout but disables window dragging.
  const shellTopBand = isMobile ? 0 : DESKTOP_CHROME_HEIGHT;

  const [collapsed, setCollapsed] = useState(() => getSavedCollapsed());
  const [navWidth, setNavWidth] = useState(
    () => readNavWidth() ?? EXPANDED_WIDTH,
  );
  const [navResizing, setNavResizing] = useState(false);
  const navWidthRef = useRef(navWidth);
  useLayoutEffect(() => {
    navWidthRef.current = navWidth;
  });
  const collapsedRef = useRef(collapsed);
  useLayoutEffect(() => {
    collapsedRef.current = collapsed;
  });
  const navRailRef = useRef<HTMLDivElement>(null);
  const navResizeStartRef = useRef({ x: 0, width: 0 });
  const navPendingWidthRef = useRef<number | null>(null);
  const [chatSidebarOpen, setChatSidebarOpen] = useChatSidebarOpen();
  const [workbenchMounted, setWorkbenchMounted] = useState(() => onWorkbench);

  useEffect(() => {
    if (onWorkbench) {
      setWorkbenchMounted(true);
    }
  }, [onWorkbench]);

  const persistNavCollapsed = useCallback((next: boolean) => {
    setCollapsed(next);
    writeNavCollapsed(next);
  }, []);

  const handleNavResizeStart = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const fromCollapsed = collapsedRef.current;
      const origin = fromCollapsed ? COLLAPSED_WIDTH : navWidthRef.current;
      const savedExpandedWidth = navWidthRef.current;
      const handle = e.currentTarget;
      if (navRailRef.current) navRailRef.current.style.transition = "none";
      setNavResizing(true);
      navResizeStartRef.current = { x: e.clientX, width: origin };
      navPendingWidthRef.current = origin;
      let lastX = e.clientX;

      const previewWidth = (clientX: number) => {
        const raw = origin + clientX - navResizeStartRef.current.x;
        return Math.min(NAV_WIDTH_MAX, Math.max(COLLAPSED_WIDTH, raw));
      };

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: handle,
        cursor: "col-resize",
        onMove: (clientX) => {
          lastX = clientX;
          const next = previewWidth(clientX);
          navPendingWidthRef.current = next;
          if (!navRailShowsCollapsed(next)) navWidthRef.current = next;
          applyNavRailWidth(navRailRef.current, next);
          const showCollapsed = navRailShowsCollapsed(next);
          if (showCollapsed !== collapsedRef.current) {
            collapsedRef.current = showCollapsed;
            setCollapsed(showCollapsed);
          }
        },
        onEnd: () => {
          const decision = resolveNavEdgeDrag({
            originWidth: origin,
            deltaX: lastX - navResizeStartRef.current.x,
          });
          const rail = navRailRef.current;
          const target = decision.collapsed
            ? COLLAPSED_WIDTH
            : (decision.width ?? savedExpandedWidth);
          const preview = navPendingWidthRef.current ?? origin;
          const commit = () => {
            setNavResizing(false);
            if (decision.collapsed) {
              navWidthRef.current = savedExpandedWidth;
              persistNavCollapsed(true);
              return;
            }
            persistNavCollapsed(false);
            const width = decision.width ?? savedExpandedWidth;
            navWidthRef.current = width;
            setNavWidth(width);
            writeNavWidth(width);
          };
          const reduceMotion = window.matchMedia(
            "(prefers-reduced-motion: reduce)",
          ).matches;
          // Width already matches the settled size: commit immediately.
          // A snap arms the transition first so the next width change eases.
          if (!rail || reduceMotion || preview === target) {
            commit();
            return;
          }
          rail.style.transition = NAV_RAIL_SIZE_TRANSITION;
          // One frame with the curve applied, then the width change, so the
          // snap eases instead of jumping in the same style update.
          requestAnimationFrame(() => {
            applyNavRailWidth(rail, target);
            requestAnimationFrame(() => {
              commit();
            });
          });
        },
      });
    },
    [persistNavCollapsed],
  );

  // A content swap re-renders the rail at the collapsed or expanded width.
  // Put the in-progress drag width back before paint.
  useLayoutEffect(() => {
    if (!navResizing) return;
    const width = navPendingWidthRef.current;
    if (width != null) applyNavRailWidth(navRailRef.current, width);
  }, [navResizing, collapsed]);

  /** Mobile header / overlay: simple nav toggle. */
  const toggleCollapsed = useCallback(() => {
    persistNavCollapsed(!collapsed);
  }, [collapsed, persistNavCollapsed]);

  /**
   * Desktop nav edge, matching upstream: expanding the nav while the classic
   * history rail is closed opens both; collapsing the nav leaves history alone.
   */
  const handleNavRailToggle = useCallback(() => {
    if (isProjectLayout) {
      window.dispatchEvent(new Event(TOGGLE_PROJECT_SIDEBAR_EVENT));
      return;
    }
    if (collapsed) {
      persistNavCollapsed(false);
      if (isChatPath(currentPath) && !chatSidebarOpen) {
        setChatSidebarOpen(true);
      }
      return;
    }
    persistNavCollapsed(true);
  }, [
    collapsed,
    chatSidebarOpen,
    currentPath,
    isProjectLayout,
    persistNavCollapsed,
    setChatSidebarOpen,
  ]);

  /**
   * History rail toggle, shared by the nav row button, the rail's own edge
   * pill and ⇧⌘B.
   *
   * Opening from anywhere else lands on /chat first: the rail only exists on
   * that route (classic layout), so toggling it from /tasks would otherwise
   * flip a boolean nobody can see.
   */
  const handleHistoryRailToggle = useCallback(() => {
    if (isProjectLayout) return; // Project mode has one rail; history lives inside it.
    if (isChatPath(currentPath)) {
      if (chatSidebarOpen) {
        setChatSidebarOpen(false);
        return;
      }
      // MainLayout's listener also re-opens the nav when it was collapsed.
      window.dispatchEvent(new Event(EXPAND_CHAT_RAIL_EVENT));
      return;
    }
    window.dispatchEvent(new Event(EXPAND_CHAT_RAIL_EVENT));
    navigate("/chat");
  }, [
    chatSidebarOpen,
    currentPath,
    isProjectLayout,
    navigate,
    setChatSidebarOpen,
  ]);

  useRailShortcuts({
    onToggleNav: isMobile ? toggleCollapsed : handleNavRailToggle,
    onToggleHistory: handleHistoryRailToggle,
  });

  // When switching to mobile, always collapse; restore saved preference on desktop
  useEffect(() => {
    if (isMobile) {
      setCollapsed(true);
    } else {
      setCollapsed(getSavedCollapsed());
    }
  }, [isMobile]);

  // Escape closes whichever mobile rail is covering the page. Desktop rails
  // stay put: there they are part of the layout, not an overlay.
  useEffect(() => {
    if (!isMobile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Dialogs (and the composer's popovers) close first, on their own.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        return;
      }
      if (chatSidebarOpen && isChatPath(currentPath)) {
        setChatSidebarOpen(false);
        return;
      }
      if (!collapsed) setCollapsed(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chatSidebarOpen, collapsed, currentPath, isMobile, setChatSidebarOpen]);

  // On mobile, collapse sidebar when navigating to a new page
  useEffect(() => {
    if (isMobile) {
      setCollapsed(true);
    }
  }, [currentPath, isMobile]);

  // Listen for custom event from ChatPage mobile header to toggle the global
  // navigation sidebar (since the global Header is hidden on mobile fullscreen).
  useEffect(() => {
    const handler = () => setCollapsed((prev) => !prev);
    window.addEventListener("octop:toggle-nav", handler);
    return () => window.removeEventListener("octop:toggle-nav", handler);
  }, []);

  // Chat history rail expand: if nav is also collapsed, open both rails.
  // Project layout has no second rail — ProjectSidebar owns history.
  useEffect(() => {
    if (isProjectLayout) return;
    const handler = () => {
      setChatSidebarOpen(true);
      if (collapsed) {
        persistNavCollapsed(false);
      }
    };
    window.addEventListener(EXPAND_CHAT_RAIL_EVENT, handler);
    return () => window.removeEventListener(EXPAND_CHAT_RAIL_EVENT, handler);
  }, [collapsed, isProjectLayout, persistNavCollapsed, setChatSidebarOpen]);

  const handleRouteErrorHome = useCallback(() => {
    navigate(isProjectLayout ? "/projects" : "/chat");
  }, [isProjectLayout, navigate]);

  const routes = (
    <GlobalErrorBoundary
      resetKey={currentPath}
      compact
      onHome={handleRouteErrorHome}
    >
      <Suspense fallback={<PageLoading />}>
        <Routes>
          {routeConfigs.map((rc) => {
            let el = rc.useWrapper ? <ChatWithKey /> : rc.element;
            if (!rc.useWrapper && routeNeedsPermission(rc.path)) {
              el = <RequirePermission>{el}</RequirePermission>;
            }
            return <Route key={rc.path} path={rc.path} element={el} />;
          })}
        </Routes>
      </Suspense>
    </GlobalErrorBoundary>
  );

  const isChatRoute = isChatPath(currentPath);
  const [guideReadyFor, setGuideReadyFor] = useState<number | null>(null);
  useGitHubStarInvite(
    currentPath,
    guideReadyFor,
    isChatRoute &&
      !(isMobile && (!collapsed || (!isProjectLayout && chatSidebarOpen))),
  );

  useEffect(() => {
    document.documentElement.classList.toggle("octop-chat-open", isChatRoute);
    return () => {
      document.documentElement.classList.remove("octop-chat-open");
    };
  }, [isChatRoute]);

  const stageBody = (
    <>
      <PwaAutoPrompt />
      <GlobalSearchHost />

      {workbenchMounted && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
            display: onWorkbench ? "flex" : "none",
            flexDirection: "column",
          }}
        >
          <RequirePermission>
            <Suspense fallback={<PageLoading />}>
              <WorkbenchPage isVisible={onWorkbench} />
            </Suspense>
          </RequirePermission>
        </div>
      )}

      {/* Keep Routes mounted when visiting Workbench so leaving/re-entering
      does not remount every lazy page (lag + lost UI state). */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "hidden",
          display: onWorkbench ? "none" : "flex",
          flexDirection: "column",
        }}
      >
        {isFullscreen ? (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            {routes}
          </div>
        ) : (
          <div className="page-content">{routes}</div>
        )}
      </div>
    </>
  );

  if (isProjectLayout) {
    return (
      <ServiceRestartProvider>
        <BackupOperationProvider>
          <div
            className="octop-window-shell"
            style={
              {
                height: "100%",
                boxSizing: "border-box",
                paddingLeft: "env(safe-area-inset-left, 0px)",
                paddingRight: "env(safe-area-inset-right, 0px)",
                display: "flex",
                flexDirection: "column",
                background: "var(--sidebar)",
                overflow: "hidden",
                position: "relative",
                "--octop-shell-top-band": `${shellTopBand}px`,
              } as React.CSSProperties
            }
          >
            {shellTopBand > 0 && <DesktopWindowDragBand position="absolute" />}
            <Suspense fallback={<PageLoading />}>
              <ProjectWorkspaceLayout>{stageBody}</ProjectWorkspaceLayout>
            </Suspense>
          </div>
        </BackupOperationProvider>
      </ServiceRestartProvider>
    );
  }

  return (
    <ServiceRestartProvider>
      <BackupOperationProvider>
        {/* Shell column: the window's title band floats over the workbench row,
            so every column paints its own surface to the top edge. */}
        <div
          className="octop-window-shell"
          data-chat-rail={
            isChatRoute && !isProjectLayout && chatSidebarOpen
              ? "open"
              : "closed"
          }
          style={
            {
              height: "100%",
              boxSizing: "border-box",
              /* iOS PWA landscape sides. Top is owned by Header (#664/#746),
                 bottom is handled per-surface. */
              paddingLeft: "env(safe-area-inset-left, 0px)",
              paddingRight: "env(safe-area-inset-right, 0px)",
              display: "flex",
              flexDirection: "column",
              background: "var(--sidebar)",
              transition: "background 200ms cubic-bezier(0.22, 1, 0.36, 1)",
              overflow: "hidden",
              position: "relative",
              /* The title row's height, for columns that paint their own
                 surface behind it (see the band below). */
              "--octop-shell-top-band": `${shellTopBand}px`,
            } as React.CSSProperties
          }
        >
          {/* macOS only: one drag strip across the top band. Windows drags
              from the caption menu row, not from the page. */}
          {shellTopBand > 0 && <DesktopWindowDragBand position="absolute" />}

          <SidebarProvider
            open={!collapsed}
            onOpenChange={(nextOpen) => persistNavCollapsed(!nextOpen)}
            isMobile={isMobile}
            className="flex min-h-0 flex-1 flex-row overflow-hidden"
          >
            {/* Mobile overlay backdrop */}
            {isMobile && (
              <div
                aria-hidden={collapsed}
                onClick={collapsed ? undefined : toggleCollapsed}
                className={
                  collapsed
                    ? "pointer-events-none fixed inset-0 z-99 bg-black/40 opacity-0 transition-opacity duration-200 ease-out"
                    : "pointer-events-auto fixed inset-0 z-99 bg-black/40 opacity-100 transition-opacity duration-200 ease-out"
                }
              />
            )}

            <div
              style={{
                position: "relative",
                flexShrink: 0,
                alignSelf: "stretch",
                display: "flex",
                minHeight: 0,
              }}
            >
              <Sidebar
                onGuideReady={setGuideReadyFor}
                selectedKey={selectedKey}
                collapsed={collapsed}
                onToggle={toggleCollapsed}
                onNavFold={handleNavRailToggle}
                isMobile={isMobile}
                expandedWidth={navWidth}
                resizing={navResizing}
                railRef={navRailRef}
              />
              {!isMobile && (
                <RailEdgeControl
                  expanded={!collapsed}
                  onToggle={handleNavRailToggle}
                  side="end"
                  label={
                    collapsed
                      ? t("layout.expandNav", "展开导航栏")
                      : t("layout.collapseNav", "收起导航栏")
                  }
                  hint={`${
                    collapsed
                      ? t("layout.expandNav", "展开导航栏")
                      : t("layout.collapseNav", "收起导航栏")
                  } (${railShortcutLabel("toggle-nav", isMacPlatform())})`}
                  shortcut={railShortcutAria("toggle-nav")}
                  onResizeStart={handleNavResizeStart}
                  resizeLabel={t("layout.resizeNav", "调整导航栏宽度")}
                />
              )}
            </div>

            {isChatRoute && !isProjectLayout && (
              <div
                id={CHAT_HISTORY_RAIL_ID}
                style={{
                  flexShrink: 0,
                  display: "flex",
                  alignSelf: "stretch",
                  minHeight: 0,
                  height: "100%",
                  position: "relative",
                }}
              />
            )}

            {/* Right column: mobile header (if any) + inset page content */}
            <SidebarInset
              as="div"
              className="relative flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden bg-background"
              style={{ position: "relative" }}
            >
              {isMobile &&
                !(
                  SELF_HEADER_PATHS.has(currentPath) ||
                  [...SELF_HEADER_PATHS].some((p) =>
                    currentPath.startsWith(p + "/"),
                  )
                ) && (
                  <Header
                    selectedKey={selectedKey}
                    collapsed={collapsed}
                    onToggle={toggleCollapsed}
                    isMobile={isMobile}
                  />
                )}

              <Layout
                className="octop-inset-frame"
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                  minWidth: 0,
                  minHeight: 0,
                }}
              >
                <Content
                  className="page-container"
                  style={{
                    /* Chat cards paint their own fill. An opaque page container
                       would cover the shell and flash white when the dock closes. */
                    background: isChatRoute
                      ? "transparent"
                      : "var(--background)",
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    minHeight: 0,
                  }}
                >
                  {stageBody}
                </Content>
              </Layout>
            </SidebarInset>
          </SidebarProvider>
        </div>
      </BackupOperationProvider>
    </ServiceRestartProvider>
  );
}
