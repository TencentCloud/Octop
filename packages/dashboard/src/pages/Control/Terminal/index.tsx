import {
  useEffect,
  useRef,
  useCallback,
  useState,
  useMemo,
  memo,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Button, Dropdown, Tooltip, cn, type MenuProps } from "@octop/ui";
import {
  Plus,
  SquareTerminal,
  SquareDashedBottom,
  Loader,
  Palette,
  Bot,
  RefreshCw,
  X,
} from "lucide-react";
import { ChromeTabBar } from "@/components/ChromeTabBar";
import AiPanel from "./components/AiPanel";
import TerminalView, {
  type TerminalViewHandle,
} from "./components/TerminalView";
import {
  useTerminal,
  type TerminalCallbacks,
  type TerminalConnState,
} from "./useTerminal";
import { createTerminalOutputBuffer } from "./terminalOutputBuffer";
import {
  TERMINAL_THEMES,
  TERMINAL_THEME_STORAGE_KEY,
  DEFAULT_THEME,
  SEAMLESS_THEME_KEY,
  getSeamlessTerminalTheme,
  getTerminalTheme,
  type TerminalThemeDefinition,
} from "./terminalThemes";
import { useTheme } from "@/context/ThemeContext";
import { formatOpsEnsureError, useOpsEngineer } from "./useOpsEngineer";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  readAssistantPlacement,
  type AssistantPlacement,
} from "@/components/AssistantFrame/AssistantFrame";

const TAB_LEAD_ICON_CLASS = "shrink-0 text-muted-foreground";
const THEME_MENU_ITEM_CLASS = "flex items-center gap-2 text-[13px]";
const TAB_ACTION_BTN_CLASS = "size-5.5 min-w-5.5 p-0";

const AI_PANEL_LAYOUT_KEY = "octop:terminal-ai-layout-v2";
const TERMINAL_PLACEMENTS = ["bottom", "right", "float"] as const;

function ConnBadge({ state }: { state: TerminalConnState }) {
  const { t } = useTranslation();
  // Match BrowserViewer tab leading icon: fixed size, gray by default.
  const iconProps = {
    size: 11 as const,
    strokeWidth: 2 as const,
    className: TAB_LEAD_ICON_CLASS,
    "aria-hidden": true as const,
  };
  if (state === "connected") {
    return (
      <Tooltip title={t("terminal.connected")}>
        <SquareTerminal {...iconProps} />
      </Tooltip>
    );
  }
  if (state === "connecting" || state === "reconnecting") {
    return (
      <Tooltip
        title={t(
          state === "reconnecting"
            ? "terminal.reconnecting"
            : "terminal.connecting",
        )}
      >
        <Loader
          {...iconProps}
          className={cn("animate-spin", TAB_LEAD_ICON_CLASS)}
        />
      </Tooltip>
    );
  }
  return (
    <Tooltip title={t("terminal.disconnected")}>
      <SquareDashedBottom {...iconProps} />
    </Tooltip>
  );
}

/**
 * TerminalTab renders a single terminal session.
 *
 * Key design: the `onOutput` callback is stored in a ref so it is always
 * up-to-date even after TerminalView mounts its xterm instance. This avoids
 * a race condition where connect() is called before xterm is ready.
 */
const TerminalTab = memo(function TerminalTab({
  sessionId,
  isActive,
  isPageVisible,
  connState,
  onConnStateChange,
  sendInput,
  sendResize,
  connect,
  unbind,
  onReconnect,
  themeDefinition,
  agentId,
  workspaceId = null,
  seamless = false,
  onOutputCapture,
}: {
  sessionId: string;
  isActive: boolean;
  /** Mirrors the TerminalPage isVisible prop so we can re-fit on page show. */
  isPageVisible: boolean;
  /** Current connection state — drives the reconnect overlay. */
  connState: TerminalConnState;
  onConnStateChange: (id: string, state: TerminalConnState) => void;
  sendInput: (id: string, data: string) => void;
  sendResize: (id: string, cols: number, rows: number) => void;
  connect: (
    id: string,
    agentId: string,
    cbs: TerminalCallbacks,
    workspaceId?: string | null,
  ) => void;
  unbind: (id: string, cbs: TerminalCallbacks) => void;
  onReconnect: (id: string) => void;
  themeDefinition: TerminalThemeDefinition;
  /** 运维工程师。终端进程挂在这个 agent 的工作区上。 */
  agentId: string;
  /** Optional project workspace directory override. */
  workspaceId?: string | null;
  /** Blend transparently into the host card surface. */
  seamless?: boolean;
  /** Capture PTY output for AI autopilot heuristics. */
  onOutputCapture?: (sessionId: string, data: string) => void;
}) {
  const { t } = useTranslation();
  // termRef is set by TerminalView once xterm is initialised
  const termRef = useRef<TerminalViewHandle | null>(null);

  // Track whether the WS has been connected already
  const connectedRef = useRef(false);
  const callbacksRef = useRef<TerminalCallbacks | null>(null);

  const handleData = useCallback(
    (data: string) => {
      sendInput(sessionId, data);
    },
    [sendInput, sessionId],
  );

  const handleResize = useCallback(
    (cols: number, rows: number) => {
      sendResize(sessionId, cols, rows);
    },
    [sendResize, sessionId],
  );

  // Called by TerminalView after xterm is open — this is the right time to
  // open the WebSocket because the xterm write handle is now available.
  const handleTerminalReady = useCallback(() => {
    if (connectedRef.current) return;
    connectedRef.current = true;

    const cbs: TerminalCallbacks = {
      onOutput: (data) => {
        onOutputCapture?.(sessionId, data);
        termRef.current?.write(data);
      },
      onHistory: (data) => {
        // Authoritative scrollback replay: reset then rewrite so a fresh xterm
        // (after refresh) and a reconnect (filling the drop gap) both converge.
        const term = termRef.current;
        term?.reset();
        term?.write(data);
      },
      onStateChange: (state) => {
        onConnStateChange(sessionId, state);
      },
      onExit: (code) => {
        termRef.current?.write(
          `\r\n\x1b[90m[${t("terminal.processExited")} (${code})]\x1b[0m\r\n`,
        );
      },
    };
    callbacksRef.current = cbs;
    connect(sessionId, agentId, cbs, workspaceId);
  }, [
    connect,
    sessionId,
    agentId,
    workspaceId,
    onConnStateChange,
    onOutputCapture,
    t,
  ]);

  // Drop UI listener on unmount without closing the shared PTY socket.
  useEffect(() => {
    return () => {
      const cbs = callbacksRef.current;
      if (cbs) unbind(sessionId, cbs);
    };
  }, [unbind, sessionId]);

  // Auto-focus and re-fit when this tab becomes active or when the page
  // becomes visible after being hidden (display:none → display:flex).
  // Re-fitting corrects the stale row count xterm reports after the outer
  // container transitions from display:none — manifests as one missing row.
  useEffect(() => {
    if (isActive && isPageVisible) {
      const t = setTimeout(() => {
        termRef.current?.fit();
        termRef.current?.focus();
      }, 80);
      return () => clearTimeout(t);
    }
  }, [isActive, isPageVisible]);

  const needsReconnect = connState === "disconnected" || connState === "error";
  const blendSurface = seamless || themeDefinition.key === SEAMLESS_THEME_KEY;

  return (
    <div
      className={cn(
        "relative box-border flex h-full min-h-0 flex-1 flex-col overflow-hidden transition-[background-color] duration-200 ease-[ease] [&_.xterm]:h-full [&_.xterm]:min-h-0 [&_.xterm]:flex-1 [&_.xterm-screen]:h-full! [&_.xterm-viewport]:overflow-y-auto! [&_.xterm-viewport]:scrollbar-thin",
        blendSurface
          ? "bg-background px-3.5 py-2.5 [&_.xterm-viewport]:bg-transparent!"
          : "px-3 py-2 [&_.xterm-viewport]:bg-inherit!",
      )}
      style={
        blendSurface
          ? undefined
          : { backgroundColor: themeDefinition.theme.background as string }
      }
    >
      <TerminalView
        terminalRef={termRef}
        onData={handleData}
        onResize={handleResize}
        onReady={handleTerminalReady}
        themeDefinition={themeDefinition}
      />
      {needsReconnect && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/55 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-2.5 text-white">
            <RefreshCw size={22} />
            <span className="text-[13px] opacity-90">
              {t("terminal.connectionLost")}
            </span>
            <Button
              size="small"
              type="primary"
              icon={<RefreshCw size={14} />}
              onClick={() => onReconnect(sessionId)}
            >
              {t("terminal.reconnect")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});

// ─── Theme Picker ─────────────────────────────────────────────────────────────

function ThemeColorDot({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <span
      className="inline-block shrink-0 rounded-full border border-border"
      style={{
        backgroundColor: color,
        width: size,
        height: size,
      }}
    />
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

interface TerminalPageProps {
  /** When true the page is currently visible; used to defer first session creation. */
  isVisible?: boolean;
  /** Hide standalone page chrome when hosted inside Workbench. */
  embedded?: boolean;
  /** Optional project workspace id (connects PTY rooted at that workspace). */
  workspaceId?: string | null;
  /** Header presentation mode for seamless project-dock embedding. */
  headerMode?: "chrome" | "seamless-none" | "seamless-bar";
  /** Optional trailing controls rendered in seamless-bar mode. */
  headerTrailing?: ReactNode;
}

export default function TerminalPage({
  isVisible = true,
  embedded = false,
  workspaceId = null,
  headerMode = "chrome",
  headerTrailing,
}: TerminalPageProps) {
  const isSeamless =
    headerMode === "seamless-none" || headerMode === "seamless-bar";
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMobile = useIsMobile();
  const {
    agent: opsAgent,
    ensuring: opsEnsuring,
    ensureError: opsEnsureError,
    retry: retryOpsEngineer,
  } = useOpsEngineer(isVisible);
  const {
    sessionIds,
    activeId,
    setActiveId,
    createSession,
    ensureDefaultSession,
    reconcileAgentIds,
    connect,
    unbind,
    reconnect,
    sendInput,
    sendResize,
    closeSession,
  } = useTerminal();

  // Track whether this surface has been shown at least once so we only seed
  // the default session on first visit (not on app startup / keep-alive hide).
  const hasBeenVisibleRef = useRef(false);

  const [connStates, setConnStates] = useState<
    Record<string, TerminalConnState>
  >({});

  const outputBufferRef = useRef(createTerminalOutputBuffer());

  const handleOutputCapture = useCallback((sessionId: string, data: string) => {
    outputBufferRef.current.append(sessionId, data);
  }, []);

  // Terminal theme state — persisted to localStorage, defaults to dark theme
  const [themeKey, setThemeKey] = useState<string>(() => {
    return localStorage.getItem(TERMINAL_THEME_STORAGE_KEY) ?? DEFAULT_THEME;
  });

  const themeDefinition = useMemo(
    () =>
      isSeamless
        ? getSeamlessTerminalTheme(isDark)
        : getTerminalTheme(themeKey || null, isDark),
    [isDark, isSeamless, themeKey],
  );

  const handleThemeChange = useCallback((key: string) => {
    setThemeKey(key);
    localStorage.setItem(TERMINAL_THEME_STORAGE_KEY, key);
  }, []);

  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [panelLayout, setPanelLayout] = useState<AssistantPlacement>(() =>
    readAssistantPlacement(AI_PANEL_LAYOUT_KEY, "right"),
  );
  const effectivePanelLayout: AssistantPlacement = isMobile
    ? "bottom"
    : panelLayout;

  const handleConnStateChange = useCallback(
    (id: string, state: TerminalConnState) => {
      setConnStates((prev) => ({ ...prev, [id]: state }));
    },
    [],
  );

  // 终端只连运维工程师。侧栏当前专家不接管这个页面的 shell。
  useEffect(() => {
    const opsId = opsAgent?.agent_id;
    if (!opsId) return;
    reconcileAgentIds([opsId], opsId);
  }, [opsAgent?.agent_id, reconcileAgentIds]);

  // Create the first tab on first visit (not on app startup). Uses the live
  // store so a remounted chat-dock TerminalPage cannot race-create extras.
  useEffect(() => {
    if (!isVisible) return;
    if (hasBeenVisibleRef.current) return;
    hasBeenVisibleRef.current = true;
    ensureDefaultSession();
  }, [isVisible, ensureDefaultSession]);

  const handleAddTab = () => {
    createSession();
  };

  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    closeSession(id);
    setConnStates((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // ── Theme dropdown menu ───────────────────────────────────────────────────

  const themeMenuItems: MenuProps["items"] = useMemo(() => {
    const darkThemes = TERMINAL_THEMES.filter((th) => th.isDark);
    const lightThemes = TERMINAL_THEMES.filter((th) => !th.isDark);

    const items: MenuProps["items"] = [
      {
        key: SEAMLESS_THEME_KEY,
        label: (
          <span className={THEME_MENU_ITEM_CLASS}>
            <ThemeColorDot color={isDark ? "#141416" : "#ffffff"} />
            <span>{t("terminal.themes.auto", "跟随界面")}</span>
          </span>
        ),
        onClick: () => handleThemeChange(SEAMLESS_THEME_KEY),
      },
      { key: "auto-divider", type: "divider" },
    ];

    // Dark group
    items.push({
      key: "dark-group-label",
      type: "group",
      label: t("terminal.themes.darkGroup"),
    });
    darkThemes.forEach((th) => {
      items.push({
        key: th.key,
        label: (
          <span className={THEME_MENU_ITEM_CLASS}>
            <ThemeColorDot color={th.theme.background as string} />
            <ThemeColorDot color={th.theme.foreground as string} />
            <span>{t(th.labelKey)}</span>
          </span>
        ),
        onClick: () => handleThemeChange(th.key),
      });
    });

    // Divider
    items.push({ key: "divider", type: "divider" });

    // Light group
    items.push({
      key: "light-group-label",
      type: "group",
      label: t("terminal.themes.lightGroup"),
    });
    lightThemes.forEach((th) => {
      items.push({
        key: th.key,
        label: (
          <span className={THEME_MENU_ITEM_CLASS}>
            <ThemeColorDot color={th.theme.background as string} />
            <ThemeColorDot color={th.theme.foreground as string} />
            <span>{t(th.labelKey)}</span>
          </span>
        ),
        onClick: () => handleThemeChange(th.key),
      });
    });

    return items;
  }, [isDark, t, handleThemeChange]);

  // ── Chrome tabs + session panes ────────────────────────────────────────────

  const chromeTabs = sessionIds.map((id, index) => {
    const state = connStates[id] ?? "connecting";
    return {
      key: id,
      leading: <ConnBadge state={state} />,
      label: `${t("terminal.session")} ${index + 1}`,
      closable: sessionIds.length > 1,
    };
  });

  const tabBarExtra = (
    <div className="flex items-center gap-px overflow-visible">
      <Tooltip title={t("terminal.ai.togglePanel")}>
        <Button
          type={isPanelOpen ? "primary" : "default"}
          icon={<Bot size={14} />}
          size="small"
          className={TAB_ACTION_BTN_CLASS}
          aria-pressed={isPanelOpen}
          onClick={() => setIsPanelOpen((v) => !v)}
        />
      </Tooltip>
      <Dropdown
        menu={{
          items: themeMenuItems,
          selectedKeys: [themeDefinition.key],
        }}
        placement="bottomRight"
        trigger={["click"]}
      >
        <Tooltip title={t("terminal.themes.label")}>
          <Button
            type="text"
            icon={<Palette size={14} />}
            size="small"
            className={TAB_ACTION_BTN_CLASS}
          />
        </Tooltip>
      </Dropdown>
    </div>
  );

  const contentAreaClass = cn(
    "flex min-h-0 flex-1 overflow-hidden",
    isPanelOpen && effectivePanelLayout === "bottom" ? "flex-col" : "flex-row",
  );

  const tabsCardClass = cn(
    "flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-0 bg-background",
    isPanelOpen && "min-w-0",
  );

  return (
    <div
      className={cn(
        "box-border flex flex-col overflow-hidden",
        embedded
          ? "h-full p-0"
          : "h-[calc(100vh-96px)] px-8 pt-6 pb-8 max-md:h-[calc(100dvh-80px)] max-md:p-4",
      )}
    >
      {!embedded && (
        <div className="mb-6 flex shrink-0 items-start justify-between gap-3">
          <div className="flex flex-col">
            <div className="mx-0 mt-0 mb-1 flex items-center text-[20px] leading-7 font-semibold tracking-[-0.01em] text-foreground">
              {t("terminal.title")}
            </div>
            <p className="m-0 text-[13px] text-muted-foreground">
              {t("terminal.description")}
            </p>
          </div>
          <Button
            type={isPanelOpen ? "primary" : "default"}
            danger={!isPanelOpen}
            icon={<Bot size={16} />}
            className={cn(
              "shrink-0 font-medium",
              isPanelOpen &&
                "shadow-[0_0_8px_color-mix(in_srgb,var(--destructive)_40%,transparent)]",
            )}
            onClick={() => setIsPanelOpen((v) => !v)}
          >
            {t("terminal.ai.togglePanel")}
          </Button>
        </div>
      )}

      <div className={contentAreaClass}>
        <div className={tabsCardClass}>
          {opsEnsureError ? (
            <div
              className="flex shrink-0 items-center gap-3 border-b border-border bg-[color-mix(in_srgb,var(--destructive)_10%,transparent)] px-3 py-2"
              role="alert"
            >
              <span className="min-w-0 flex-1 text-[13px] leading-[1.45] text-foreground">
                {formatOpsEnsureError(opsEnsureError, t)}
              </span>
              <Button
                size="small"
                loading={opsEnsuring}
                onClick={retryOpsEngineer}
              >
                {t("terminal.ai.gateCreate")}
              </Button>
            </div>
          ) : null}
          {sessionIds.length === 0 ? (
            <div className="flex h-full flex-1 items-center justify-center">
              <Button
                type="primary"
                icon={<Plus size={14} />}
                onClick={handleAddTab}
              >
                {t("terminal.newTab")}
              </Button>
            </div>
          ) : (
            <>
              {headerMode === "chrome" ? (
                <ChromeTabBar
                  tabs={chromeTabs}
                  activeKey={activeId ?? undefined}
                  onChange={setActiveId}
                  onClose={handleCloseTab}
                  onNewTab={handleAddTab}
                  newTabTitle={t("terminal.newTab")}
                  trailing={tabBarExtra}
                />
              ) : headerMode === "seamless-bar" || sessionIds.length > 1 ? (
                <div
                  className={cn(
                    "flex shrink-0 items-center justify-between gap-2 border-b border-border/35 bg-background px-2.5 dark:border-white/5",
                    headerMode === "seamless-bar" ? "h-9.5" : "h-9",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1 overflow-x-auto scrollbar-thin">
                    <div
                      className="flex shrink-0 items-center gap-1"
                      role="tablist"
                    >
                      {sessionIds.map((id, index) => {
                        const selected = id === activeId;
                        const label =
                          sessionIds.length === 1
                            ? "zsh"
                            : `${t("terminal.session")} ${index + 1}`;
                        return (
                          <div
                            key={id}
                            role="tab"
                            aria-selected={selected}
                            className={cn(
                              "group/term-tab inline-flex h-6.5 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors",
                              selected
                                ? "border border-border/45 bg-muted/65 text-foreground dark:border-white/7 dark:bg-white/8"
                                : "border border-transparent text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setActiveId(id)}
                              className="inline-flex h-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs text-inherit"
                            >
                              <SquareTerminal
                                size={13}
                                strokeWidth={1.8}
                                className="shrink-0 opacity-80"
                                aria-hidden
                              />
                              <span className="truncate">{label}</span>
                            </button>
                            {sessionIds.length > 1 ? (
                              <button
                                type="button"
                                onClick={(e) => handleCloseTab(id, e)}
                                aria-label={t("common.close", "关闭")}
                                className={cn(
                                  "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground",
                                  !selected &&
                                    "opacity-0 transition-opacity group-hover/term-tab:opacity-100",
                                )}
                              >
                                <X size={11} strokeWidth={2} />
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    <Tooltip title={t("terminal.newTab")}>
                      <button
                        type="button"
                        onClick={handleAddTab}
                        aria-label={t("terminal.newTab")}
                        className="inline-flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                      >
                        <Plus size={13} strokeWidth={2} />
                      </button>
                    </Tooltip>
                  </div>
                  {headerMode === "seamless-bar" && headerTrailing ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {headerTrailing}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {sessionIds.map((id) => (
                  <div
                    key={id}
                    className={cn(
                      "min-h-0 flex-1 flex-col overflow-hidden",
                      id !== activeId ? "hidden" : "flex",
                    )}
                    role="tabpanel"
                    aria-hidden={id !== activeId}
                  >
                    <TerminalTab
                      key={`${workspaceId ?? "__agent__"}:${id}`}
                      sessionId={id}
                      isActive={activeId === id}
                      isPageVisible={isVisible}
                      connState={connStates[id] ?? "connecting"}
                      onConnStateChange={handleConnStateChange}
                      sendInput={sendInput}
                      sendResize={sendResize}
                      connect={connect}
                      unbind={unbind}
                      onReconnect={reconnect}
                      themeDefinition={themeDefinition}
                      agentId={opsAgent?.agent_id || ""}
                      workspaceId={workspaceId}
                      seamless={isSeamless}
                      onOutputCapture={handleOutputCapture}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {isPanelOpen && (
          <AiPanel
            agent={opsAgent}
            workspaceId={workspaceId}
            ensuring={opsEnsuring}
            ensureError={opsEnsureError}
            onEnsureRetry={retryOpsEngineer}
            activeTerminalSessionId={activeId}
            activeTerminalSessionIndex={
              activeId ? sessionIds.indexOf(activeId) + 1 : 0
            }
            placement={effectivePanelLayout}
            placementLocked={isMobile}
            placements={TERMINAL_PLACEMENTS}
            hidden={!isVisible}
            onPlacementChange={setPanelLayout}
            onClose={() => setIsPanelOpen(false)}
            onExecuteCommand={(cmd) => {
              if (!activeId) return;
              for (const line of cmd.split("\n")) {
                const trimmed = line.trimEnd();
                if (trimmed) sendInput(activeId, trimmed + "\r");
              }
            }}
            getRecentTerminalOutput={() =>
              activeId ? outputBufferRef.current.getRecent(activeId) : ""
            }
            snapshotTerminalOutput={() =>
              activeId ? outputBufferRef.current.snapshot(activeId) : ""
            }
          />
        )}
      </div>
    </div>
  );
}
