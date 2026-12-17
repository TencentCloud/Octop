import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { App } from "@/ui";

import { useTranslation } from "react-i18next";

import {
  readAssistantPlacement,
  type AssistantPlacement,
} from "../../../components/AssistantFrame/AssistantFrame";
import { type BrowserViewerHandle } from "../../../components/BrowserViewer";
import { browserApi } from "../../../api/modules/browser";
import * as chatStore from "../../Chat/hooks/chatStore";
import { request } from "../../../api/request";
import { normalizeUrl } from "../../../utils/normalizeUrl";
import { clearCanvas } from "../../../utils/browserCanvas";
import {
  REFRESH_INTERVAL_PRESETS,
  refreshIntervalLabel,
  viewportModeLabel,
} from "../../../utils/browserViewport";
import { useBrowserStream } from "../../../hooks/useBrowserStream";
import { useAutoViewportResize } from "../../../hooks/useAutoViewportResize";
import { useBrowserViewController } from "../../../hooks/useBrowserViewController";
import { useRemoteBrowserBookmarks } from "../../../hooks/useRemoteBrowserBookmarks";
import { copyText } from "../../../utils/copyText";
import { showApiError } from "../../../utils/showApiToast";
import {
  useViewportMode,
  VIEWPORT_MODE_OPTIONS,
  type ViewportMode,
} from "../../../hooks/useViewportMode";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { resolveBrowserProfile } from "../../../utils/browserProfile";
import {
  BROWSER_AI_PANEL_KEY,
  BROWSER_AI_PLACEMENT_KEY,
  BrowserTab,
  DEFAULT_REFRESH_INTERVAL,
  DEFAULT_START_URL,
  EnvStatus,
  InstallPhase,
  REFRESH_STORAGE_KEY,
  ViewSession,
  persistProfile,
  profileStorageKey,
  readStreamActive,
  setStreamActive,
  tabsFromStream,
  viewFromProfile,
} from "./remoteBrowserShared";

// ---------- Main Page ----------

interface RemoteBrowserPageProps {
  /** Hide standalone PageShell chrome when hosted inside Workbench. */
  embedded?: boolean;
  /**
   * When false (hidden workbench tab / left workbench), disconnect the live
   * stream without clearing the session so it can resume when visible again.
   */
  isVisible?: boolean;
}

export function useRemoteBrowserState({
  embedded = false,
  isVisible = true,
}: RemoteBrowserPageProps) {
  const { t } = useTranslation();
  const { modal, message: antMessage } = App.useApp();
  const isMobile = useIsMobile();
  const currentUser = useCurrentUser();
  const browserProfile = resolveBrowserProfile(currentUser?.id);
  const [searchParams] = useSearchParams();
  const threadFromUrl =
    searchParams.get("thread") ??
    searchParams.get("conversation_id") ??
    undefined;

  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);
  const [envLoading, setEnvLoading] = useState(true);

  const [installPhase, setInstallPhase] = useState<InstallPhase>("idle");
  const [installLogs, setInstallLogs] = useState<string[]>([]);
  const [uninstalling, setUninstalling] = useState(false);
  const [uninstallLogs, setUninstallLogs] = useState<string[]>([]);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [frameReady, setFrameReady] = useState(false);
  const logEndRef = useRef<HTMLDivElement>(null);
  const installLogRef = useRef<HTMLDivElement | null>(null);
  const installAbortRef = useRef<AbortController | null>(null);
  const uninstallAbortRef = useRef<AbortController | null>(null);

  const { bookmarks, isBookmarked, toggle, remove } =
    useRemoteBrowserBookmarks();

  const [session, setSession] = useState<ViewSession | null>(null);
  const [creating, setCreating] = useState(false);
  const [navUrl, setNavUrl] = useState(DEFAULT_START_URL);
  const urlEditingRef = useRef(false);
  // Default to closed; only auto-open when the user explicitly opened it last
  // time (so the choice survives page switches via localStorage).
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(() => {
    try {
      return localStorage.getItem(BROWSER_AI_PANEL_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [aiPlacement, setAiPlacement] = useState<AssistantPlacement>(() =>
    readAssistantPlacement(BROWSER_AI_PLACEMENT_KEY, "right"),
  );
  const assistantPlacement: AssistantPlacement = isMobile
    ? "bottom"
    : aiPlacement;

  const {
    mode: viewportMode,
    setMode: setViewportMode,
    resolve: resolveViewport,
  } = useViewportMode("octop:remote-browser:viewport", "auto");

  const viewportSelectOptions = useMemo(
    () =>
      VIEWPORT_MODE_OPTIONS.map((o) => ({
        value: o.value,
        label: viewportModeLabel(o.value, t),
      })),
    [t],
  );

  const refreshSelectOptions = useMemo(
    () =>
      REFRESH_INTERVAL_PRESETS.map((ms) => ({
        value: ms,
        label: refreshIntervalLabel(ms, t),
      })),
    [t],
  );

  const [refreshInterval, setRefreshInterval] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(REFRESH_STORAGE_KEY);
      if (saved !== null) {
        const n = Number(saved);
        if (REFRESH_INTERVAL_PRESETS.some((v) => v === n)) return n;
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_REFRESH_INTERVAL;
  });

  const refreshTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const profileIdRef = useRef<string | null>(null);
  const viewerRef = useRef<BrowserViewerHandle>(null);

  const {
    status,
    tabs: streamTabs,
    connect,
    disconnect,
    sendEvent,
    navigate: streamNavigate,
    switchTab,
    closeTab,
    newTab,
  } = useBrowserStream();

  const isStreaming = status === "streaming" || status === "browser_started";

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    installLogRef.current?.scrollTo({
      top: installLogRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [installLogs, uninstallLogs]);

  useEffect(
    () => () => {
      installAbortRef.current?.abort();
      uninstallAbortRef.current?.abort();
      if (refreshTimerRef.current) clearInterval(refreshTimerRef.current);
      disconnect();
    },
    [disconnect],
  );

  const handleFrameReadyChange = useCallback((ready: boolean) => {
    setFrameReady(ready);
  }, []);

  const attachProfile = useCallback(
    (profileId: string, tabs: BrowserTab[]) => {
      profileIdRef.current = profileId;
      const view = viewFromProfile(profileId, tabs);
      setSession(view);
      persistProfile(profileId, currentUser?.id);
      if (urlEditingRef.current) return;
      if (view.url) setNavUrl(view.url);
    },
    [currentUser?.id],
  );

  // Shared stream controller — measures the container, resolves the viewport
  // (mobile-aware), opens the WebSocket, and paints frames onto the canvas.
  // The standalone page toggles frame-ready / stream-active flags and attaches
  // the profile around the connect call.
  const { startStream } = useBrowserViewController({
    containerRef,
    viewerRef,
    connect,
    resolveViewport,
    isMobile,
    defaultViewport: { width: 1280, height: 800 },
    onError: (msg) => showApiError(msg, t("browserViewer.connectFailed"), t),
    onBeforeConnect: () => {
      setFrameReady(false);
      setStreamActive(true);
    },
    onAfterConnect: (profileId) => attachProfile(profileId, []),
  });

  // Keep view session in sync with stream tab updates
  useEffect(() => {
    const profileId = profileIdRef.current;
    if (!profileId) return;
    const tabs = tabsFromStream(streamTabs);
    const view = viewFromProfile(profileId, tabs);
    setSession(view);
    if (!urlEditingRef.current && view.url) setNavUrl(view.url);
  }, [streamTabs]);

  const refreshEnv = useCallback(async (): Promise<EnvStatus | null> => {
    setEnvLoading(true);
    try {
      const env = await request<EnvStatus>("/browser/env-status");
      setEnvStatus(env);
      return env;
    } catch (err: unknown) {
      showApiError(err, t("remoteBrowser.envProbeFailed"), t);
      return null;
    } finally {
      setEnvLoading(false);
    }
  }, [t]);

  const refreshSessions = useCallback(async (): Promise<string | null> => {
    if (!browserProfile) return null;
    try {
      await browserApi.getSessions();
      // Restore stream only when the user left it open, or when deep-linked
      // via ?thread=… — do not auto-open just because Chrome is still alive.
      if (threadFromUrl || readStreamActive()) {
        startStream(browserProfile, "");
        return browserProfile;
      }
      return null;
    } catch {
      return null;
    }
  }, [browserProfile, startStream, threadFromUrl]);

  useEffect(() => {
    void refreshEnv();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pause/resume live stream with workbench visibility. Keep session metadata
  // so returning to the tab can reconnect without forcing a full relaunch.
  useEffect(() => {
    if (!isVisible) {
      disconnect();
      if (refreshTimerRef.current) {
        clearInterval(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      return;
    }
    // Only resume when the user left the stream open (or deep-linked).
    if (profileIdRef.current && (threadFromUrl || readStreamActive())) {
      startStream(profileIdRef.current, "");
      return;
    }
    void refreshSessions();
  }, [isVisible, disconnect, startStream, refreshSessions, threadFromUrl]);

  // --- install / uninstall ---

  const startInstall = useCallback(() => {
    setInstallPhase("installing");
    setInstallLogs([]);
    setEnvModalOpen(false);
    installAbortRef.current = browserApi.installBrowser(
      (line) => setInstallLogs((p) => [...p, line]),
      (success) => {
        installAbortRef.current = null;
        if (!success) {
          setInstallPhase("install_failed");
          setEnvModalOpen(true);
          return;
        }
        setInstallPhase("idle");
        setEnvModalOpen(false);
        void refreshEnv();
        antMessage.success(t("remoteBrowser.installSuccess", "浏览器安装成功"));
      },
    );
  }, [refreshEnv, t]);

  const cancelInstall = useCallback(() => {
    installAbortRef.current?.abort();
    installAbortRef.current = null;
    setInstallPhase("idle");
    setInstallLogs([]);
    antMessage.info(
      t(
        "remoteBrowser.installCancelHint",
        "已取消安装请求，服务端可能仍在继续安装，请稍后刷新状态。",
      ),
    );
  }, [t]);

  const handleCopyInstallLog = useCallback(async () => {
    const title = t("remoteBrowser.installFailed", "安装失败");
    const hint = t("remoteBrowser.installFailedHint", "自动安装失败，请重试。");
    const logBody =
      installLogs.length > 0
        ? installLogs.join("\n")
        : t("common.installLogEmpty");
    const payload = `${title}\n${hint}\n\n${logBody}`;
    const ok = await copyText(payload);
    if (ok) {
      antMessage.success(t("common.copied", "Copied to clipboard"));
    } else {
      antMessage.error(t("common.copyFailed", "Failed to copy to clipboard"));
    }
  }, [installLogs, t]);

  const handleUninstall = useCallback(() => {
    if (!envStatus?.playwright_chromium || uninstalling) return;
    modal.confirm({
      title: t("remoteBrowser.uninstallTitle", "卸载内置浏览器"),
      content: t(
        "remoteBrowser.uninstallConfirm",
        "将关闭当前浏览器窗口，并卸载 Octop 自动安装的浏览器。你电脑上已有的 Chrome 等浏览器不受影响。",
      ),
      okText: t("remoteBrowser.uninstall", "卸载"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: () =>
        new Promise<void>((resolve, reject) => {
          if (session) {
            disconnect();
            profileIdRef.current = null;
            setSession(null);
            setFrameReady(false);
          }
          setUninstalling(true);
          setUninstallLogs([]);
          const hide = antMessage.loading(
            t("remoteBrowser.uninstalling", "正在卸载…"),
            0,
          );
          uninstallAbortRef.current = browserApi.uninstallBrowser(
            (line) => setUninstallLogs((prev) => [...prev, line]),
            (success) => {
              uninstallAbortRef.current = null;
              setUninstalling(false);
              hide();
              void refreshEnv().then((data) => {
                const removed = success || !data?.playwright_chromium;
                if (removed) {
                  setUninstallLogs([]);
                  antMessage.success(
                    t("remoteBrowser.uninstallSuccess", "内置浏览器已卸载"),
                  );
                  resolve();
                  return;
                }
                antMessage.error(
                  t("remoteBrowser.uninstallFailed", "卸载失败"),
                );
                reject(new Error("uninstall failed"));
              });
            },
          );
        }),
    });
  }, [
    disconnect,
    envStatus?.playwright_chromium,
    refreshEnv,
    session,
    t,
    uninstalling,
  ]);

  const openEnvModal = useCallback(() => {
    setEnvModalOpen(true);
    if (installPhase !== "installing") {
      setInstallPhase("idle");
      setInstallLogs([]);
    }
    void refreshEnv();
  }, [refreshEnv, installPhase]);

  const closeEnvModal = useCallback(() => {
    if (installPhase === "installing") {
      installAbortRef.current?.abort();
      installAbortRef.current = null;
      setInstallPhase("idle");
    }
    setEnvModalOpen(false);
    if (
      installPhase === "install_success" ||
      installPhase === "install_failed"
    ) {
      setInstallPhase("idle");
      setInstallLogs([]);
    }
  }, [installPhase]);

  // --- session ---

  const handleViewportChange = useCallback(
    (mode: ViewportMode) => {
      setViewportMode(mode);
    },
    [setViewportMode],
  );

  const handleRefreshIntervalChange = useCallback((ms: number) => {
    setRefreshInterval(ms);
    try {
      localStorage.setItem(REFRESH_STORAGE_KEY, String(ms));
    } catch {
      /* ignore */
    }
  }, []);

  const createSession = useCallback(async () => {
    if (!browserProfile) return;
    setCreating(true);
    try {
      startStream(browserProfile, normalizeUrl(navUrl) || DEFAULT_START_URL);
    } catch (err: unknown) {
      showApiError(err, t("remoteBrowser.createSessionFailed"), t);
    } finally {
      setCreating(false);
    }
  }, [browserProfile, navUrl, startStream, t]);

  const closeSession = useCallback(() => {
    disconnect();
    profileIdRef.current = null;
    setSession(null);
    setFrameReady(false);
    setStreamActive(false);
    try {
      localStorage.removeItem(profileStorageKey(currentUser?.id));
    } catch {
      /* ignore */
    }
    clearCanvas(canvasRef.current);
  }, [currentUser?.id, disconnect]);

  const shutdownBrowser = useCallback(() => {
    modal.confirm({
      title: t("remoteBrowser.shutdownTitle", "关闭浏览器"),
      content: t(
        "remoteBrowser.shutdownConfirm",
        "将关闭当前浏览器窗口。已登录的网站下次打开时仍然有效。",
      ),
      okText: t("remoteBrowser.stop", "关闭浏览器"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          await browserApi.shutdown();
        } catch (err: unknown) {
          showApiError(
            err,
            t("remoteBrowser.shutdownFailed", "关闭浏览器失败"),
            t,
          );
          throw err;
        }
        closeSession();
      },
    });
  }, [closeSession, modal, t]);

  const refreshView = useCallback(async () => {
    const profileId = profileIdRef.current;
    if (!profileId) return;
    disconnect();
    startStream(profileId, "");
  }, [disconnect, startStream]);

  // Periodic reconnect fallback when stream stalls (manual interval presets)
  useEffect(() => {
    if (refreshTimerRef.current) {
      clearInterval(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    if (session && refreshInterval > 0 && status === "stopped") {
      refreshTimerRef.current = setInterval(
        () => void refreshView(),
        refreshInterval,
      );
    }
    return () => {
      if (refreshTimerRef.current) clearInterval(refreshTimerRef.current);
    };
  }, [session, refreshInterval, refreshView, status]);

  // Reconnect when viewport preset changes (desktop fixed modes only).
  useEffect(() => {
    if (!session || isMobile) return;
    void refreshView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportMode]);

  // In auto mode (always on mobile), keep Chrome viewport aligned with the
  // visible canvas area so text stays legible instead of CSS-downscaled.
  // Delegated to the shared hook also used by BrowserWorkspace.
  useAutoViewportResize({
    enabled: !!(session && (isMobile || viewportMode === "auto")),
    containerRef,
    isStreaming,
    sendEvent,
  });

  const handleAiPanelToggle = useCallback(() => {
    setIsAiPanelOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(BROWSER_AI_PANEL_KEY, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const handleAiPanelClose = useCallback(() => {
    setIsAiPanelOpen(false);
    try {
      localStorage.setItem(BROWSER_AI_PANEL_KEY, "false");
    } catch {
      /* ignore */
    }
  }, []);

  // --- Skill recording guide ---
  const [browserRecording, setBrowserRecording] = useState(false);
  const [browserRecordingId, setBrowserRecordingId] = useState<string | null>(
    null,
  );
  const [browserLastRecordingId, setBrowserLastRecordingId] = useState<
    string | null
  >(null);
  const [skillGuideOpen, setSkillGuideOpen] = useState(false);

  const openSkillGuide = useCallback(() => {
    setSkillGuideOpen(true);
  }, []);

  // Skill name (task objective) — set later by user in AI chat panel
  const [skillName, setSkillName] = useState<string>("");

  const handleStartRecording = useCallback(async () => {
    setSkillGuideOpen(false);

    // Force-open the AI panel so the user can see the conversation
    setIsAiPanelOpen(true);
    try {
      localStorage.setItem(BROWSER_AI_PANEL_KEY, "true");
    } catch {
      /* ignore */
    }

    try {
      const data = await browserApi.startRecording({
        name: `browser-skill-${Date.now()}`,
      });
      if (data.ok) {
        setBrowserRecording(true);
        const rid = data.recordingId ?? null;
        setBrowserRecordingId(rid);
        if (rid) setBrowserLastRecordingId(rid);
        antMessage.success(
          t("browser.recordReplay.started", "已开始浏览器录制"),
        );

        // Push a prompt asking the user to input their task objective
        chatStore.appendPushMessage(
          '🎬 录制已开始！\n\n请输入你的 **任务目标**（这将成为技能名称和触发关键词），例如："登录OA系统"、"查询天气"等。',
        );
      } else {
        antMessage.error(
          data.error || t("browser.recordReplay.startFailed", "开始录制失败"),
        );
      }
    } catch (err) {
      antMessage.error(
        err instanceof Error
          ? err.message
          : t("browser.recordReplay.startFailed", "开始录制失败"),
      );
    }
  }, [antMessage, t]);

  const envReady = Boolean(envStatus?.browsers_ok);
  const needsEnable = Boolean(envStatus?.needs_enable) && !envReady;
  const showEdgeControls = Boolean(session) && isStreaming && frameReady;

  return {
    embedded,
    isVisible,
    t,
    modal,
    antMessage,
    isMobile,
    currentUser,
    browserProfile,
    searchParams,
    threadFromUrl,
    envStatus,
    setEnvStatus,
    envLoading,
    setEnvLoading,
    installPhase,
    setInstallPhase,
    installLogs,
    setInstallLogs,
    uninstalling,
    setUninstalling,
    uninstallLogs,
    setUninstallLogs,
    envModalOpen,
    setEnvModalOpen,
    controlsOpen,
    setControlsOpen,
    frameReady,
    setFrameReady,
    logEndRef,
    installLogRef,
    installAbortRef,
    uninstallAbortRef,
    bookmarks,
    isBookmarked,
    toggle,
    remove,
    session,
    setSession,
    creating,
    setCreating,
    navUrl,
    setNavUrl,
    urlEditingRef,
    isAiPanelOpen,
    setIsAiPanelOpen,
    aiPlacement,
    setAiPlacement,
    assistantPlacement,
    viewportMode,
    setViewportMode,
    resolveViewport,
    viewportSelectOptions,
    refreshSelectOptions,
    refreshInterval,
    setRefreshInterval,
    refreshTimerRef,
    containerRef,
    canvasRef,
    profileIdRef,
    viewerRef,
    status,
    streamTabs,
    connect,
    disconnect,
    sendEvent,
    streamNavigate,
    switchTab,
    closeTab,
    newTab,
    isStreaming,
    handleFrameReadyChange,
    attachProfile,
    startStream,
    refreshEnv,
    refreshSessions,
    startInstall,
    cancelInstall,
    handleCopyInstallLog,
    handleUninstall,
    openEnvModal,
    closeEnvModal,
    handleViewportChange,
    handleRefreshIntervalChange,
    createSession,
    closeSession,
    shutdownBrowser,
    refreshView,
    handleAiPanelToggle,
    handleAiPanelClose,
    browserRecording,
    setBrowserRecording,
    browserRecordingId,
    setBrowserRecordingId,
    browserLastRecordingId,
    setBrowserLastRecordingId,
    skillGuideOpen,
    setSkillGuideOpen,
    openSkillGuide,
    skillName,
    setSkillName,
    handleStartRecording,
    envReady,
    needsEnable,
    showEdgeControls,
  };
}

export type RemoteBrowserState = ReturnType<typeof useRemoteBrowserState>;
