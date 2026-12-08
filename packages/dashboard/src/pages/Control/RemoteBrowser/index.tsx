/**
 * Remote Browser page — octop-browser sessions (same backend as chat).
 *
 * UI matches the original Playwright page: install flow, address bar,
 * tab bar, canvas interaction, viewport / refresh controls.
 *
 * Frames arrive over WebSocket (/browser-stream/ws) instead of screenshot polling.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Alert,
  App,
  Button,
  Modal,
  Result,
  Select,
  Space,
  Spin,
  Tooltip,
  Typography,
} from "@/ui";

import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Copy,
  Globe,
  Maximize2,
  Play,
  RefreshCw,
  Square,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Sheet, SheetContent, SheetHeader, SheetTitle, cn } from "@octop/ui";

import StreamEdgeControls from "../../../components/StreamEdgeControls/StreamEdgeControls";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import PageShell from "../../../layouts/PageShell";
import PeerOnlyRemoteAlert from "../../../components/PeerOnlyRemoteAlert";
import BrowserAiPanel from "../../../components/BrowserAiPanel";
import {
  readAssistantPlacement,
  type AssistantPlacement,
} from "../../../components/AssistantFrame/AssistantFrame";
import SkillRecordGuideModal from "../../../components/SkillRecordGuideModal";
import BrowserViewer, {
  type BrowserViewerHandle,
} from "../../../components/BrowserViewer";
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
import {
  useBrowserViewController,
  deriveActiveTabUrl,
} from "../../../hooks/useBrowserViewController";
import { useRemoteBrowserBookmarks } from "../../../hooks/useRemoteBrowserBookmarks";
import type { RemoteBrowserBookmark } from "../../../api/modules/preferences";
import { copyText } from "../../../utils/copyText";
import { showApiError } from "../../../utils/showApiToast";
import {
  useViewportMode,
  VIEWPORT_MODE_OPTIONS,
  type ViewportMode,
} from "../../../hooks/useViewportMode";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useLandscapeFullscreen } from "../../../hooks/useLandscapeFullscreen";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { resolveBrowserProfile } from "../../../utils/browserProfile";

const INSTALL_PROGRESS_CLASS =
  "flex w-[min(520px,92%)] flex-col items-center justify-center gap-4 px-5 py-6";
const INSTALL_PROGRESS_TITLE_CLASS =
  "text-center text-[15px] font-semibold text-foreground";
const INSTALL_LOG_CLASS =
  "max-h-[280px] w-full overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs leading-normal text-muted-foreground";
const CONTROLS_SECTION_CLASS = "flex flex-col gap-2";
const CONTROLS_LABEL_CLASS = "text-xs text-muted-foreground";

const { Text } = Typography;

interface BrowserTab {
  idx: number;
  id: number | string;
  url: string;
  title: string;
  active: boolean;
}

interface ViewSession {
  id: string;
  url: string;
  tabs: BrowserTab[];
}

interface EnvStatus {
  playwright: boolean;
  browsers_ok: boolean;
  harness_browser: boolean;
  /** True when Playwright-managed Chromium dirs exist (uninstall target). */
  playwright_chromium?: boolean;
  chrome_path?: string | null;
  /** "system" | "playwright" when browsers_ok */
  chrome_source?: "system" | "playwright" | null;
  error: string | null;
  /** Image shipped Chromium; the user has not confirmed enablement. */
  needs_enable?: boolean;
}

type InstallPhase =
  | "idle"
  | "installing"
  | "install_success"
  | "install_failed";

const REFRESH_STORAGE_KEY = "octop:remote-browser:refresh-interval";
const PROFILE_STORAGE_KEY = "octop:remote-browser:harness-profile";
const LEGACY_SESSION_STORAGE_KEY = "octop:remote-browser:session-id";
/** Whether the user left the remote-browser stream open last time. */
const STREAM_ACTIVE_KEY = "octop:remote-browser:stream-active";
const DEFAULT_REFRESH_INTERVAL = 500;
const DEFAULT_START_URL = "https://cloud.tencent.com";
const BROWSER_AI_PANEL_KEY = "octop:remote-browser:ai-panel-open";
const BROWSER_AI_PLACEMENT_KEY = "octop:remote-browser:ai-placement";

function profileStorageKey(userId?: number): string {
  return userId == null
    ? PROFILE_STORAGE_KEY
    : `${PROFILE_STORAGE_KEY}:${userId}`;
}

function persistProfile(profile: string, userId?: number) {
  try {
    localStorage.setItem(profileStorageKey(userId), profile);
    localStorage.removeItem(LEGACY_SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function readStreamActive(): boolean {
  try {
    return localStorage.getItem(STREAM_ACTIVE_KEY) === "1";
  } catch {
    return false;
  }
}

function setStreamActive(active: boolean) {
  try {
    if (active) {
      localStorage.setItem(STREAM_ACTIVE_KEY, "1");
    } else {
      localStorage.removeItem(STREAM_ACTIVE_KEY);
    }
  } catch {
    /* ignore */
  }
}

function tabsFromStream(
  streamTabs: {
    id: number | string;
    url: string;
    title: string;
    active: boolean;
  }[],
): BrowserTab[] {
  return streamTabs.map((t, idx) => ({
    idx,
    id: t.id,
    url: t.url,
    title: t.title,
    active: t.active,
  }));
}

function viewFromProfile(profileId: string, tabs: BrowserTab[]): ViewSession {
  return {
    id: profileId,
    url: deriveActiveTabUrl(tabs),
    tabs,
  };
}

// ---------- BookmarkBar ----------

function BookmarkBar({
  bookmarks,
  onOpen,
  onRemove,
}: {
  bookmarks: RemoteBrowserBookmark[];
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="navigation"
      aria-label={t("remoteBrowser.bookmarkBarTitle", "书签栏")}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        overflowX: "auto",
        padding: "2px 8px",
        scrollbarWidth: "none",
        background: "var(--background)",
        borderBottom: "none",
        minHeight: 28,
      }}
    >
      {bookmarks.map((bm) => (
        <Tooltip key={bm.url} title={bm.url} mouseEnterDelay={0.5}>
          <div
            onClick={() => onOpen(bm.url)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "2px 8px",
              borderRadius: 4,
              cursor: "pointer",
              whiteSpace: "nowrap",
              maxWidth: 160,
              fontSize: 12,
              background: "var(--background)",
              border: "1px solid var(--border)",
              color: "var(--muted-foreground)",
              userSelect: "none",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--foreground)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--muted-foreground)";
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {bm.title}
            </span>
            <button
              type="button"
              aria-label={t("remoteBrowser.bookmarkRemove", "移除书签")}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(bm.url);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                padding: 0,
                border: "none",
                background: "transparent",
                cursor: "pointer",
                color: "inherit",
                opacity: 0.7,
                flexShrink: 0,
              }}
            >
              <X size={12} />
            </button>
          </div>
        </Tooltip>
      ))}
    </div>
  );
}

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

export default function RemoteBrowserPage({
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

  const renderInstallLog = (
    maxHeight?: number,
    extraClass?: string,
    emptyLabel?: string,
  ) => (
    <div
      ref={installLogRef}
      className={cn(INSTALL_LOG_CLASS, extraClass)}
      style={maxHeight !== undefined ? { maxHeight } : undefined}
    >
      {installLogs.length === 0 ? (
        <div>
          {emptyLabel ?? t("remoteBrowser.installing", "正在启动安装...")}
        </div>
      ) : (
        installLogs.map((line, i) => <div key={i}>{line}</div>)
      )}
      <div ref={logEndRef} />
    </div>
  );

  const renderViewportUninstallProgress = () => (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw
        size={32}
        className="animate-spin text-muted-foreground"
      />
      <div className={INSTALL_PROGRESS_TITLE_CLASS}>
        {t("remoteBrowser.uninstalling", "正在卸载…")}
      </div>
      <div className={INSTALL_LOG_CLASS}>
        {uninstallLogs.length === 0 ? (
          <div>{t("remoteBrowser.uninstalling", "正在卸载…")}</div>
        ) : (
          uninstallLogs.map((line, i) => <div key={i}>{line}</div>)
        )}
      </div>
    </div>
  );

  const renderViewportInstallProgress = () => (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw
        size={32}
        className="animate-spin text-muted-foreground"
      />
      <div className={INSTALL_PROGRESS_TITLE_CLASS}>
        {t("remoteBrowser.installProgress", "正在安装中…")}
      </div>
      {renderInstallLog()}
      <div className="flex justify-center">
        <Button onClick={cancelInstall}>{t("common.cancel")}</Button>
      </div>
    </div>
  );

  const renderEnvModalContent = () => {
    if (envLoading && installPhase === "idle") {
      return (
        <div style={{ display: "flex", justifyContent: "center", padding: 32 }}>
          <Spin />
        </div>
      );
    }

    if (installPhase === "installing") {
      return (
        <div>
          <div style={{ textAlign: "center", marginBottom: 12 }}>
            <Spin />
            <Text style={{ marginLeft: 8 }}>
              {t("remoteBrowser.installingBrowser", "正在安装...")}
            </Text>
          </div>
          {renderInstallLog()}
        </div>
      );
    }

    if (installPhase === "install_success") {
      return (
        <Result
          icon={
            <CheckCircle2 size={40} color="var(--success)" />
          }
          title={t("remoteBrowser.installSuccess", "安装成功")}
          subTitle={t(
            "remoteBrowser.installSuccessHint",
            "浏览器已就绪，可启动会话",
          )}
          style={{ padding: "8px 0" }}
        />
      );
    }

    if (installPhase === "install_failed") {
      return (
        <div>
          <Result
            icon={<Terminal size={40} color="var(--destructive)" />}
            title={t("remoteBrowser.installFailed", "安装失败")}
            subTitle={t(
              "remoteBrowser.installFailedHint",
              "自动安装失败，请重试。",
            )}
            style={{ padding: "8px 0" }}
          />
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 6,
              }}
            >
              <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>
                {t("remoteBrowser.installLog", "安装日志")}
              </span>
              <Button
                size="small"
                icon={<Copy size={14} />}
                onClick={() => void handleCopyInstallLog()}
              >
                {t("common.copyErrorForOctop", "复制错误信息")}
              </Button>
            </div>
            {renderInstallLog(180, undefined, t("common.installLogEmpty"))}
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                lineHeight: 1.6,
                color: "var(--muted-foreground)",
              }}
            >
              {t(
                "common.askOctopHint",
                "若安装失败，可复制下方错误信息发给 Octop 排查。",
              )}
            </div>
          </div>
        </div>
      );
    }

    if (envReady) {
      return (
        <Result
          icon={
            <CheckCircle2 size={40} color="var(--success)" />
          }
          title={t("remoteBrowser.browserAlreadyInstalled", "浏览器已就绪")}
          subTitle={t(
            "remoteBrowser.envReady",
            "可以帮你打开网页、填写表单和截图了",
          )}
          style={{ padding: "8px 0" }}
        />
      );
    }

    if (!envStatus?.playwright) {
      // octop-browser works without Playwright, so this is informational
      // rather than a blocking error
      if (envStatus?.harness_browser) {
        return (
          <Alert
            type="info"
            showIcon
            message={t(
              "remoteBrowser.playwrightOptional",
              "playwright 包未安装（可选）",
            )}
            description={t(
              "remoteBrowser.playwrightOptionalDesc",
              "octop-browser (CDP) 已就绪，浏览器功能可用。如需 Playwright 备用模式，可安装 octop[browser] extras。",
            )}
          />
        );
      }
      return (
        <Alert
          type="error"
          showIcon
          message={t("remoteBrowser.playwrightMissing", "playwright 包未安装")}
          description={envStatus?.error ?? undefined}
        />
      );
    }

    return (
      <Result
        icon={<AlertCircle size={40} color="var(--warning)" />}
        title={
          needsEnable
            ? t("remoteBrowser.enableTitle", "浏览器已安装，尚未启用")
            : t("remoteBrowser.notInstalled", "未检测到可用浏览器")
        }
        subTitle={
          needsEnable
            ? t("remoteBrowser.enableHint")
            : t(
                "remoteBrowser.notInstalledHint",
                "Octop 需要浏览器才能帮你自动打开网页、填写表单和截图。点击下方按钮即可自动安装，无需手动配置。",
              )
        }
        style={{ padding: "8px 0" }}
      />
    );
  };

  const envModalFooter = () => {
    if (installPhase === "installing") {
      return <Button onClick={closeEnvModal}>{t("common.cancel")}</Button>;
    }
    if (installPhase === "install_failed") {
      return (
        <Space>
          <Button onClick={closeEnvModal}>{t("common.close")}</Button>
          <Button type="primary" onClick={startInstall}>
            {t("remoteBrowser.installRetry", "重新安装")}
          </Button>
        </Space>
      );
    }
    if (installPhase === "install_success") {
      return (
        <Button type="primary" onClick={closeEnvModal}>
          {t("common.close")}
        </Button>
      );
    }
    if (!envReady) {
      return (
        <Space>
          <Button onClick={closeEnvModal}>{t("common.close")}</Button>
          <Button type="primary" onClick={startInstall}>
            {needsEnable
              ? t("remoteBrowser.enable", "启用浏览器")
              : t("remoteBrowser.install", "安装浏览器")}
          </Button>
        </Space>
      );
    }
    return (
      <Button type="primary" onClick={closeEnvModal}>
        {t("common.close")}
      </Button>
    );
  };

  const tabs = useMemo(() => session?.tabs ?? [], [session?.tabs]);

  const currentBookmarked = isBookmarked(navUrl);

  const openBookmark = useCallback(
    (url: string) => {
      const target = normalizeUrl(url);
      if (!target) return;
      setNavUrl(target);
      streamNavigate(target);
    },
    [streamNavigate],
  );

  const handleFullscreen = useLandscapeFullscreen(containerRef, {
    isMobile,
    onError: () =>
      antMessage.error(t("remoteBrowser.fullscreenFailed", "无法进入全屏")),
  });

  const openControlsDrawer = useCallback(() => setControlsOpen(true), []);
  const closeControlsDrawer = useCallback(() => setControlsOpen(false), []);

  const renderControlsDrawer = () => (
    <div className="flex flex-col gap-4">
      <div className={CONTROLS_SECTION_CLASS}>
        <span className={CONTROLS_LABEL_CLASS}>
          {t("remoteBrowser.autoRefresh", "自动刷新")}
        </span>
        <Select
          size="middle"
          className="w-full"
          value={refreshInterval}
          onChange={handleRefreshIntervalChange}
          options={refreshSelectOptions}
        />
      </div>
      <div className={CONTROLS_SECTION_CLASS}>
        <span className={CONTROLS_LABEL_CLASS}>
          {t("remoteBrowser.viewportMode", "视口模式")}
        </span>
        <Select
          size="middle"
          className="w-full"
          value={viewportMode}
          onChange={handleViewportChange}
          options={viewportSelectOptions}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Button
          block
          icon={<Maximize2 size={14} />}
          onClick={() => {
            closeControlsDrawer();
            void handleFullscreen();
          }}
        >
          {t("remoteBrowser.fullscreen", "全屏")}
        </Button>
        {session ? (
          <Button
            block
            danger
            icon={<Square size={14} />}
            onClick={() => {
              closeControlsDrawer();
              shutdownBrowser();
            }}
          >
            {t("remoteBrowser.stop", "关闭浏览器")}
          </Button>
        ) : null}
      </div>
    </div>
  );

  const checkAction = {
    label: t("remoteBrowser.checkInstallShort", "检查"),
    onClick: openEnvModal,
    icon:
      envReady && !envLoading ? (
        <CheckCircle2
          size={14}
          style={{ color: "var(--success)" }}
        />
      ) : (
        <Globe size={14} />
      ),
    type: envReady ? ("default" as const) : ("primary" as const),
    title: t(
      "remoteBrowser.checkInstallTip",
      "检查本机是否已准备好浏览器，未安装时可一键安装",
    ),
  };

  const uninstallAction = envStatus?.playwright_chromium
    ? {
        label: t("remoteBrowser.uninstall", "卸载"),
        onClick: handleUninstall,
        icon: <Trash2 size={14} />,
        loading: uninstalling,
        disabled: uninstalling || envLoading,
        // Neutral outline to match the Experts-page toolbar buttons (was danger red).
        type: "default" as const,
      }
    : undefined;

  const pageBody = (
    <>
      <Modal
        title={t("remoteBrowser.checkInstall", "检查浏览器")}
        open={envModalOpen}
        onCancel={closeEnvModal}
        footer={envModalFooter()}
        width={isMobile ? "100%" : 520}
        style={isMobile ? { top: 20, maxWidth: "100vw" } : undefined}
        destroyOnHidden
        maskClosable={installPhase !== "installing"}
      >
        {renderEnvModalContent()}
      </Modal>

      <SkillRecordGuideModal
        open={skillGuideOpen}
        onCancel={() => setSkillGuideOpen(false)}
        onStartRecording={handleStartRecording}
        envReady={envReady}
      />

      <Sheet
        open={controlsOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeControlsDrawer();
        }}
      >
        <SheetContent
          side={isMobile ? "bottom" : "right"}
          keepMounted
          className="sm:max-w-none"
          style={
            isMobile
              ? { height: "min(70vh, 520px)" }
              : { width: 320, maxWidth: "100vw" }
          }
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("remoteBrowser.controlsTitle", "控制面板")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {renderControlsDrawer()}
          </div>
        </SheetContent>
      </Sheet>

      <div className="flex h-full min-h-0 flex-col gap-3 max-md:gap-2">
        {!embedded ? (
          <PeerOnlyRemoteAlert
            hintKey="peerOnlyBrowser"
            style={{ marginBottom: 0 }}
          />
        ) : null}
        <div
          className={cn(
            "flex min-h-0 flex-1 overflow-hidden",
            (isMobile || (isAiPanelOpen && assistantPlacement === "bottom")) &&
              "flex-col",
          )}
        >
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            ref={containerRef}
          >
            {session ? (
              <>
                {bookmarks.length > 0 && (
                  <BookmarkBar
                    bookmarks={bookmarks}
                    onOpen={openBookmark}
                    onRemove={remove}
                  />
                )}
                <BrowserViewer
                  ref={viewerRef}
                  status={status}
                  tabs={streamTabs}
                  switchTab={switchTab}
                  closeTab={closeTab}
                  newTab={newTab}
                  sendEvent={sendEvent}
                  navUrl={navUrl}
                  onNavUrlChange={setNavUrl}
                  onNavigate={(url) => streamNavigate(url)}
                  interactive={Boolean(session)}
                  bookmarked={currentBookmarked}
                  onToggleBookmark={toggle}
                  addressBarExtra={
                    <>
                      <Button
                        size="small"
                        type={isAiPanelOpen ? "primary" : "default"}
                        icon={<Bot size={14} />}
                        onClick={handleAiPanelToggle}
                        aria-label={t("remoteBrowser.ai.title", "AI 助手")}
                        title={t("remoteBrowser.ai.title", "AI 助手")}
                      >
                        {isMobile
                          ? null
                          : t("remoteBrowser.ai.title", "AI 助手")}
                      </Button>
                      <Tooltip
                        title={t(
                          "skillRecordGuide.buttonTip",
                          "录制浏览器操作，生成可复用的技能脚本",
                        )}
                      >
                        <Button
                          size="small"
                          icon={<Sparkles size={14} />}
                          onClick={openSkillGuide}
                          aria-label={t(
                            "skillRecordGuide.buttonLabel",
                            "技能录制",
                          )}
                        >
                          {isMobile
                            ? null
                            : t("skillRecordGuide.buttonLabel", "技能录制")}
                        </Button>
                      </Tooltip>
                      <Tooltip title={t("remoteBrowser.stop", "关闭浏览器")}>
                        <Button
                          size="small"
                          danger
                          icon={<Square size={14} />}
                          onClick={shutdownBrowser}
                          aria-label={t("remoteBrowser.stop", "关闭浏览器")}
                        >
                          {isMobile
                            ? null
                            : t("remoteBrowser.stop", "关闭浏览器")}
                        </Button>
                      </Tooltip>
                    </>
                  }
                  overlay={
                    <StreamEdgeControls
                      visible={showEdgeControls}
                      isMobile={isMobile}
                      fullscreenLabel={t("remoteBrowser.fullscreen", "全屏")}
                      controlsLabel={t(
                        "remoteBrowser.openControls",
                        "控制与快捷操作",
                      )}
                      streamingLabel={
                        isStreaming
                          ? t("remoteBrowser.streaming", "推流中")
                          : t("remoteBrowser.connecting", "连接中")
                      }
                      onFullscreen={() => void handleFullscreen()}
                      onOpenControls={openControlsDrawer}
                    />
                  }
                  onFrameReadyChange={handleFrameReadyChange}
                />
              </>
            ) : (
              <div className="flex min-h-[240px] flex-1 items-stretch justify-center overflow-auto rounded-lg border-none bg-background">
                {installPhase === "installing" ? (
                  renderViewportInstallProgress()
                ) : uninstalling ? (
                  renderViewportUninstallProgress()
                ) : (
                  <StreamSetupGuide
                    plain
                    icon={<OctopEmptyMascot />}
                    title={
                      envReady
                        ? t("remoteBrowser.startBrowserTitle", "启动远程浏览器")
                        : t("remoteBrowser.setupTitle", "需要安装浏览器")
                    }
                    description={
                      envReady
                        ? t(
                            "remoteBrowser.startBrowserDesc",
                            "环境已就绪，按以下步骤开始远程浏览与操控",
                          )
                        : t(
                            "remoteBrowser.setupDesc",
                            "先安装浏览器，即可开始远程浏览和自动操作网页",
                          )
                    }
                    steps={
                      envReady
                        ? [
                            {
                              label: t(
                                "remoteBrowser.startBrowserIdleStep1",
                                "点击下方「启动浏览器」建立会话",
                              ),
                            },
                            {
                              label: t(
                                "remoteBrowser.startBrowserIdleStep2",
                                "在地址栏输入网址并访问，也可使用收藏夹与 AI 助手",
                              ),
                            },
                          ]
                        : [
                            {
                              label: t(
                                "remoteBrowser.setupStep1",
                                "点击「检查」，确认本机是否已有可用浏览器",
                              ),
                            },
                            {
                              label: t(
                                "remoteBrowser.setupStep2",
                                "若组件缺失，在弹窗中一键安装浏览器环境",
                              ),
                            },
                            {
                              label: t(
                                "remoteBrowser.setupStep3",
                                "安装完成后，点击「启动浏览器」开始会话",
                              ),
                            },
                          ]
                    }
                    primaryAction={
                      envReady
                        ? {
                            label: creating
                              ? t(
                                  "remoteBrowser.ai.startingBrowser",
                                  "正在启动...",
                                )
                              : t("remoteBrowser.startBrowser", "启动浏览器"),
                            onClick: () => void createSession(),
                            loading: creating,
                            disabled: !envReady,
                            icon: <Play size={14} />,
                          }
                        : checkAction
                    }
                    secondaryAction={envReady ? checkAction : uninstallAction}
                    extraAction={envReady ? uninstallAction : undefined}
                  />
                )}
              </div>
            )}
          </div>

          {isAiPanelOpen && (
            <BrowserAiPanel
              tabs={tabs}
              currentUrl={session?.url || navUrl}
              profileId={profileIdRef.current}
              placement={assistantPlacement}
              placementLocked={isMobile}
              hidden={!isVisible}
              onPlacementChange={setAiPlacement}
              onClose={handleAiPanelClose}
              browserRecording={browserRecording}
              browserRecordingId={browserRecordingId}
              browserLastRecordingId={browserLastRecordingId}
              setBrowserRecording={setBrowserRecording}
              setBrowserRecordingId={setBrowserRecordingId}
              setBrowserLastRecordingId={setBrowserLastRecordingId}
              skillName={skillName}
              onSkillNameSet={setSkillName}
              browserSessionActive={!!session}
              browserStarting={creating}
              onStartBrowser={() => void createSession()}
            />
          )}
        </div>
      </div>
    </>
  );

  if (embedded) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {pageBody}
      </div>
    );
  }

  return (
    <PageShell
      title={t("pageShell.browser.title", "浏览器 AI+")}
      subtitle={t(
        "pageShell.browser.subtitle",
        "查看并操控远端无头浏览器，实时接管专家的网页操作",
      )}
      fill
    >
      {pageBody}
    </PageShell>
  );
}
