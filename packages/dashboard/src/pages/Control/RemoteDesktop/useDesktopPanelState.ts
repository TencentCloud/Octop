import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App } from "@/ui";

import {
  FolderOpen,
  LayoutGrid,
  Monitor,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  desktopApi,
  type DesktopStatusResponse,
} from "../../../api/modules/desktop";
import {
  paintBase64JpegToCanvas,
  clearCanvas,
} from "../../../utils/browserCanvas";
import {
  useDesktopStream,
  type DesktopStreamError,
} from "../../../hooks/useDesktopStream";
import {
  useDesktopInstall,
  startDesktopInstall,
  resetDesktopInstall,
  type DesktopInstallPhase,
} from "../../../hooks/useDesktopInstall";
import { useDesktopCanvasInteraction } from "../../../hooks/useDesktopCanvasInteraction";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useLandscapeFullscreen } from "../../../hooks/useLandscapeFullscreen";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { userCan } from "../../../utils/permissions";
import { showApiError } from "../../../utils/showApiToast";
import { wsStreamErrorMessage } from "../../../utils/apiError";
import {
  DESKTOP_FPS_PRESETS,
  isDesktopResolution,
  type DesktopResolution,
} from "../../../utils/desktopViewport";
import { sendDesktopAction } from "./desktopShortcuts";

export const EMBEDDED_ROOT_CLASS =
  "flex h-full min-h-0 flex-col overflow-hidden";
export const INSTALL_PROGRESS_CLASS =
  "flex w-[min(520px,92%)] flex-col items-center justify-center gap-4 px-5 py-6";
export const INSTALL_PROGRESS_TITLE_CLASS =
  "text-center text-[15px] font-semibold text-foreground";
export const INSTALL_LOG_CLASS =
  "max-h-70 w-full overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs leading-normal text-muted-foreground";
export const SETTING_ITEM_CLASS = "flex min-w-0 flex-col items-stretch gap-1.5";
export const SETTING_LABEL_CLASS = "text-xs text-muted-foreground";

const RESOLUTION_STORAGE_KEY = "octop:remote-desktop:resolution";
const FPS_STORAGE_KEY = "octop:remote-desktop:max-fps";
const DEFAULT_RESOLUTION: DesktopResolution = "1920x1080";
const DEFAULT_MAX_FPS = 10;

type DesktopPanelProps = {
  /** Skip PageShell when mounted inside the remote-desktop hub. */
  embedded?: boolean;
  /** When false (hidden hub tab), pause the live stream. */
  isVisible?: boolean;
};

export function useDesktopPanelState({
  embedded = false,
  isVisible = true,
}: DesktopPanelProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const user = useCurrentUser();
  const canDesktop = userCan(user, "desktop");
  const isMobile = useIsMobile();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const uninstallAbortRef = useRef<AbortController | null>(null);
  const installLogRef = useRef<HTMLDivElement | null>(null);
  const streamDesiredRef = useRef(false);

  const [envStatus, setEnvStatus] = useState<DesktopStatusResponse | null>(
    null,
  );
  const [envLoading, setEnvLoading] = useState(false);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const openControlsDrawer = useCallback(() => setControlsOpen(true), []);
  const closeControlsDrawer = useCallback(() => setControlsOpen(false), []);
  const { phase: installPhase, logs: installLogs } = useDesktopInstall();
  const [uninstalling, setUninstalling] = useState(false);
  const [uninstallLogs, setUninstallLogs] = useState<string[]>([]);
  const [screenSize, setScreenSize] = useState({ width: 1920, height: 1080 });
  const screenSizeRef = useRef({ width: 1920, height: 1080 });
  const [resolution, setResolution] = useState<DesktopResolution>(() => {
    try {
      const saved = localStorage.getItem(RESOLUTION_STORAGE_KEY);
      if (saved && isDesktopResolution(saved)) return saved;
    } catch {
      // ignore
    }
    return DEFAULT_RESOLUTION;
  });
  const [maxFps, setMaxFps] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(FPS_STORAGE_KEY);
      if (saved) {
        const n = Number(saved);
        if (DESKTOP_FPS_PRESETS.some((v) => v === n)) return n;
      }
    } catch {
      // ignore
    }
    return DEFAULT_MAX_FPS;
  });
  const [geometryBusy, setGeometryBusy] = useState(false);
  const [frameReady, setFrameReady] = useState(false);
  const { status, connect, sendEvent, disconnect } = useDesktopStream();

  const setupInstalled = envStatus?.setup_state === "ready";
  const desktopBundled = envStatus?.setup_state === "needs_start";
  const envReady = Boolean(setupInstalled && envStatus?.ok);
  const permissionLabels = (envStatus?.permissions_needed ?? []).map((p) =>
    p === "screen_recording"
      ? t("remoteDesktop.permScreenRecording", "屏幕录制")
      : p === "accessibility"
        ? t("remoteDesktop.permAccessibility", "辅助功能")
        : p,
  );
  const needsMacPermissions =
    Boolean(setupInstalled) &&
    envStatus?.platform === "darwin" &&
    (envStatus?.permissions_needed?.length ?? 0) > 0;
  const canUninstall =
    Boolean(envStatus) &&
    envStatus?.setup_state !== "deps_missing" &&
    envStatus?.setup_state !== "unsupported";
  const isStreaming =
    status === "streaming" ||
    status === "connecting" ||
    status === "reconnecting";
  const showStream = isStreaming;
  const showEdgeControls = status === "streaming" && frameReady;

  useEffect(() => {
    if (status === "connecting" || status === "reconnecting") {
      setFrameReady(false);
      clearCanvas(canvasRef.current);
    } else if (
      status === "idle" ||
      status === "stopped" ||
      status === "error"
    ) {
      setFrameReady(false);
      clearCanvas(canvasRef.current);
    }
  }, [status]);

  const requireStream = useCallback(() => {
    if (status === "streaming") return true;
    message.info(t("remoteDesktop.shortcutsNeedConnect", "请先连接远程桌面"));
    return false;
  }, [status, t]);

  const refreshEnv = useCallback(async () => {
    setEnvLoading(true);
    try {
      const data = await desktopApi.status();
      setEnvStatus(data);
      return data;
    } catch (err) {
      showApiError(
        err,
        t("remoteDesktop.statusFailed", "获取远程桌面状态失败"),
        t,
      );
      return null;
    } finally {
      setEnvLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (canDesktop) {
      void refreshEnv();
    }
  }, [canDesktop, refreshEnv]);

  useEffect(() => {
    if (installLogRef.current) {
      installLogRef.current.scrollTop = installLogRef.current.scrollHeight;
    }
  }, [installLogs]);

  useEffect(
    () => () => {
      uninstallAbortRef.current?.abort();
    },
    [],
  );

  // React to install completion. The install runs in a module-level store, so
  // this fires whenever a mounted page observes the terminal phase — including
  // after navigating back to the page while an install was in progress.
  const prevInstallPhaseRef = useRef<DesktopInstallPhase>(installPhase);
  useEffect(() => {
    const prev = prevInstallPhaseRef.current;
    prevInstallPhaseRef.current = installPhase;
    if (installPhase === "install_success") {
      setEnvModalOpen(false);
      void refreshEnv();
      if (prev === "installing") {
        message.success(t("remoteDesktop.installSuccess", "桌面环境已就绪"));
      }
      resetDesktopInstall();
    } else if (installPhase === "install_failed") {
      setEnvModalOpen(true);
    }
  }, [installPhase, refreshEnv, t]);

  const startInstall = useCallback(() => {
    startDesktopInstall();
    setEnvModalOpen(false);
  }, []);

  const handleUninstall = useCallback(() => {
    if (!canUninstall || uninstalling) return;
    const confirmText = envStatus?.native_capture
      ? t(
          "remoteDesktop.uninstallConfirmNative",
          "将移除远程桌面所需的 Python 组件，是否继续？",
        )
      : t(
          "remoteDesktop.uninstallConfirmLinux",
          "将停止虚拟桌面服务并移除已安装组件，是否继续？",
        );
    modal.confirm({
      title: t("remoteDesktop.uninstallTitle", "卸载远程桌面"),
      content: confirmText,
      okText: t("remoteDesktop.uninstall", "卸载"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: () =>
        new Promise<void>((resolve, reject) => {
          if (isStreaming) {
            disconnect();
          }
          setUninstalling(true);
          setUninstallLogs([]);
          const hide = message.loading(
            t("remoteDesktop.uninstalling", "正在卸载…"),
            0,
          );
          uninstallAbortRef.current = desktopApi.uninstallDesktop(
            (line) => setUninstallLogs((prev) => [...prev, line]),
            (success) => {
              uninstallAbortRef.current = null;
              setUninstalling(false);
              hide();
              void refreshEnv().then((data) => {
                const removed =
                  success ||
                  data?.setup_state === "deps_missing" ||
                  data?.setup_state === "needs_install";
                if (removed) {
                  setUninstallLogs([]);
                  message.success(
                    t("remoteDesktop.uninstallSuccess", "远程桌面已卸载"),
                  );
                  resolve();
                  return;
                }
                message.error(t("remoteDesktop.uninstallFailed", "卸载失败"));
                reject(new Error("uninstall failed"));
              });
            },
          );
        }),
    });
  }, [
    canUninstall,
    disconnect,
    envStatus?.native_capture,
    isStreaming,
    refreshEnv,
    t,
    uninstalling,
  ]);

  const openEnvModal = useCallback(() => {
    setEnvModalOpen(true);
    if (installPhase !== "installing") {
      resetDesktopInstall();
    }
    void refreshEnv();
  }, [installPhase, refreshEnv]);

  const closeEnvModal = useCallback(() => {
    setEnvModalOpen(false);
    if (
      installPhase === "install_success" ||
      installPhase === "install_failed"
    ) {
      void refreshEnv();
    }
  }, [installPhase, refreshEnv]);

  useEffect(() => {
    if (envStatus?.geometry && isDesktopResolution(envStatus.geometry)) {
      setResolution(envStatus.geometry);
    }
  }, [envStatus?.geometry]);

  const streamCallbacks = useCallback(
    () => ({
      onFrame: (data: string, width: number, height: number) => {
        setFrameReady(true);
        if (width > 0 && height > 0) {
          const prev = screenSizeRef.current;
          if (prev.width !== width || prev.height !== height) {
            screenSizeRef.current = { width, height };
            setScreenSize({ width, height });
          }
        }
        paintBase64JpegToCanvas(canvasRef.current, data);
      },
      onError: (err: DesktopStreamError) =>
        message.error(
          wsStreamErrorMessage(
            err,
            t("remoteDesktop.streamError", "远程桌面连接失败"),
            t,
          ),
        ),
      onActionResult: ({ ok }: { ok: boolean }) => {
        if (!ok) {
          message.error(t("remoteDesktop.shortcutFailed", "快捷操作发送失败"));
        }
      },
    }),
    [t],
  );

  const startStream = useCallback(() => {
    connect(streamCallbacks(), { quality: 80, maxFps });
  }, [connect, maxFps, streamCallbacks]);

  const applyResolution = useCallback(
    async (value: DesktopResolution) => {
      setResolution(value);
      try {
        localStorage.setItem(RESOLUTION_STORAGE_KEY, value);
      } catch {
        // ignore
      }
      if (envStatus?.platform !== "linux") return;
      setGeometryBusy(true);
      try {
        await desktopApi.setGeometry(value);
        await refreshEnv();
        if (isStreaming) startStream();
      } catch (err) {
        showApiError(
          err,
          t("remoteDesktop.geometryFailed", "切换分辨率失败"),
          t,
        );
      } finally {
        setGeometryBusy(false);
      }
    },
    [envStatus?.platform, isStreaming, refreshEnv, startStream, t],
  );

  const handleResolutionChange = useCallback(
    (value: DesktopResolution) => {
      if (envStatus?.platform === "linux" && isStreaming) {
        modal.confirm({
          title: t("remoteDesktop.geometryRestartTitle", "切换分辨率"),
          content: t(
            "remoteDesktop.geometryRestartWarning",
            "将重启虚拟桌面，当前连接会短暂中断。",
          ),
          okText: t("common.confirm", "确定"),
          cancelText: t("common.cancel", "取消"),
          onOk: () => applyResolution(value),
        });
        return;
      }
      void applyResolution(value);
    },
    [applyResolution, envStatus?.platform, isStreaming, t],
  );

  const handleFpsChange = useCallback(
    (fps: number) => {
      setMaxFps(fps);
      try {
        localStorage.setItem(FPS_STORAGE_KEY, String(fps));
      } catch {
        // ignore
      }
      if (isStreaming) {
        connect(streamCallbacks(), { quality: 80, maxFps: fps });
      }
    },
    [connect, isStreaming, streamCallbacks],
  );

  const handleEvent = useCallback(
    (event: Record<string, unknown>) => {
      sendEvent(event);
    },
    [sendEvent],
  );

  const interaction = useDesktopCanvasInteraction({
    enabled: status === "streaming" && frameReady,
    canvasRef,
    screenWidth: screenSize.width,
    screenHeight: screenSize.height,
    onEvent: handleEvent,
  });

  const handleConnect = useCallback(() => {
    if (!envReady) {
      if (needsMacPermissions) {
        message.warning(
          t(
            "remoteDesktop.connectDisabledPerms",
            "请先在系统设置中开启屏幕录制与辅助功能权限，然后重启 Octop",
          ),
        );
        return;
      }
      openEnvModal();
      return;
    }
    streamDesiredRef.current = true;
    startStream();
  }, [envReady, needsMacPermissions, openEnvModal, startStream, t]);

  const handleDisconnect = useCallback(() => {
    streamDesiredRef.current = false;
    disconnect();
    clearCanvas(canvasRef.current);
  }, [disconnect]);

  // Pause/resume when the hub tab is hidden so phone/desktop don't stream at once.
  useEffect(() => {
    if (!isVisible) {
      disconnect();
      clearCanvas(canvasRef.current);
      return;
    }
    if (streamDesiredRef.current && envReady) {
      startStream();
    }
  }, [isVisible, disconnect, startStream, envReady]);

  const handleRefreshStream = useCallback(() => {
    if (!requireStream()) return;
    startStream();
    message.success(t("remoteDesktop.refreshStreamDone", "画面已刷新"));
  }, [requireStream, startStream, t]);

  const handleFullscreen = useLandscapeFullscreen(viewportRef, {
    isMobile,
    onError: () =>
      message.error(t("remoteDesktop.fullscreenFailed", "无法进入全屏")),
  });

  const runShortcut = useCallback(
    (action: Parameters<typeof sendDesktopAction>[1]) => {
      if (!requireStream()) return;
      if (!sendDesktopAction(sendEvent, action)) {
        message.error(t("remoteDesktop.shortcutFailed", "快捷操作发送失败"));
      }
    },
    [requireStream, sendEvent, t],
  );

  const handleShowDesktop = useCallback(() => {
    runShortcut("show_desktop");
  }, [runShortcut]);

  const handleOpenMenu = useCallback(() => {
    runShortcut("open_menu");
  }, [runShortcut]);

  const handleOpenTerminal = useCallback(() => {
    runShortcut("open_terminal");
  }, [runShortcut]);

  const handleOpenFiles = useCallback(() => {
    runShortcut("open_files");
  }, [runShortcut]);

  const handleCloseWindow = useCallback(() => {
    runShortcut("close_window");
  }, [runShortcut]);

  type ShortcutTone =
    | "blue"
    | "emerald"
    | "violet"
    | "amber"
    | "rose"
    | "orange";

  const shortcutIconToneClass: Record<ShortcutTone, string> = {
    blue: "bg-[rgba(59,130,246,0.12)] text-[#3b82f6] dark:bg-[rgba(96,165,250,0.16)] dark:text-[#60a5fa]",
    emerald:
      "bg-[rgba(16,185,129,0.12)] text-[#10b981] dark:bg-[rgba(52,211,153,0.16)] dark:text-[#34d399]",
    violet:
      "bg-[rgba(139,92,246,0.12)] text-[#8b5cf6] dark:bg-[rgba(167,139,250,0.16)] dark:text-[#a78bfa]",
    amber:
      "bg-[rgba(245,158,11,0.14)] text-[#f59e0b] dark:bg-[rgba(251,191,36,0.16)] dark:text-[#fbbf24]",
    rose: "bg-[rgba(244,63,94,0.12)] text-[#f43f5e] dark:bg-[rgba(251,113,133,0.16)] dark:text-[#fb7185]",
    orange:
      "bg-[rgba(249,115,22,0.12)] text-[#f97316] dark:bg-[rgba(251,146,60,0.16)] dark:text-[#fb923c]",
  };

  const shortcutItems = useMemo(
    () => [
      {
        id: "showDesktop",
        label: t("remoteDesktop.showDesktop", "进入桌面"),
        icon: LayoutGrid,
        tone: "blue" as const,
        onClick: handleShowDesktop,
      },
      {
        id: "openTerminal",
        label: t("remoteDesktop.openTerminal", "终端"),
        icon: Terminal,
        tone: "emerald" as const,
        onClick: handleOpenTerminal,
      },
      {
        id: "openMenu",
        label: t("remoteDesktop.openMenu", "开始菜单"),
        icon: Monitor,
        tone: "violet" as const,
        onClick: handleOpenMenu,
      },
      {
        id: "openFiles",
        label: t("remoteDesktop.openFiles", "文件管理"),
        icon: FolderOpen,
        tone: "amber" as const,
        onClick: handleOpenFiles,
      },
      {
        id: "closeWindow",
        label: t("remoteDesktop.closeWindow", "关闭窗口"),
        icon: X,
        tone: "rose" as const,
        onClick: handleCloseWindow,
      },
      {
        id: "refreshStream",
        label: t("remoteDesktop.refreshStream", "刷新画面"),
        icon: RefreshCw,
        tone: "orange" as const,
        onClick: handleRefreshStream,
        disabled: !isStreaming,
      },
    ],
    [
      t,
      handleShowDesktop,
      handleOpenTerminal,
      handleOpenMenu,
      handleOpenFiles,
      handleCloseWindow,
      handleRefreshStream,
      isStreaming,
    ],
  );

  return {
    embedded,
    isVisible,
    t,
    modal,
    message,
    user,
    canDesktop,
    isMobile,
    canvasRef,
    viewportRef,
    uninstallAbortRef,
    installLogRef,
    streamDesiredRef,
    envStatus,
    setEnvStatus,
    envLoading,
    setEnvLoading,
    envModalOpen,
    setEnvModalOpen,
    controlsOpen,
    setControlsOpen,
    openControlsDrawer,
    closeControlsDrawer,
    installPhase,
    installLogs,
    uninstalling,
    setUninstalling,
    uninstallLogs,
    setUninstallLogs,
    screenSize,
    setScreenSize,
    screenSizeRef,
    resolution,
    setResolution,
    maxFps,
    setMaxFps,
    geometryBusy,
    setGeometryBusy,
    frameReady,
    setFrameReady,
    status,
    connect,
    sendEvent,
    disconnect,
    setupInstalled,
    desktopBundled,
    envReady,
    permissionLabels,
    needsMacPermissions,
    canUninstall,
    isStreaming,
    showStream,
    showEdgeControls,
    requireStream,
    refreshEnv,
    prevInstallPhaseRef,
    startInstall,
    handleUninstall,
    openEnvModal,
    closeEnvModal,
    streamCallbacks,
    startStream,
    applyResolution,
    handleResolutionChange,
    handleFpsChange,
    handleEvent,
    interaction,
    handleConnect,
    handleDisconnect,
    handleRefreshStream,
    handleFullscreen,
    runShortcut,
    handleShowDesktop,
    handleOpenMenu,
    handleOpenTerminal,
    handleOpenFiles,
    handleCloseWindow,
    shortcutIconToneClass,
    shortcutItems,
  };
}

export type DesktopPanelState = ReturnType<typeof useDesktopPanelState>;
