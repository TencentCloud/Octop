import { useCallback, useEffect, useEffectEvent, useMemo } from "react";
import type { ReactNode } from "react";
import { Button, Select, Space, Spin, Tooltip, cn } from "@octop/ui";
import { message } from "@/utils/message";
import {
  Bot,
  Camera,
  Circle,
  Download,
  PlugZap,
  Power,
  RefreshCw,
  RotateCw,
  Square,
  TerminalSquare,
  Triangle,
  Unplug,
  Volume1,
  Volume2,
} from "lucide-react";

import { paintBase64JpegToCanvas, clearCanvas } from "@/utils/browserCanvas";
import RemotePhoneIdleGuide from "./RemotePhoneIdleGuide";
import type { RemoteAndroidPanels } from "./useRemoteAndroidPanels";
import {
  PHONE_TAB_ICONS,
  REMOTE_PHONE_VIEW_TABS,
  RailKey,
  STATUS_PILL_BASE_CLASS,
  STREAM_QUALITY_KEY,
  STREAM_QUALITY_PRESETS,
  StreamQualityPreset,
  VIEW_SWITCHER_TAB_ACTIVE_CLASS,
  VIEW_SWITCHER_TAB_CLASS,
} from "./remoteAndroidShared";

export function useRemoteAndroidSession(base: RemoteAndroidPanels) {
  const {
    device,
    t,
    streamQuality,
    setFrameReady,
    streamDesiredRef,
    connect,
    canvasRef,
    screenSizeRef,
    setStreamSize,
    handleStreamActionResultRef,
    setStreamQuality,
    isVisible,
    isMobile,
    activePhoneTab,
    handlePhoneTabChange,
    isPhoneTabMounted,
    installLogRef,
    installPhase,
    installLogs,
    statusData,
    loading,
    frameReady,
    streamSize,
    deviceInfo,
    isAiPanelOpen,
    isShellPanelOpen,
    streamStatus,
    disconnect,
    sendEvent,
    handleAiPanelToggle,
    handleShellPanelToggle,
    refreshStatus,
    handleInstall,
    cancelInstall,
    loadDeviceInfo,
  } = base;

  const handleConnect = useCallback(() => {
    if (!device) {
      message.warning(t("remoteAndroid.pickDevice", "Select a device first"));
      return;
    }
    const preset = STREAM_QUALITY_PRESETS[streamQuality];
    setFrameReady(false);
    streamDesiredRef.current = true;
    connect(
      {
        device,
        quality: preset.quality,
        maxFps: preset.maxFps,
        maxSide: preset.maxSide,
        codec: "jpeg",
      },
      {
        canvas: canvasRef.current,
        onFrame: (base64, width, height) => {
          if (width > 0 && height > 0) {
            screenSizeRef.current = { width, height };
            setStreamSize({ width, height });
          }
          paintBase64JpegToCanvas(canvasRef.current, base64);
          setFrameReady(true);
        },
        onVideoSize: (width, height) => {
          screenSizeRef.current = { width, height };
          setStreamSize({ width, height });
          setFrameReady(true);
        },
        onError: (msg) => message.error(msg),
        onActionResult: (result) => handleStreamActionResultRef.current(result),
      },
    );
  }, [
    canvasRef,
    connect,
    device,
    handleStreamActionResultRef,
    screenSizeRef,
    setFrameReady,
    setStreamSize,
    streamDesiredRef,
    streamQuality,
    t,
  ]);

  const handleStreamQualityChange = useCallback(
    (next: StreamQualityPreset) => {
      setStreamQuality(next);
      try {
        localStorage.setItem(STREAM_QUALITY_KEY, next);
      } catch {
        /* ignore */
      }
      // Reconnect live stream so the new resolution/quality takes effect.
      if (streamStatus === "streaming" || streamStatus === "connecting") {
        const preset = STREAM_QUALITY_PRESETS[next];
        if (!device) return;
        setFrameReady(false);
        streamDesiredRef.current = true;
        connect(
          {
            device,
            quality: preset.quality,
            maxFps: preset.maxFps,
            maxSide: preset.maxSide,
            codec: "jpeg",
          },
          {
            canvas: canvasRef.current,
            onFrame: (base64, width, height) => {
              if (width > 0 && height > 0) {
                screenSizeRef.current = { width, height };
                setStreamSize({ width, height });
              }
              paintBase64JpegToCanvas(canvasRef.current, base64);
              setFrameReady(true);
            },
            onVideoSize: (width, height) => {
              screenSizeRef.current = { width, height };
              setStreamSize({ width, height });
              setFrameReady(true);
            },
            onError: (msg) => message.error(msg),
            onActionResult: (result) =>
              handleStreamActionResultRef.current(result),
          },
        );
      }
    },
    [
      canvasRef,
      connect,
      device,
      handleStreamActionResultRef,
      screenSizeRef,
      setFrameReady,
      setStreamQuality,
      setStreamSize,
      streamDesiredRef,
      streamStatus,
    ],
  );

  const handleStreamActionResult = useCallback(
    (result: {
      action: string;
      ok: boolean;
      message?: string;
      rotation?: number;
    }) => {
      if (result.action !== "rotate") return;
      if (result.ok) {
        message.success(
          t("remoteAndroid.rotateOk", "Screen rotated on device"),
        );
        setStreamSize((prev) =>
          prev.width > 0 ? { width: prev.height, height: prev.width } : prev,
        );
        if (device) {
          void loadDeviceInfo(device);
          window.setTimeout(() => handleConnect(), 350);
        }
      } else {
        message.warning(
          result.message === "emulator_rotation_unsupported"
            ? t(
                "remoteAndroid.rotateFailedEmulator",
                "This emulator does not apply remote rotation. Use a physical device, or rotate from the emulator toolbar.",
              )
            : t(
                "remoteAndroid.rotateFailed",
                "Could not rotate this device remotely. Try rotating manually on the device.",
              ),
        );
      }
    },
    [device, handleConnect, loadDeviceInfo, setStreamSize, t],
  );

  useEffect(() => {
    handleStreamActionResultRef.current = handleStreamActionResult;
  }, [handleStreamActionResult, handleStreamActionResultRef]);
  const handleDisconnect = useCallback(() => {
    streamDesiredRef.current = false;
    disconnect();
    clearCanvas(canvasRef.current);
    setFrameReady(false);
    setStreamSize({ width: 0, height: 0 });
  }, [canvasRef, disconnect, setFrameReady, setStreamSize, streamDesiredRef]);

  // Pause/resume when the hub tab is hidden so phone/desktop don't stream at once.
  const reconnectIfDesired = useEffectEvent(() => {
    if (streamDesiredRef.current && device) {
      handleConnect();
    }
  });
  const clearStreamCanvas = useEffectEvent(() => {
    clearCanvas(canvasRef.current);
    setFrameReady(false);
  });

  useEffect(() => {
    if (!isVisible) {
      disconnect();
      clearStreamCanvas();
      return;
    }
    reconnectIfDesired();
  }, [isVisible, device, disconnect]);

  const sendRailKey = useCallback(
    (key: RailKey) => {
      if (streamStatus !== "streaming") return;
      sendEvent({ type: "keyevent", key });
    },
    [sendEvent, streamStatus],
  );

  const handleRotate = useCallback(() => {
    if (streamStatus !== "streaming") return;
    sendEvent({ type: "rotate" });
  }, [sendEvent, streamStatus]);

  const handleScreenshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frameReady) {
      message.warning(
        t(
          "remoteAndroid.screenshotNeedStream",
          "Connect and wait for a frame first",
        ),
      );
      return;
    }
    try {
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `octop-phone-${device || "screen"}-${Date.now()}.png`;
      a.click();
    } catch {
      message.error(t("remoteAndroid.screenshotFailed", "Screenshot failed"));
    }
  }, [canvasRef, device, frameReady, t]);

  const phoneTabOptions = useMemo(
    () =>
      REMOTE_PHONE_VIEW_TABS.map((value) => {
        const Icon = PHONE_TAB_ICONS[value];
        return {
          value,
          label: t(`remoteAndroid.tabs.${value}`),
          icon: Icon,
        };
      }),
    [t],
  );

  const ready = statusData?.setup_state === "ready" && statusData.ok;
  const needsDevice = statusData?.setup_state === "needs_device";
  const needsInstall = statusData?.setup_state === "needs_install";
  const showStream =
    streamStatus === "streaming" || streamStatus === "connecting";
  const hasDevice = Boolean(device);
  const railEnabled = streamStatus === "streaming";
  const isLandscape =
    streamSize.width > 0 && streamSize.width > streamSize.height;
  const statusClass = cn(
    STATUS_PILL_BASE_CLASS,
    streamStatus === "streaming" &&
      "border-[rgba(82,196,26,0.35)] bg-[rgba(82,196,26,0.08)] text-[#389e0d]",
    streamStatus === "connecting" &&
      "border-[rgba(250,173,20,0.35)] bg-[#fff7e6] text-[#d46b08]",
    streamStatus !== "streaming" &&
      streamStatus !== "connecting" &&
      "border-border bg-card text-muted-foreground",
  );

  const statusLabel =
    streamStatus === "streaming"
      ? t("remoteAndroid.statusStreaming", "Streaming")
      : streamStatus === "connecting"
        ? t("remoteAndroid.statusConnecting", "Connecting")
        : t("remoteAndroid.statusIdle", "Idle");

  const none = t("remoteAndroid.infoNone", "—");
  const displayName = deviceInfo?.model || device || none;
  const hardwareLabel =
    deviceInfo?.cpu_cores != null && deviceInfo?.mem_total_mb != null
      ? t("remoteAndroid.infoHardwareValue", {
          cores: deviceInfo.cpu_cores,
          memGb: (deviceInfo.mem_total_mb / 1024).toFixed(1),
          defaultValue: "{{cores}} cores · {{memGb}} GB RAM",
        })
      : deviceInfo?.cpu_cores != null
        ? t("remoteAndroid.infoCoresValue", {
            cores: deviceInfo.cpu_cores,
            defaultValue: "{{cores}} cores",
          })
        : deviceInfo?.mem_total_mb != null
          ? t("remoteAndroid.infoMemValue", {
              memGb: (deviceInfo.mem_total_mb / 1024).toFixed(1),
              defaultValue: "{{memGb}} GB RAM",
            })
          : none;
  const storagePrimary =
    deviceInfo?.storage_total_gb != null
      ? t("remoteAndroid.infoStorageTotal", {
          total: deviceInfo.storage_total_gb.toFixed(1),
          defaultValue: "{{total}} GB",
        })
      : none;
  const storageSecondary =
    deviceInfo?.storage_used_gb != null &&
    deviceInfo?.storage_total_gb != null &&
    deviceInfo?.storage_avail_gb != null
      ? t("remoteAndroid.infoStorageDetail", {
          used: deviceInfo.storage_used_gb.toFixed(1),
          total: deviceInfo.storage_total_gb.toFixed(1),
          avail: deviceInfo.storage_avail_gb.toFixed(1),
          defaultValue: "{{used}} / {{total}} GB ({{avail}} GB free)",
        })
      : null;
  const screenPrimary =
    deviceInfo?.width && deviceInfo?.height
      ? `${deviceInfo.width} × ${deviceInfo.height}`
      : streamSize.width > 0
        ? `${streamSize.width} × ${streamSize.height}`
        : none;
  const screenSecondary = [
    deviceInfo?.density_dpi != null
      ? t("remoteAndroid.infoDpiValue", {
          dpi: deviceInfo.density_dpi,
          defaultValue: "{{dpi}} dpi",
        })
      : null,
    deviceInfo?.refresh_hz != null
      ? t("remoteAndroid.infoFpsValue", {
          fps: deviceInfo.refresh_hz,
          defaultValue: "{{fps}} fps",
        })
      : null,
    deviceInfo?.android_version
      ? t("remoteAndroid.infoAndroidValue", {
          version: deviceInfo.android_version,
          defaultValue: "Android {{version}}",
        })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const railItems: {
    key: string;
    label: string;
    icon: ReactNode;
    onClick: () => void;
    dividerAfter?: boolean;
  }[] = [
    {
      key: "power",
      label: t("remoteAndroid.railPower", "Power"),
      icon: <Power size={15} />,
      onClick: () => sendRailKey("power"),
      dividerAfter: true,
    },
    {
      key: "volume_up",
      label: t("remoteAndroid.railVolumeUp", "Volume up"),
      icon: <Volume2 size={15} />,
      onClick: () => sendRailKey("volume_up"),
    },
    {
      key: "volume_down",
      label: t("remoteAndroid.railVolumeDown", "Volume down"),
      icon: <Volume1 size={15} />,
      onClick: () => sendRailKey("volume_down"),
      dividerAfter: true,
    },
    {
      key: "screenshot",
      label: t("remoteAndroid.railScreenshot", "Screenshot"),
      icon: <Camera size={15} />,
      onClick: handleScreenshot,
      dividerAfter: true,
    },
    {
      key: "rotate",
      label: t("remoteAndroid.railRotate", "Rotate screen"),
      icon: <RotateCw size={15} />,
      onClick: handleRotate,
      dividerAfter: true,
    },
    {
      key: "back",
      label: t("remoteAndroid.navBack", "Back"),
      icon: <Triangle size={13} style={{ transform: "rotate(-90deg)" }} />,
      onClick: () => sendRailKey("back"),
    },
    {
      key: "home",
      label: t("remoteAndroid.navHome", "Home"),
      icon: <Circle size={13} />,
      onClick: () => sendRailKey("home"),
    },
    {
      key: "recents",
      label: t("remoteAndroid.navRecents", "Recents"),
      icon: <Square size={12} />,
      onClick: () => sendRailKey("recents"),
    },
  ];

  const remotePhoneIdleGuide = (
    <>
      {loading && !statusData ? (
        <Spin size="large" />
      ) : (
        <RemotePhoneIdleGuide
          variant="screen"
          loading={loading}
          statusData={statusData}
          installPhase={installPhase}
          installLogs={installLogs}
          installLogRef={installLogRef}
          ready={ready}
          needsInstall={needsInstall}
          needsDevice={needsDevice}
          device={device}
          onConnect={handleConnect}
          onInstall={handleInstall}
          onRefresh={() => void refreshStatus()}
          onCancelInstall={cancelInstall}
        />
      )}
    </>
  );

  const remotePhoneShellIdleGuide = (
    <>
      {loading && !statusData ? (
        <Spin size="large" />
      ) : (
        <RemotePhoneIdleGuide
          variant="shell"
          loading={loading}
          statusData={statusData}
          installPhase={installPhase}
          installLogs={installLogs}
          installLogRef={installLogRef}
          ready={ready}
          needsInstall={needsInstall}
          needsDevice={needsDevice}
          device={device}
          onConnect={handleConnect}
          onInstall={handleInstall}
          onRefresh={() => void refreshStatus()}
          onCancelInstall={cancelInstall}
        />
      )}
    </>
  );

  const showTopBar = Boolean(ready || hasDevice || statusData);

  const aiToggleButton = (
    <Tooltip title={t("remoteAndroid.ai.title", "AI 助手")}>
      <Button
        size="small"
        type={isAiPanelOpen ? "primary" : "default"}
        icon={<Bot size={14} />}
        onClick={handleAiPanelToggle}
        aria-label={t("remoteAndroid.ai.title", "AI 助手")}
        className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] p-0"
      />
    </Tooltip>
  );

  const shellToggleButton = (
    <Button
      type={isShellPanelOpen ? "primary" : "default"}
      icon={<TerminalSquare size={14} />}
      onClick={handleShellPanelToggle}
      aria-pressed={isShellPanelOpen}
    >
      {t("remoteAndroid.toggleShell", "打开 ADB 调试")}
    </Button>
  );

  const viewSwitcher = (
    <nav
      className="inline-flex shrink-0 items-stretch gap-0.5"
      aria-label={t("remoteAndroid.tabsLabel", "Phone view")}
    >
      {phoneTabOptions.map((tab) => {
        const Icon = tab.icon;
        const active = activePhoneTab === tab.value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={cn(
              VIEW_SWITCHER_TAB_CLASS,
              active && VIEW_SWITCHER_TAB_ACTIVE_CLASS,
            )}
            onClick={() => handlePhoneTabChange(tab.value)}
          >
            <Icon size={14} strokeWidth={2} aria-hidden />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );

  const qualityControl = (
    <div className="inline-flex shrink-0 items-center gap-2">
      <Select
        size="small"
        style={{ minWidth: 88 }}
        value={streamQuality}
        onChange={(value) =>
          handleStreamQualityChange(value as StreamQualityPreset)
        }
        options={[
          {
            value: "low",
            label: t("remoteAndroid.streamQualityLow", "流畅"),
          },
          {
            value: "balanced",
            label: t("remoteAndroid.streamQualityBalanced", "均衡"),
          },
          {
            value: "high",
            label: t("remoteAndroid.streamQualityHigh", "高清"),
          },
          {
            value: "max",
            label: t("remoteAndroid.streamQualityMax", "原画"),
          },
        ]}
        popupMatchSelectWidth={false}
        aria-label={t("remoteAndroid.streamQuality", "画质")}
      />
    </div>
  );

  const actions = (
    <Space size={8} wrap>
      {!showTopBar && isMobile ? (
        <>
          {viewSwitcher}
          {aiToggleButton}
        </>
      ) : !showTopBar ? (
        aiToggleButton
      ) : null}
      {needsInstall ? (
        <Button
          type="primary"
          icon={<Download size={14} />}
          loading={installPhase === "installing"}
          onClick={handleInstall}
        >
          {t("remoteAndroid.install", "安装容器")}
        </Button>
      ) : null}
      {!isMobile ? shellToggleButton : null}
      <Button
        icon={<RefreshCw size={14} />}
        onClick={() => void refreshStatus()}
        loading={loading}
      >
        {t("remoteAndroid.refresh", "Refresh")}
      </Button>
      {showStream ? (
        <Button icon={<Unplug size={14} />} onClick={handleDisconnect} danger>
          {t("remoteAndroid.disconnect", "Disconnect")}
        </Button>
      ) : (
        <Button
          type={needsInstall ? "default" : "primary"}
          icon={<PlugZap size={14} />}
          disabled={!ready || !device}
          onClick={handleConnect}
        >
          {t("remoteAndroid.connect", "Connect")}
        </Button>
      )}
    </Space>
  );

  const useDesktopSplit = !isMobile;
  const desktopShellOpen = useDesktopSplit && isShellPanelOpen;
  const mountScreenPanel = useDesktopSplit || isPhoneTabMounted("screen");
  const mountShellPanel =
    desktopShellOpen || (!useDesktopSplit && isPhoneTabMounted("shell"));
  const showScreenPanel = useDesktopSplit || activePhoneTab === "screen";
  const showShellPanel =
    desktopShellOpen || (!useDesktopSplit && activePhoneTab === "shell");
  const shellPanelVisible = desktopShellOpen
    ? isVisible
    : !useDesktopSplit && activePhoneTab === "shell" && isVisible;
  const showSidePanel = !desktopShellOpen;

  return {
    ...base,
    handleConnect,
    handleStreamQualityChange,
    handleStreamActionResult,
    handleDisconnect,
    sendRailKey,
    handleRotate,
    handleScreenshot,
    phoneTabOptions,
    ready,
    needsDevice,
    needsInstall,
    showStream,
    hasDevice,
    railEnabled,
    isLandscape,
    statusClass,
    statusLabel,
    none,
    displayName,
    hardwareLabel,
    storagePrimary,
    storageSecondary,
    screenPrimary,
    screenSecondary,
    railItems,
    remotePhoneIdleGuide,
    remotePhoneShellIdleGuide,
    showTopBar,
    aiToggleButton,
    shellToggleButton,
    viewSwitcher,
    qualityControl,
    actions,
    useDesktopSplit,
    desktopShellOpen,
    mountScreenPanel,
    mountShellPanel,
    showScreenPanel,
    showShellPanel,
    shellPanelVisible,
    showSidePanel,
  };
}

export type RemoteAndroidState = ReturnType<typeof useRemoteAndroidSession>;
