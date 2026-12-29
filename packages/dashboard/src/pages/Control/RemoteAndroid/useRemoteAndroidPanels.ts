import { useCallback, useEffect, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from "react";
import { message } from "@/utils/message";
import { useTranslation } from "react-i18next";

import { usePathTabs } from "@/hooks/usePathTabs";
import {
  mobileApi,
  type MobileDeviceInfo,
  type MobileStatusResponse,
} from "@/api/modules/mobile";
import { useMobileStream } from "@/hooks/useMobileStream";
import { useCanvasRemotePointer } from "@/hooks/useCanvasRemotePointer";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useAgent } from "@/context/AgentContext";
import { userCan } from "@/utils/permissions";
import { showApiError } from "@/utils/showApiToast";
import {
  MOBILE_AI_PANEL_HEIGHT_KEY,
  MOBILE_AI_PANEL_KEY,
  MOBILE_AI_PANEL_MAX_HEIGHT,
  MOBILE_AI_PANEL_MAX_WIDTH,
  MOBILE_AI_PANEL_MIN_HEIGHT,
  MOBILE_AI_PANEL_MIN_WIDTH,
  MOBILE_AI_PANEL_WIDTH_KEY,
  REMOTE_PHONE_VIEW_TABS,
  RemoteAndroidPageProps,
  SHELL_PANEL_OPEN_KEY,
  SHELL_SPLIT_DEFAULT_WIDTH,
  SHELL_SPLIT_MAX_WIDTH,
  SHELL_SPLIT_MIN_WIDTH,
  SHELL_SPLIT_WIDTH_KEY,
  StreamQualityPreset,
  loadStreamQuality,
} from "./remoteAndroidShared";

export function useRemoteAndroidPanels({
  embedded = false,
  isVisible = true,
}: RemoteAndroidPageProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const {
    activeTab: activePhoneTab,
    handleTabChange: handlePhoneTabChange,
    isMounted: isPhoneTabMounted,
  } = usePathTabs({
    basePath: "/remote-desktop/phone",
    tabs: REMOTE_PHONE_VIEW_TABS,
    storageKey: "octop:remote-phone:view-tab",
    defaultTab: "screen",
  });
  const { activeAgent, activeAgentId, agents } = useAgent((state) => ({
    activeAgent: state.activeAgent,
    activeAgentId: state.activeAgentId,
    agents: state.agents,
  }));
  const user = useCurrentUser();
  const canMobile = userCan(user, "mobile");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamDesiredRef = useRef(false);
  const installAbortRef = useRef<AbortController | null>(null);
  const installLogRef = useRef<HTMLDivElement | null>(null);
  const [installPhase, setInstallPhase] = useState<
    "idle" | "installing" | "success" | "failed"
  >("idle");
  const [installLogs, setInstallLogs] = useState<string[]>([]);
  const [statusData, setStatusData] = useState<MobileStatusResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [device, setDevice] = useState<string>("");
  const [frameReady, setFrameReady] = useState(false);
  const [streamSize, setStreamSize] = useState({ width: 0, height: 0 });
  const [deviceInfo, setDeviceInfo] = useState<MobileDeviceInfo | null>(null);
  const [deviceInfoLoading, setDeviceInfoLoading] = useState(false);
  const [streamQuality, setStreamQuality] =
    useState<StreamQualityPreset>(loadStreamQuality);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(() => {
    try {
      return localStorage.getItem(MOBILE_AI_PANEL_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [aiPanelWidth, setAiPanelWidth] = useState(() => {
    try {
      const saved = localStorage.getItem(MOBILE_AI_PANEL_WIDTH_KEY);
      const n = saved ? Number(saved) : 340;
      if (Number.isFinite(n)) {
        return Math.min(
          Math.max(n, MOBILE_AI_PANEL_MIN_WIDTH),
          MOBILE_AI_PANEL_MAX_WIDTH,
        );
      }
    } catch {
      /* ignore */
    }
    return 340;
  });
  const [aiPanelHeight, setAiPanelHeight] = useState(() => {
    try {
      const saved = localStorage.getItem(MOBILE_AI_PANEL_HEIGHT_KEY);
      const n = saved ? Number(saved) : 320;
      if (Number.isFinite(n)) {
        return Math.min(
          Math.max(n, MOBILE_AI_PANEL_MIN_HEIGHT),
          MOBILE_AI_PANEL_MAX_HEIGHT,
        );
      }
    } catch {
      /* ignore */
    }
    return 320;
  });
  const [shellSplitWidth, setShellSplitWidth] = useState(() => {
    try {
      const saved = localStorage.getItem(SHELL_SPLIT_WIDTH_KEY);
      const n = saved ? Number(saved) : SHELL_SPLIT_DEFAULT_WIDTH;
      if (Number.isFinite(n)) {
        return Math.min(
          Math.max(n, SHELL_SPLIT_MIN_WIDTH),
          SHELL_SPLIT_MAX_WIDTH,
        );
      }
    } catch {
      /* ignore */
    }
    return SHELL_SPLIT_DEFAULT_WIDTH;
  });
  const [isShellPanelOpen, setIsShellPanelOpen] = useState(() => {
    try {
      return localStorage.getItem(SHELL_PANEL_OPEN_KEY) === "true";
    } catch {
      return false;
    }
  });
  const aiDragRef = useRef<{
    startX: number;
    startY: number;
    startSize: number;
  } | null>(null);
  const shellSplitDragRef = useRef<{
    startX: number;
    startSize: number;
  } | null>(null);
  const screenSizeRef = useRef({ width: 1080, height: 1920 });
  const handleStreamActionResultRef = useRef<
    (result: {
      action: string;
      ok: boolean;
      message?: string;
      rotation?: number;
    }) => void
  >(() => {});
  const {
    status: streamStatus,
    connect,
    disconnect,
    sendEvent,
  } = useMobileStream();

  const effectiveActiveAgent =
    activeAgent ??
    (activeAgentId
      ? (agents.find((agent) => agent.agent_id === activeAgentId) ?? null)
      : null);

  const handleAiPanelToggle = useCallback(() => {
    setIsAiPanelOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MOBILE_AI_PANEL_KEY, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const handleAiPanelClose = useCallback(() => {
    setIsAiPanelOpen(false);
    try {
      localStorage.setItem(MOBILE_AI_PANEL_KEY, "false");
    } catch {
      /* ignore */
    }
  }, []);

  const handleAiResizeMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (isMobile) {
        aiDragRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          startSize: aiPanelHeight,
        };
        const onMove = (mv: MouseEvent) => {
          if (!aiDragRef.current) return;
          const delta = aiDragRef.current.startY - mv.clientY;
          const next = Math.min(
            Math.max(
              aiDragRef.current.startSize + delta,
              MOBILE_AI_PANEL_MIN_HEIGHT,
            ),
            MOBILE_AI_PANEL_MAX_HEIGHT,
          );
          setAiPanelHeight(next);
          try {
            localStorage.setItem(MOBILE_AI_PANEL_HEIGHT_KEY, String(next));
          } catch {
            /* ignore */
          }
        };
        const onUp = () => {
          aiDragRef.current = null;
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return;
      }
      aiDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startSize: aiPanelWidth,
      };
      const onMove = (mv: MouseEvent) => {
        if (!aiDragRef.current) return;
        const delta = aiDragRef.current.startX - mv.clientX;
        const next = Math.min(
          Math.max(
            aiDragRef.current.startSize + delta,
            MOBILE_AI_PANEL_MIN_WIDTH,
          ),
          MOBILE_AI_PANEL_MAX_WIDTH,
        );
        setAiPanelWidth(next);
        try {
          localStorage.setItem(MOBILE_AI_PANEL_WIDTH_KEY, String(next));
        } catch {
          /* ignore */
        }
      };
      const onUp = () => {
        aiDragRef.current = null;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [aiPanelHeight, aiPanelWidth, isMobile],
  );

  const handleShellPanelToggle = useCallback(() => {
    setIsShellPanelOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHELL_PANEL_OPEN_KEY, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const handleShellSplitResizeMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startSize = shellSplitWidth;
      let latest = startSize;
      shellSplitDragRef.current = { startX, startSize };
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (mv: MouseEvent) => {
        if (!shellSplitDragRef.current) return;
        mv.preventDefault();
        const delta = shellSplitDragRef.current.startX - mv.clientX;
        latest = Math.min(
          Math.max(
            shellSplitDragRef.current.startSize + delta,
            SHELL_SPLIT_MIN_WIDTH,
          ),
          SHELL_SPLIT_MAX_WIDTH,
        );
        setShellSplitWidth(latest);
      };
      const onUp = () => {
        shellSplitDragRef.current = null;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        try {
          localStorage.setItem(SHELL_SPLIT_WIDTH_KEY, String(latest));
        } catch {
          /* ignore */
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [shellSplitWidth],
  );

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    try {
      const data = await mobileApi.status();
      setStatusData(data);
      const pick = device || data.selected_device || data.devices[0] || "";
      if (pick) setDevice(pick);
    } catch (err) {
      showApiError(
        err,
        t("remoteAndroid.statusFailed", "Failed to load mobile status"),
        t,
      );
    } finally {
      setLoading(false);
    }
  }, [device, t]);

  const handleInstall = useCallback(() => {
    if (installPhase === "installing") return;
    setInstallPhase("installing");
    setInstallLogs([]);
    installAbortRef.current = mobileApi.install(
      (line) => setInstallLogs((prev) => [...prev, line]),
      (ok, error) => {
        installAbortRef.current = null;
        if (ok) {
          setInstallPhase("success");
          message.success(
            t("remoteAndroid.installSuccess", "Android 容器已就绪"),
          );
          void refreshStatus();
          return;
        }
        setInstallPhase("failed");
        if (error) {
          setInstallLogs((prev) => [...prev, error]);
        }
        message.error(
          t("remoteAndroid.installFailed", "容器安装失败，请查看日志后重试"),
        );
      },
    );
  }, [installPhase, refreshStatus, t]);

  const cancelInstall = useCallback(() => {
    installAbortRef.current?.abort();
    installAbortRef.current = null;
    setInstallPhase("idle");
    setInstallLogs([]);
    message.info(
      t(
        "remoteAndroid.installCancelHint",
        "已取消安装请求，服务端可能仍在继续安装，请稍后刷新状态。",
      ),
    );
  }, [t]);

  useEffect(() => {
    if (installLogRef.current) {
      installLogRef.current.scrollTop = installLogRef.current.scrollHeight;
    }
  }, [installLogs]);

  useEffect(() => {
    if (canMobile) void refreshStatus();
  }, [canMobile, refreshStatus]);

  const loadDeviceInfo = useCallback(
    async (serial: string) => {
      if (!serial) {
        setDeviceInfo(null);
        return;
      }
      setDeviceInfoLoading(true);
      try {
        const info = await mobileApi.deviceInfo(serial);
        setDeviceInfo(info);
      } catch (err) {
        setDeviceInfo(null);
        showApiError(
          err,
          t("remoteAndroid.deviceInfoFailed", "Failed to load device details"),
          t,
        );
      } finally {
        setDeviceInfoLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (!canMobile || !device) {
      setDeviceInfo(null);
      return;
    }
    void loadDeviceInfo(device);
  }, [canMobile, device, loadDeviceInfo]);

  // Refresh adb specs again once streaming is up (first probe can race USB).
  useEffect(() => {
    if (!canMobile || !device) return;
    if (streamStatus !== "streaming") return;
    void loadDeviceInfo(device);
  }, [canMobile, device, loadDeviceInfo, streamStatus]);

  // Prefer physical screen size from adb for tap mapping when available.
  useEffect(() => {
    if (deviceInfo?.width && deviceInfo?.height) {
      screenSizeRef.current = {
        width: deviceInfo.width,
        height: deviceInfo.height,
      };
    }
  }, [deviceInfo]);

  const enrichPayload = useCallback(
    (coords: { x: number; y: number }) => ({
      ...coords,
      canvas_width: canvasRef.current?.width ?? 0,
      canvas_height: canvasRef.current?.height ?? 0,
      screen_width: screenSizeRef.current.width,
      screen_height: screenSizeRef.current.height,
    }),
    [],
  );

  const interaction = useCanvasRemotePointer({
    enabled: streamStatus === "streaming",
    canvasRef,
    onEvent: sendEvent,
    enrichPayload,
    sendHoverMoves: false,
  });

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
      if (streamStatus !== "streaming") return;
      e.preventDefault();
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        sendEvent({ type: "type", text: e.key });
      } else {
        sendEvent({ type: "keydown", key: e.key });
      }
    },
    [sendEvent, streamStatus],
  );

  return {
    embedded,
    isVisible,
    t,
    isMobile,
    activePhoneTab,
    handlePhoneTabChange,
    isPhoneTabMounted,
    activeAgent,
    activeAgentId,
    agents,
    user,
    canMobile,
    canvasRef,
    streamDesiredRef,
    installAbortRef,
    installLogRef,
    installPhase,
    setInstallPhase,
    installLogs,
    setInstallLogs,
    statusData,
    setStatusData,
    loading,
    setLoading,
    device,
    setDevice,
    frameReady,
    setFrameReady,
    streamSize,
    setStreamSize,
    deviceInfo,
    setDeviceInfo,
    deviceInfoLoading,
    setDeviceInfoLoading,
    streamQuality,
    setStreamQuality,
    isAiPanelOpen,
    setIsAiPanelOpen,
    aiPanelWidth,
    setAiPanelWidth,
    aiPanelHeight,
    setAiPanelHeight,
    shellSplitWidth,
    setShellSplitWidth,
    isShellPanelOpen,
    setIsShellPanelOpen,
    aiDragRef,
    shellSplitDragRef,
    screenSizeRef,
    handleStreamActionResultRef,
    streamStatus,
    connect,
    disconnect,
    sendEvent,
    effectiveActiveAgent,
    handleAiPanelToggle,
    handleAiPanelClose,
    handleAiResizeMouseDown,
    handleShellPanelToggle,
    handleShellSplitResizeMouseDown,
    refreshStatus,
    handleInstall,
    cancelInstall,
    loadDeviceInfo,
    enrichPayload,
    interaction,
    onKeyDown,
  };
}

export type RemoteAndroidPanels = ReturnType<typeof useRemoteAndroidPanels>;
