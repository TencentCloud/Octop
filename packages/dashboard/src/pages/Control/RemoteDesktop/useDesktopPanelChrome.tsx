import { useCallback } from "react";
import { Alert, Button, Result, Select, Space, Tag, Tooltip } from "@/ui";

import {
  CheckCircle2,
  Copy,
  Maximize2,
  Monitor,
  PlugZap,
  RefreshCw,
  Terminal,
  Trash2,
  Unplug,
} from "lucide-react";
import { cn } from "@octop/ui";

import { cancelDesktopInstall } from "../../../hooks/useDesktopInstall";
import { copyText } from "../../../utils/copyText";
import {
  DESKTOP_FPS_PRESETS,
  DESKTOP_RESOLUTION_OPTIONS,
  desktopFpsLabel,
  desktopResolutionLabel,
} from "../../../utils/desktopViewport";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import { useDesktopPanelContext } from "./desktopPanelContext";
import {
  INSTALL_LOG_CLASS,
  INSTALL_PROGRESS_CLASS,
  INSTALL_PROGRESS_TITLE_CLASS,
  SETTING_ITEM_CLASS,
  SETTING_LABEL_CLASS,
} from "./useDesktopPanelState";

export function useDesktopPanelChrome() {
  const {
    t,
    isStreaming,
    status,
    envStatus,
    resolution,
    geometryBusy,
    handleResolutionChange,
    maxFps,
    handleFpsChange,
    isMobile,
    closeControlsDrawer,
    handleFullscreen,
    shortcutItems,
    shortcutIconToneClass,
    message,
    installLogs,
    installLogRef,
    uninstallLogs,
    desktopBundled,
    envLoading,
    installPhase,
    needsMacPermissions,
    permissionLabels,
    envReady,
    closeEnvModal,
    startInstall,
    refreshEnv,
    handleDisconnect,
    openEnvModal,
    handleConnect,
    canUninstall,
    handleUninstall,
    uninstalling,
  } = useDesktopPanelContext();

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
                className="flex min-h-11 w-full cursor-pointer items-center gap-3 border-0 border-b border-border bg-transparent px-3 py-2.5 text-left transition-[background] duration-150 last:border-b-0 hover:enabled:bg-accent active:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-[0.42]"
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
          icon={<CheckCircle2 size={40} color="var(--success)" />}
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
            icon={<CheckCircle2 size={40} color="var(--success)" />}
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
            <CheckCircle2 size={14} style={{ color: "var(--success)" }} />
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

  return {
    renderControlsContent,
    cancelInstall,
    handleCopyInstallLog,
    renderInstallLog,
    renderViewportUninstallProgress,
    renderViewportInstallProgress,
    renderEnvModalContent,
    envModalFooter,
    pageTitle,
    pageSubtitle,
    setupMascot,
    headerActions,
    checkGuideAction,
    connectGuideAction,
    uninstallGuideAction,
  };
}

export type DesktopPanelChrome = ReturnType<typeof useDesktopPanelChrome>;
