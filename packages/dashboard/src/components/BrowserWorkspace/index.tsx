import React, {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Select, Tag, Tooltip, Space, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowLeftRight,
  Globe,
  Monitor,
  RefreshCw,
  User,
} from "lucide-react";
import { api } from "@/api";
import { bridgeApi } from "@/api/modules/bridge";
import type { BrowserSession, DisplayEnvironment } from "@/api/types/browser";
import { useBrowserStream } from "@/hooks/useBrowserStream";
import { useAutoViewportResize } from "@/hooks/useAutoViewportResize";
import {
  useBrowserViewController,
  deriveActiveTabUrl,
} from "@/hooks/useBrowserViewController";
import {
  useViewportMode,
  VIEWPORT_MODE_OPTIONS,
} from "@/hooks/useViewportMode";
import { normalizeUrl } from "@/utils/normalizeUrl";
import { viewportModeLabel } from "@/utils/browserViewport";
import { showApiError } from "@/utils/showApiToast";
import BrowserViewer, { type BrowserViewerHandle } from "../BrowserViewer";

export type PanelMode = "hidden" | "bottom" | "right" | "popup";

const DEFAULT_URL = "https://cloud.tencent.com";

interface BrowserWorkspaceProps {
  /** Harness profile for the current user. Server enforces the same mapping. */
  sessionId?: string | null;
  environment?: DisplayEnvironment;
  style?: React.CSSProperties;
  /** Bookmark state for the current URL (forwarded to the address bar). */
  bookmarked?: boolean;
  onToggleBookmark?: (url: string, title: string) => void;
  /** Hide the reconnect control in the secondary header (dock chrome owns it). */
  hideHeaderRefresh?: boolean;
  /** Expose reconnect handler to the parent dock toolbar. */
  onRefreshReady?: (refresh: () => void) => void;
  /** When set, sessions / handoff / screencast go through the peer Bridge. */
  bridgeConnectionId?: string | null;
}

const BrowserWorkspace: React.FC<BrowserWorkspaceProps> = ({
  sessionId,
  environment = "desktop",
  style,
  bookmarked = false,
  onToggleBookmark,
  hideHeaderRefresh = false,
  onRefreshReady,
  bridgeConnectionId = null,
}) => {
  const { t } = useTranslation();
  // Viewport defaults to a fixed 1280×800 — suitable when the view is small
  // and ``auto`` would render most desktop sites too small to read.
  const {
    mode: vpMode,
    setMode: setVpMode,
    resolve: resolveViewport,
  } = useViewportMode("octop:browser-panel:viewport-mode", "1280x800");
  const {
    status,
    tabs,
    sessionInfo,
    connect,
    sendEvent,
    navigate: streamNavigate,
    switchTab,
    closeTab,
    newTab,
    disconnect,
  } = useBrowserStream();

  const viewerRef = useRef<BrowserViewerHandle>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const [url, setUrl] = useState(DEFAULT_URL);
  const urlEditingRef = useRef(false);
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [authAlert, setAuthAlert] = useState<string | null>(null);

  const isStreaming = status === "streaming";

  const viewportSelectOptions = useMemo(
    () =>
      VIEWPORT_MODE_OPTIONS.map((o) => ({
        value: o.value,
        label: viewportModeLabel(o.value, t),
      })),
    [t],
  );

  // Shared stream controller: measure container, resolve viewport, open the
  // WebSocket, and paint frames onto the BrowserViewer canvas. The chat panel
  // defaults to a fixed 1440×900 canvas (the pane is too small for ``auto``).
  const { startStream } = useBrowserViewController({
    containerRef: canvasContainerRef,
    viewerRef,
    connect,
    resolveViewport,
    defaultViewport: { width: 1440, height: 900 },
    onError: (msg) => showApiError(msg, t("browserViewer.connectFailed"), t),
    bridgeConnectionId,
  });

  // Connect on mount and whenever the attached session or viewport mode
  // changes. The caller controls visibility by mounting/unmounting.
  const connectBrowserStream = useEffectEvent(() => {
    // Use empty string to "attach without navigating" — the backend's
    // BrowserStreamSession will pick whichever tab the agent has open.
    startStream(sessionId ?? "", "");
  });
  const disconnectBrowserStream = useEffectEvent(() => {
    disconnect();
  });

  useEffect(() => {
    connectBrowserStream();
    return () => {
      disconnectBrowserStream();
    };
  }, [sessionId, vpMode, bridgeConnectionId]);

  // Keep the URL bar in sync with the active tab — but never stomp while typing.
  useEffect(() => {
    if (urlEditingRef.current) return;
    const target = deriveActiveTabUrl(tabs);
    if (target) setUrl(target);
  }, [tabs]);

  useEffect(() => {
    if (urlEditingRef.current) return;
    const fromSession = session?.current_url ?? sessionInfo?.current_url ?? "";
    if (fromSession && fromSession !== "about:blank") {
      setUrl(fromSession);
    }
  }, [session?.current_url, sessionInfo?.current_url]);

  // In ``auto`` mode, forward container size changes so Chrome's viewport
  // tracks the panel size live (no letterboxing, no upscale blur). In fixed
  // modes, the viewport stays pinned to the user's preset; container resize
  // just rescales the canvas via CSS. Shared with /remote-browser via hook.
  useAutoViewportResize({
    enabled: vpMode === "auto",
    containerRef: canvasContainerRef,
    isStreaming,
    sendEvent,
  });

  // Apply session_update events from the backend (auth state, control owner).
  useEffect(() => {
    if (!sessionInfo) return;
    if (sessionId && sessionInfo.session_id !== sessionId) return;
    setSession((prev) => {
      if (prev && prev.session_id === sessionInfo.session_id) {
        return {
          ...prev,
          state: sessionInfo.state || prev.state,
          control_owner: sessionInfo.control_owner ?? prev.control_owner,
          current_url: sessionInfo.current_url || prev.current_url,
        };
      }
      return {
        session_id: sessionInfo.session_id,
        profile_name: sessionInfo.session_id,
        conversation_id: sessionInfo.conversation_id,
        channel_source: sessionInfo.channel_source,
        state: sessionInfo.state || "idle",
        control_owner: sessionInfo.control_owner ?? "agent",
        current_url: sessionInfo.current_url ?? "",
        created_at: Date.now(),
        last_activity_at: Date.now(),
      };
    });
    const s = sessionInfo.state ?? "";
    if (s === "awaiting_user_auth") {
      setAuthAlert(t("browserWorkspace.awaitingUserAuth"));
    } else if (s === "authenticating") {
      setAuthAlert(t("browserWorkspace.authenticating"));
    } else {
      setAuthAlert(null);
    }
  }, [sessionInfo, sessionId, t]);

  // Initial HTTP fetch for session metadata (handoff buttons, current URL).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const resp = bridgeConnectionId
          ? await bridgeApi.getBrowserSessions(bridgeConnectionId)
          : await api.getSessions();
        if (cancelled) return;
        if (resp.ok) {
          if (sessionId) {
            const found = resp.sessions.find((s) => s.session_id === sessionId);
            if (found) setSession(found);
            else if (resp.sessions[0]) setSession(resp.sessions[0]);
          } else if (resp.sessions[0]) {
            setSession(resp.sessions[0]);
          } else {
            setSession(null);
          }
        }
      } catch {
        // Ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, bridgeConnectionId]);

  const controlOwner: "agent" | "user" = session?.control_owner ?? "agent";
  const stateLabel = session?.state ?? "idle";
  const isInteractive = controlOwner === "user";
  const isAuthNeeded =
    stateLabel === "awaiting_user_auth" || stateLabel === "authenticating";

  // -------------------------------------------------------------------------
  // Top URL bar — "Go" button so the user can navigate the agent's browser.
  // -------------------------------------------------------------------------
  const handleNavigate = useCallback(() => {
    const target = normalizeUrl(url);
    if (!target) return;
    setUrl(target);
    if (isStreaming) {
      streamNavigate(target);
    } else {
      startStream(sessionId ?? "", target);
    }
  }, [url, isStreaming, sessionId, streamNavigate, startStream]);

  // -------------------------------------------------------------------------
  // Handoff
  // -------------------------------------------------------------------------
  const handleHandoff = useCallback(
    async (target: "agent" | "user") => {
      const sid = sessionId ?? sessionInfo?.session_id ?? session?.session_id;
      if (!sid) return;
      try {
        const resp = bridgeConnectionId
          ? await bridgeApi.browserHandoff(
              bridgeConnectionId,
              sid,
              target,
              "user_button",
            )
          : await api.handoff(sid, target, "user_button");
        if (resp.ok) setSession(resp.session as BrowserSession);
      } catch (err) {
        console.error("Handoff failed:", err);
        showApiError(err, t("browserWorkspace.handoffFailed"), t);
      }
    },
    [sessionId, sessionInfo, session, bridgeConnectionId, t],
  );

  const handleRetry = useCallback(() => {
    // Pass an empty url so the backend reattaches to whatever tab the
    // agent already has open instead of force-navigating to DEFAULT_URL.
    // The user can still explicitly navigate via the URL bar (which calls
    // streamNavigate / startStream(finalUrl)).
    disconnect();
    startStream(sessionId ?? "", "");
  }, [disconnect, sessionId, startStream]);

  useEffect(() => {
    onRefreshReady?.(handleRetry);
  }, [handleRetry, onRefreshReady]);

  const streamStatusLabel = useMemo(() => {
    if (status === "streaming" || status === "browser_started") {
      return t("browserViewer.streaming");
    }
    if (status === "connecting") {
      return t("browserViewer.connecting");
    }
    if (status === "error") {
      return t("browserWorkspace.streamError");
    }
    return t("browserWorkspace.state.idle");
  }, [status, t]);

  const hasSession = !!(sessionId ?? sessionInfo?.session_id);

  const showHeader = !hasSession || !hideHeaderRefresh;

  return (
    <div
      ref={panelRef}
      className="flex h-full flex-col overflow-hidden border-l border-border/60 bg-background"
      style={style}
    >
      {showHeader && (
        <div className="flex shrink-0 items-center justify-between border-b border-border/60 bg-muted/60 px-3 py-2">
          <div className="flex items-center gap-2 overflow-hidden">
            {!hasSession && (
              <span className="flex items-center text-[13px] font-semibold text-foreground/80">
                <Globe size={14} style={{ marginRight: 6 }} />
                {t("browserWorkspace.title")}
              </span>
            )}
          </div>
          {!hideHeaderRefresh && (
            <div className="flex items-center gap-1">
              <Tooltip title={t("browserWorkspace.reconnect")}>
                <Button
                  type="text"
                  size="small"
                  icon={<RefreshCw size={14} />}
                  onClick={handleRetry}
                />
              </Tooltip>
            </div>
          )}
        </div>
      )}

      {/* Auth alert banner */}
      {authAlert && isAuthNeeded && (
        <div className="relative flex shrink-0 items-center bg-[linear-gradient(90deg,#faad14,#fa8c16)] px-3 py-2 text-[13px] font-medium text-white animate-[octop-auth-banner-slide-in_0.3s_ease-out]">
          <AlertTriangle size={14} style={{ marginRight: 8 }} />
          {authAlert}
          <button
            className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer border-0 bg-transparent px-1 py-0 text-base leading-none text-white/80 hover:text-white"
            onClick={() => setAuthAlert(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Shared browser view: tab bar + address bar + canvas preview.
          Chat-specific chrome (panel mode / drag / close) lives in ChatBrowserPanel. */}
      <div
        ref={canvasContainerRef}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          overflow: "hidden",
        }}
      >
        <BrowserViewer
          ref={viewerRef}
          status={status}
          tabs={tabs}
          switchTab={switchTab}
          closeTab={closeTab}
          newTab={newTab}
          sendEvent={sendEvent}
          navUrl={url}
          onNavUrlChange={setUrl}
          onNavigate={handleNavigate}
          interactive={isStreaming && isInteractive}
          onReconnect={handleRetry}
          bookmarked={bookmarked}
          onToggleBookmark={onToggleBookmark}
          connectingHint={
            hasSession
              ? t("browserWorkspace.firstConnectHint")
              : t("browserWorkspace.waitingAgentHint")
          }
        />
      </div>

      {/* Footer — control / stream / resolution, then handoff actions */}
      <div className="flex min-h-10.5 shrink-0 items-center justify-between gap-2.5 border-t border-border/60 px-3 py-2">
        {hasSession ? (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                className={cn(
                  "inline-block size-1.5 rounded-full",
                  controlOwner === "agent"
                    ? "bg-[#52c41a]"
                    : "bg-[#faad14] animate-[octop-user-dot-pulse_1.5s_ease-in-out_infinite]",
                )}
              />
              <span
                className={cn(
                  "shrink-0 text-xs whitespace-nowrap",
                  controlOwner === "user"
                    ? "font-semibold text-[#fa8c16]"
                    : "text-muted-foreground",
                )}
              >
                {controlOwner === "agent"
                  ? t("browserWorkspace.agentControl")
                  : t("browserWorkspace.userTakeover")}
              </span>
              {isAuthNeeded && (
                <Tag
                  color="warning"
                  className="m-0 text-[11px] animate-[octop-auth-pulse_2s_ease-in-out_infinite]"
                >
                  {t("browserWorkspace.needLogin")}
                </Tag>
              )}
              <Tag
                className={cn(
                  "me-0! rounded-[3px] px-1.5 py-px text-[11px]",
                  isStreaming
                    ? "border-[color-mix(in_srgb,#52c41a_35%,transparent)] bg-[color-mix(in_srgb,#52c41a_16%,var(--muted))] text-[#389e0d]"
                    : "bg-muted text-foreground/80",
                  controlOwner === "user" &&
                    "border-[#fa8c16]! bg-[linear-gradient(90deg,#faad14,#fa8c16)]! font-semibold text-white! shadow-[0_0_8px_rgba(250,173,20,0.4)] animate-[octop-takeover-pulse_1.5s_ease-in-out_infinite]",
                )}
              >
                {streamStatusLabel}
              </Tag>
              <Tooltip title={t("browserWorkspace.resolution")}>
                <Select
                  size="small"
                  value={vpMode}
                  onChange={setVpMode}
                  options={viewportSelectOptions}
                  className="w-26"
                  aria-label={t("browserWorkspace.resolution")}
                />
              </Tooltip>
            </div>
            <Space className="shrink-0" size={6}>
              {controlOwner === "user" ? (
                <Button
                  size="small"
                  icon={<ArrowLeftRight size={14} />}
                  onClick={() => handleHandoff("agent")}
                >
                  {t("browserWorkspace.returnToAgent")}
                </Button>
              ) : (
                <Button
                  size="small"
                  icon={<User size={14} />}
                  onClick={() => handleHandoff("user")}
                >
                  {t("browserWorkspace.takeover")}
                </Button>
              )}
              {environment === "desktop" && (
                <Tooltip title={t("browserWorkspace.openDesktopChrome")}>
                  <Button size="small" icon={<Monitor size={14} />}>
                    {t("browserWorkspace.openBrowserWindow")}
                  </Button>
                </Tooltip>
              )}
            </Space>
          </>
        ) : (
          <span className="text-xs italic text-muted-foreground/70">
            {t("browserWorkspace.emptyFooterHint")}
          </span>
        )}
      </div>
    </div>
  );
};

export default BrowserWorkspace;
