import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  App,
  Button,
  Modal,
  Result,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
} from "@/ui";

import {
  CheckCircle2,
  Copy,
  FolderOpen,
  LayoutGrid,
  Maximize2,
  Monitor,
  PlugZap,
  RefreshCw,
  Terminal,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Sheet, SheetContent, SheetHeader, SheetTitle, cn } from "@octop/ui";

import StreamConnectingIndicator from "../../../components/StreamConnectingIndicator";
import StreamEdgeControls from "../../../components/StreamEdgeControls/StreamEdgeControls";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import ForbiddenPage from "../../../components/ForbiddenPage";
import PageShell from "../../../layouts/PageShell";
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
  cancelDesktopInstall,
  resetDesktopInstall,
  type DesktopInstallPhase,
} from "../../../hooks/useDesktopInstall";
import { useDesktopCanvasInteraction } from "../../../hooks/useDesktopCanvasInteraction";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useLandscapeFullscreen } from "../../../hooks/useLandscapeFullscreen";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { userCan } from "../../../utils/permissions";
import { copyText } from "../../../utils/copyText";
import { showApiError } from "../../../utils/showApiToast";
import { wsStreamErrorMessage } from "../../../utils/apiError";
import {
  DESKTOP_FPS_PRESETS,
  DESKTOP_RESOLUTION_OPTIONS,
  desktopFpsLabel,
  desktopResolutionLabel,
  isDesktopResolution,
  type DesktopResolution,
} from "../../../utils/desktopViewport";
import { sendDesktopAction } from "./desktopShortcuts";
import { OctopEmptyMascot } from "../../../components/EmptyState";

const EMBEDDED_ROOT_CLASS = "flex h-full min-h-0 flex-col overflow-hidden";
const INSTALL_PROGRESS_CLASS =
  "flex w-[min(520px,92%)] flex-col items-center justify-center gap-4 px-5 py-6";
const INSTALL_PROGRESS_TITLE_CLASS =
  "text-center text-[15px] font-semibold text-foreground";
const INSTALL_LOG_CLASS =
  "max-h-[280px] w-full overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs leading-normal text-muted-foreground";
const SETTING_ITEM_CLASS = "flex min-w-0 flex-col items-stretch gap-1.5";
const SETTING_LABEL_CLASS = "text-xs text-muted-foreground";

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

export default function DesktopPanel({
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

  const renderControlsContent = () => (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-border bg-muted p-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-foreground">
            {t("remoteDesktop.streamSettings", "推流设置")}
          </span>
          {isStreaming ? (
            <Tag color="success" style={{ margin: 0 }}>
              {status === "streaming"
                ? t("remoteDesktop.streaming", "推流中")
                : status === "reconnecting"
                ? t("remoteDesktop.reconnecting", "重连中")
                : t("remoteDesktop.connecting", "连接中")}
            </Tag>
          ) : (
            <Tag style={{ margin: 0 }}>{t("remoteDesktop.idle", "未连接")}</Tag>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2.5">
          {envStatus?.platform === "linux" ? (
            <div className={SETTING_ITEM_CLASS}>
              <span className={SETTING_LABEL_CLASS}>
                {t("remoteDesktop.resolution", "分辨率")}
              </span>
              <Select
                size="middle"
                className="w-full"
                value={resolution}
                disabled={geometryBusy}
                onChange={(v) => handleResolutionChange(v)}
                options={DESKTOP_RESOLUTION_OPTIONS.map((o) => ({
                  value: o.value,
                  label: desktopResolutionLabel(o.value),
                }))}
              />
            </div>
          ) : null}
          <div className={SETTING_ITEM_CLASS}>
            <span className={SETTING_LABEL_CLASS}>
              {t("remoteDesktop.streamFps", "帧率")}
            </span>
            <Select
              size="middle"
              className="w-full"
              value={maxFps}
              onChange={handleFpsChange}
              options={DESKTOP_FPS_PRESETS.map((fps) => ({
                value: fps,
                label: desktopFpsLabel(fps),
              }))}
            />
          </div>
        </div>
      </div>

      {isMobile && (
        <Button
          block
          icon={<Maximize2 size={14} />}
          onClick={() => {
            closeControlsDrawer();
            void handleFullscreen();
          }}
        >
          {t("remoteDesktop.fullscreen", "全屏")}
        </Button>
      )}

      <div className="rounded-lg border border-border bg-muted p-3">
        <div className="mb-2.5">
          <span className="text-[13px] font-semibold text-foreground">
            {t("remoteDesktop.shortcuts", "快捷操作")}
          </span>
        </div>
        <div className="flex flex-col overflow-hidden rounded-md border border-border bg-card">
          {shortcutItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="flex min-h-[44px] w-full cursor-pointer items-center gap-3 border-0 border-b border-border bg-transparent px-3 py-2.5 text-left transition-[background] duration-150 last:border-b-0 hover:enabled:bg-accent active:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-[0.42]"
                onClick={item.onClick}
                disabled={item.disabled}
              >
                <span
                  className={cn(
                    "inline-flex size-8 shrink-0 items-center justify-center rounded-md",
                    shortcutIconToneClass[item.tone],
                  )}
                >
                  <Icon size={16} strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1 text-[13px] leading-[1.35] font-medium text-foreground">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2.5 mb-0 text-xs leading-normal text-muted-foreground">
          {t(
            "remoteDesktop.mobileHint",
            "点击画面可操控远程桌面；快捷按钮会发送常用快捷键。",
          )}
        </p>
      </div>
    </div>
  );

  const cancelInstall = useCallback(() => {
    cancelDesktopInstall();
    message.info(
      t(
        "remoteDesktop.installCancelHint",
        "已取消安装请求，服务端可能仍在继续安装，请稍后刷新状态。",
      ),
    );
  }, [t]);

  const handleCopyInstallLog = useCallback(async () => {
    const title = t("remoteDesktop.installFailed", "安装失败");
    const hint = t("remoteDesktop.installFailedHint");
    const logBody =
      installLogs.length > 0
        ? installLogs.join("\n")
        : t("common.installLogEmpty");
    const payload = `${title}\n${hint}\n\n${logBody}`;
    const ok = await copyText(payload);
    if (ok) {
      message.success(t("common.copied", "Copied to clipboard"));
    } else {
      message.error(t("common.copyFailed", "Failed to copy to clipboard"));
    }
  }, [installLogs, t]);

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
          {emptyLabel ?? t("remoteDesktop.installing", "正在启动安装...")}
        </div>
      ) : (
        installLogs.map((line, i) => <div key={i}>{line}</div>)
      )}
    </div>
  );

  const renderViewportUninstallProgress = () => (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw size={32} className="animate-spin opacity-60" />
      <div className={INSTALL_PROGRESS_TITLE_CLASS}>
        {t("remoteDesktop.uninstalling", "正在卸载…")}
      </div>
      <div className={INSTALL_LOG_CLASS}>
        {uninstallLogs.length === 0 ? (
          <div>{t("remoteDesktop.uninstalling", "正在卸载…")}</div>
        ) : (
          uninstallLogs.map((line, i) => <div key={i}>{line}</div>)
        )}
      </div>
    </div>
  );

  const renderViewportInstallProgress = () => (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw size={32} className="animate-spin opacity-60" />
      <div className={INSTALL_PROGRESS_TITLE_CLASS}>
        {desktopBundled
          ? t("remoteDesktop.enabling", "正在启用桌面…")
          : t("remoteDesktop.installProgress", "正在安装中…")}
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
        <div style={{ textAlign: "center", padding: 24 }}>
          {t("remoteDesktop.checking", "正在检测桌面环境...")}
        </div>
      );
    }

    if (installPhase === "installing") {
      return (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Alert
            type="warning"
            showIcon
            message={t("remoteDesktop.resourceWarningTitle", "资源占用提示")}
            description={t("remoteDesktop.resourceWarningDesc")}
          />
          {renderInstallLog()}
        </Space>
      );
    }

    if (installPhase === "install_success") {
      return (
        <Result
          icon={
            <CheckCircle2 size={40} color="var(--success)" />
          }
          title={t("remoteDesktop.installSuccess", "桌面环境已就绪")}
          subTitle={t("remoteDesktop.installSuccessHint")}
          style={{ padding: "8px 0" }}
        />
      );
    }

    if (installPhase === "install_failed") {
      return (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Result
            icon={<Terminal size={40} color="var(--destructive)" />}
            title={t("remoteDesktop.installFailed", "安装失败")}
            subTitle={t("remoteDesktop.installFailedHint")}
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
                {t("remoteDesktop.installLog", "安装日志")}
              </span>
              <Button
                size="small"
                icon={<Copy size={14} />}
                onClick={() => void handleCopyInstallLog()}
              >
                {t("common.copyErrorForOctop", "复制错误信息")}
              </Button>
            </div>
            {renderInstallLog(
              160,
              "max-h-[160px]",
              t("common.installLogEmpty"),
            )}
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
        </Space>
      );
    }

    if (needsMacPermissions) {
      return (
        <Alert
          type="warning"
          showIcon
          message={t(
            "remoteDesktop.macPermissionsTitle",
            "需要 macOS 系统权限",
          )}
          description={t("remoteDesktop.macPermissionsDesc", {
            permissions: permissionLabels.join(
              t("remoteDesktop.permJoin", "、"),
            ),
          })}
        />
      );
    }

    if (envReady) {
      return (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Result
            icon={
              <CheckCircle2 size={40} color="var(--success)" />
            }
            title={t("remoteDesktop.envReady", "桌面环境已就绪")}
            subTitle={
              envStatus?.display
                ? t("remoteDesktop.displayReady", {
                    display: envStatus.display,
                  })
                : undefined
            }
            style={{ padding: "8px 0" }}
          />
          {envStatus?.native_capture ? (
            <Alert
              type="info"
              showIcon
              message={t("remoteDesktop.nativeReadyTitle", "本机桌面已就绪")}
              description={t(
                "remoteDesktop.nativeReadyDesc",
                "将直接捕获本机屏幕并注入键鼠，无需安装虚拟桌面。",
              )}
            />
          ) : (
            <Alert
              type="info"
              showIcon
              message={t("remoteDesktop.resourceInfoTitle", "关于资源占用")}
              description={t("remoteDesktop.resourceInfoDesc")}
            />
          )}
        </Space>
      );
    }

    if (desktopBundled) {
      return (
        <Alert
          type="info"
          showIcon
          message={t("remoteDesktop.enableTitle", "桌面组件已安装")}
          description={t("remoteDesktop.enableDesc")}
        />
      );
    }

    return (
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Alert
          type="warning"
          showIcon
          message={t("remoteDesktop.resourceWarningTitle", "资源占用提示")}
          description={t("remoteDesktop.resourceWarningDesc")}
        />
      </Space>
    );
  };

  const envModalFooter = () => {
    if (installPhase === "installing") {
      return (
        <Button onClick={closeEnvModal}>
          {t("remoteDesktop.hideInstall", "隐藏进度")}
        </Button>
      );
    }
    if (installPhase === "install_failed") {
      return (
        <Space>
          <Button onClick={closeEnvModal}>{t("common.close")}</Button>
          <Button type="primary" onClick={startInstall}>
            {t("remoteDesktop.installRetry", "重新安装")}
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
    if (needsMacPermissions) {
      return (
        <Space>
          <Button onClick={closeEnvModal}>{t("common.close")}</Button>
          <Button
            type="primary"
            loading={envLoading}
            onClick={() => void refreshEnv()}
          >
            {t("remoteDesktop.recheck", "重新检测")}
          </Button>
        </Space>
      );
    }
    if (!envReady) {
      return (
        <Space>
          <Button onClick={closeEnvModal}>{t("common.close")}</Button>
          <Button type="primary" onClick={startInstall}>
            {desktopBundled
              ? t("remoteDesktop.enable", "启用桌面")
              : envStatus?.native_capture
              ? t("remoteDesktop.installDeps", "安装依赖")
              : t("remoteDesktop.install", "安装桌面环境")}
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

  const pageTitle = t("nav.remoteDesktop", "远程桌面");
  const pageSubtitle = t(
    "pageShell.desktop.subtitle",
    "查看并操控 Octop 主机操作系统桌面，远程完成桌面操作",
  );
  const setupMascot = <OctopEmptyMascot />;

  if (user === null) {
    const loading = (
      <div className="flex min-h-[240px] flex-1 items-center justify-center">
        <Spin size="large" />
      </div>
    );
    if (embedded) {
      return <div className={EMBEDDED_ROOT_CLASS}>{loading}</div>;
    }
    return (
      <PageShell title={pageTitle} subtitle={pageSubtitle} fill>
        {loading}
      </PageShell>
    );
  }

  if (!canDesktop) {
    return <ForbiddenPage />;
  }

  const headerActions = isStreaming ? (
    <Space size={8} wrap>
      <Tooltip title={t("remoteDesktop.disconnect", "断开")}>
        <Button
          size={isMobile ? "small" : "middle"}
          danger
          icon={<Unplug size={14} />}
          onClick={handleDisconnect}
          aria-label={t("remoteDesktop.disconnect", "断开")}
        >
          {!isMobile && t("remoteDesktop.disconnect", "断开")}
        </Button>
      </Tooltip>
    </Space>
  ) : undefined;

  const checkGuideAction = needsMacPermissions
    ? {
        label: t("remoteDesktop.recheck", "重新检测"),
        onClick: () => void refreshEnv(),
        icon: <RefreshCw size={14} />,
        loading: envLoading,
        type: envReady ? ("default" as const) : ("primary" as const),
      }
    : {
        label: t("remoteDesktop.checkInstallShort", "检查"),
        onClick: openEnvModal,
        icon:
          envReady && !envLoading ? (
            <CheckCircle2
              size={14}
              style={{ color: "var(--success)" }}
            />
          ) : (
            <Monitor size={14} />
          ),
        type: envReady ? ("default" as const) : ("primary" as const),
        title: t("remoteDesktop.checkInstallTip"),
      };

  const connectGuideAction = {
    label: t("remoteDesktop.connect", "连接"),
    onClick: handleConnect,
    icon: <PlugZap size={14} />,
    disabled: !envReady,
    type: envReady ? ("primary" as const) : ("default" as const),
    title: envReady
      ? undefined
      : needsMacPermissions
      ? t(
          "remoteDesktop.connectDisabledPerms",
          "请先在系统设置中开启屏幕录制与辅助功能权限，然后重启 Octop",
        )
      : t("remoteDesktop.connectDisabled"),
  };

  const uninstallGuideAction = canUninstall
    ? {
        label: t("remoteDesktop.uninstall", "卸载"),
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
        title={t("remoteDesktop.checkInstall", "检测桌面")}
        open={envModalOpen}
        onCancel={closeEnvModal}
        footer={envModalFooter()}
        width={isMobile ? "100%" : 560}
        style={isMobile ? { top: 20, maxWidth: "100vw" } : undefined}
        destroyOnHidden
        maskClosable={installPhase !== "installing"}
      >
        {renderEnvModalContent()}
      </Modal>

      <div className="flex h-full min-h-0 flex-col gap-3">
        {embedded && headerActions ? (
          <div className="flex shrink-0 justify-end">{headerActions}</div>
        ) : null}
        {needsMacPermissions && !showStream && (
          <Alert
            type="warning"
            showIcon
            message={t(
              "remoteDesktop.macPermissionsTitle",
              "需要 macOS 系统权限",
            )}
            description={t("remoteDesktop.macPermissionsDesc", {
              permissions: permissionLabels.join(
                t("remoteDesktop.permJoin", "、"),
              ),
            })}
            style={{ marginBottom: 12 }}
            action={
              <Button
                size="small"
                loading={envLoading}
                onClick={() => void refreshEnv()}
              >
                {t("remoteDesktop.recheck", "重新检测")}
              </Button>
            }
          />
        )}
        {envReady && !showStream && envStatus?.native_capture && (
          <Alert
            type="success"
            showIcon
            message={t("remoteDesktop.nativeReadyTitle", "本机桌面已就绪")}
            description={t(
              "remoteDesktop.nativeReadyDesc",
              "将直接捕获本机屏幕并注入键鼠，无需安装虚拟桌面。",
            )}
          />
        )}
        <div
          ref={viewportRef}
          className={cn(
            "relative flex min-h-[240px] flex-1 items-stretch justify-center overflow-auto rounded-lg border-none bg-background",
            isMobile && "min-h-0 rounded-md",
          )}
        >
          {!showStream ? (
            installPhase === "installing" ? (
              renderViewportInstallProgress()
            ) : uninstalling ? (
              renderViewportUninstallProgress()
            ) : (
              <StreamSetupGuide
                wide
                plain
                icon={setupMascot}
                title={
                  envReady
                    ? t("remoteDesktop.connectTitle", "连接远程桌面")
                    : needsMacPermissions
                    ? t(
                        "remoteDesktop.macPermissionsTitle",
                        "需要 macOS 系统权限",
                      )
                    : t("remoteDesktop.subtitle", "控制 Octop 主机操作系统桌面")
                }
                description={
                  envReady
                    ? t(
                        "remoteDesktop.connectIdleDesc",
                        "点击下方「连接」开始实时操控主机桌面",
                      )
                    : needsMacPermissions
                    ? t("remoteDesktop.macPermissionsGuideDesc", {
                        permissions: permissionLabels.join(
                          t("remoteDesktop.permJoin", "、"),
                        ),
                      })
                    : t(
                        "remoteDesktop.setupDesc",
                        "按以下步骤完成环境配置，即可在浏览器中远程操控主机桌面",
                      )
                }
                steps={
                  envReady
                    ? [
                        {
                          label: t("remoteDesktop.idleStep1", "建立会话"),
                          detail: t(
                            "remoteDesktop.idleStep1Detail",
                            "点击「连接」，打开远程桌面会话。",
                          ),
                        },
                        {
                          label: t("remoteDesktop.idleStep2", "直接操作"),
                          detail: t(
                            "remoteDesktop.idleStep2Detail",
                            "在画面里点击、拖动和输入，就能操控主机桌面。",
                          ),
                        },
                      ]
                    : needsMacPermissions
                    ? [
                        {
                          label: t(
                            "remoteDesktop.macPermStep1",
                            "打开系统设置",
                          ),
                          detail: t(
                            "remoteDesktop.macPermStep1Detail",
                            "进入「系统设置 → 隐私与安全性」。",
                          ),
                        },
                        {
                          label: t("remoteDesktop.macPermStep2", "勾选权限"),
                          detail: t("remoteDesktop.macPermStep2Detail", {
                            permissions: permissionLabels.join(
                              t("remoteDesktop.permJoin", "、"),
                            ),
                            defaultValue:
                              "在「{{permissions}}」里勾选正在运行 Octop 的终端或应用。",
                          }),
                        },
                        {
                          label: t(
                            "remoteDesktop.macPermStep3",
                            "重启后再检测",
                          ),
                          detail: t(
                            "remoteDesktop.macPermStep3Detail",
                            "重启 Octop（octop run），回到本页点击「重新检测」。",
                          ),
                        },
                      ]
                    : desktopBundled
                    ? [
                        {
                          label: t(
                            "remoteDesktop.enableStep1",
                            "组件已在镜像里",
                          ),
                          detail: t(
                            "remoteDesktop.enableStep1Detail",
                            "虚拟桌面和浏览器已经打包好，当前没有运行。",
                          ),
                        },
                        {
                          label: t("remoteDesktop.enableStep2", "启用桌面"),
                          detail: t(
                            "remoteDesktop.enableStep2Detail",
                            "点击「启用桌面」确认启动。启动后会占用一些内存。",
                          ),
                        },
                        {
                          label: t("remoteDesktop.enableStep3", "开始操控"),
                          detail: t(
                            "remoteDesktop.enableStep3Detail",
                            "启动完成后点击「连接」，即可看屏并用键鼠操作。",
                          ),
                        },
                      ]
                    : [
                        {
                          label: t("remoteDesktop.setupStep1", "检查环境"),
                          detail: t(
                            "remoteDesktop.setupStep1Detail",
                            "点击「检查」，确认 Python 依赖和桌面环境是否已经装好。",
                          ),
                        },
                        {
                          label: t("remoteDesktop.setupStep2", "按引导安装"),
                          detail: t(
                            "remoteDesktop.setupStep2Detail",
                            "还没装好时，在弹窗里完成安装。Linux 没有图形界面时可以一键搭虚拟桌面。",
                          ),
                        },
                        {
                          label: t("remoteDesktop.setupStep3", "连接桌面"),
                          detail: t(
                            "remoteDesktop.setupStep3Detail",
                            "环境就绪后点击「连接」，在浏览器里看屏幕并用键鼠操作。",
                          ),
                        },
                      ]
                }
                primaryAction={envReady ? connectGuideAction : checkGuideAction}
                secondaryAction={
                  envReady ? checkGuideAction : connectGuideAction
                }
                extraAction={uninstallGuideAction}
              />
            )
          ) : (
            <div className="relative flex size-full min-h-0 flex-1 items-center justify-center bg-background">
              {isStreaming && !frameReady && (
                <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-3">
                  <StreamConnectingIndicator
                    label={
                      status === "connecting"
                        ? t("remoteDesktop.connecting", "连接中")
                        : status === "reconnecting"
                        ? t("remoteDesktop.reconnecting", "重连中")
                        : t("remoteDesktop.waitingFrame", "等待画面…")
                    }
                  />
                </div>
              )}
              <StreamEdgeControls
                visible={showEdgeControls}
                isMobile={isMobile}
                fullscreenLabel={t("remoteDesktop.fullscreen", "全屏")}
                controlsLabel={t(
                  "remoteDesktop.openControls",
                  "控制与快捷操作",
                )}
                streamingLabel={
                  status === "streaming"
                    ? t("remoteDesktop.streaming", "推流中")
                    : t("remoteDesktop.connecting", "连接中")
                }
                onFullscreen={() => void handleFullscreen()}
                onOpenControls={openControlsDrawer}
              />
              <canvas
                ref={canvasRef}
                className={cn(
                  "block max-h-full max-w-full cursor-crosshair outline-none",
                  isMobile && "h-auto w-full object-contain",
                  !frameReady && "invisible absolute",
                )}
                onPointerDown={interaction.onPointerDown}
                onPointerMove={interaction.onPointerMove}
                onPointerLeave={interaction.onPointerLeave}
                onDoubleClick={interaction.onDoubleClick}
                onContextMenu={interaction.onContextMenu}
                onWheel={interaction.onWheel}
                onKeyDown={interaction.onKeyDown}
                onKeyUp={interaction.onKeyUp}
                {...interaction.canvasProps}
              />
            </div>
          )}
        </div>
      </div>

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
              ? { height: "min(75vh, 560px)" }
              : { width: 360, maxWidth: "100vw" }
          }
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("remoteDesktop.controlsTitle", "控制面板")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {renderControlsContent()}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );

  if (embedded) {
    return <div className={EMBEDDED_ROOT_CLASS}>{pageBody}</div>;
  }

  return (
    <PageShell
      title={pageTitle}
      subtitle={pageSubtitle}
      fill
      actions={headerActions}
    >
      {pageBody}
    </PageShell>
  );
}
