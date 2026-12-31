import {
  Alert,
  Button,
  Modal,
  Result,
  Select,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Space,
  Spin,
  cn,
} from "@octop/ui";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Maximize2,
  RefreshCw,
  Square,
  Terminal,
} from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import {
  CONTROLS_LABEL_CLASS,
  CONTROLS_SECTION_CLASS,
  INSTALL_LOG_CLASS,
  INSTALL_PROGRESS_CLASS,
  INSTALL_PROGRESS_TITLE_CLASS,
  Text,
} from "./remoteBrowserShared";

export function RemoteBrowserInstallLog({
  installLogRef,
  logEndRef,
  installLogs,
  maxHeight,
  extraClass,
  emptyLabel,
}: {
  installLogRef: RefObject<HTMLDivElement | null>;
  logEndRef: RefObject<HTMLDivElement | null>;
  installLogs: string[];
  maxHeight?: number;
  extraClass?: string;
  emptyLabel?: string;
}) {
  const { t } = useTranslation();

  return (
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
}

export function RemoteBrowserUninstallProgress({
  uninstallLogs,
}: {
  uninstallLogs: string[];
}) {
  const { t } = useTranslation();
  return (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw size={32} className="animate-spin text-muted-foreground" />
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
}

export function RemoteBrowserInstallProgress({
  installLogRef,
  logEndRef,
  installLogs,
  cancelInstall,
}: {
  installLogRef: RefObject<HTMLDivElement | null>;
  logEndRef: RefObject<HTMLDivElement | null>;
  installLogs: string[];
  cancelInstall: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw size={32} className="animate-spin text-muted-foreground" />
      <div className={INSTALL_PROGRESS_TITLE_CLASS}>
        {t("remoteBrowser.installProgress", "正在安装中…")}
      </div>
      <RemoteBrowserInstallLog
        installLogRef={installLogRef}
        logEndRef={logEndRef}
        installLogs={installLogs}
      />
      <div className="flex justify-center">
        <Button onClick={cancelInstall}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

export function RemoteBrowserEnvModal({
  open,
  isMobile,
  envLoading,
  installPhase,
  envReady,
  envStatus,
  needsEnable,
  installLogRef,
  logEndRef,
  installLogs,
  onClose,
  onStartInstall,
  onCopyInstallLog,
}: {
  open: boolean;
  isMobile: boolean;
  envLoading: boolean;
  installPhase: string;
  envReady: boolean;
  envStatus: {
    playwright?: boolean;
    harness_browser?: boolean;
    error?: string | null;
  } | null;
  needsEnable: boolean;
  installLogRef: RefObject<HTMLDivElement | null>;
  logEndRef: RefObject<HTMLDivElement | null>;
  installLogs: string[];
  onClose: () => void;
  onStartInstall: () => void;
  onCopyInstallLog: () => void;
}) {
  const { t } = useTranslation();

  const renderContent = () => {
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
          <RemoteBrowserInstallLog
            installLogRef={installLogRef}
            logEndRef={logEndRef}
            installLogs={installLogs}
          />
        </div>
      );
    }

    if (installPhase === "install_success") {
      return (
        <Result
          icon={<CheckCircle2 size={40} color="var(--success)" />}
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
                onClick={onCopyInstallLog}
              >
                {t("common.copyErrorForOctop", "复制错误信息")}
              </Button>
            </div>
            <RemoteBrowserInstallLog
              installLogRef={installLogRef}
              logEndRef={logEndRef}
              installLogs={installLogs}
              maxHeight={180}
              emptyLabel={t("common.installLogEmpty")}
            />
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
          icon={<CheckCircle2 size={40} color="var(--success)" />}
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

  const footer = (() => {
    if (installPhase === "installing") {
      return <Button onClick={onClose}>{t("common.cancel")}</Button>;
    }
    if (installPhase === "install_failed") {
      return (
        <Space>
          <Button onClick={onClose}>{t("common.close")}</Button>
          <Button type="primary" onClick={onStartInstall}>
            {t("remoteBrowser.installRetry", "重新安装")}
          </Button>
        </Space>
      );
    }
    if (installPhase === "install_success") {
      return (
        <Button type="primary" onClick={onClose}>
          {t("common.close")}
        </Button>
      );
    }
    if (!envReady) {
      return (
        <Space>
          <Button onClick={onClose}>{t("common.close")}</Button>
          <Button type="primary" onClick={onStartInstall}>
            {needsEnable
              ? t("remoteBrowser.enable", "启用浏览器")
              : t("remoteBrowser.install", "安装浏览器")}
          </Button>
        </Space>
      );
    }
    return (
      <Button type="primary" onClick={onClose}>
        {t("common.close")}
      </Button>
    );
  })();

  return (
    <Modal
      title={t("remoteBrowser.checkInstall", "检查浏览器")}
      open={open}
      onCancel={onClose}
      footer={footer}
      width={isMobile ? "100%" : 520}
      style={isMobile ? { top: 20, maxWidth: "100vw" } : undefined}
      destroyOnHidden
      maskClosable={installPhase !== "installing"}
    >
      {renderContent()}
    </Modal>
  );
}

export function RemoteBrowserControlsSheet<TViewport extends string>({
  open,
  isMobile,
  refreshInterval,
  refreshSelectOptions,
  viewportMode,
  viewportSelectOptions,
  hasSession,
  onClose,
  onRefreshIntervalChange,
  onViewportChange,
  onFullscreen,
  onShutdown,
}: {
  open: boolean;
  isMobile: boolean;
  refreshInterval: number;
  refreshSelectOptions: { label: string; value: number }[];
  viewportMode: TViewport;
  viewportSelectOptions: { label: string; value: TViewport }[];
  hasSession: boolean;
  onClose: () => void;
  onRefreshIntervalChange: (value: number) => void;
  onViewportChange: (value: TViewport) => void;
  onFullscreen: () => void;
  onShutdown: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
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
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {t("remoteBrowser.controlsTitle", "控制面板")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <div className="flex flex-col gap-4">
            <div className={CONTROLS_SECTION_CLASS}>
              <span className={CONTROLS_LABEL_CLASS}>
                {t("remoteBrowser.autoRefresh", "自动刷新")}
              </span>
              <Select
                size="middle"
                className="w-full"
                value={refreshInterval}
                onChange={onRefreshIntervalChange}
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
                onChange={onViewportChange}
                options={viewportSelectOptions}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Button
                block
                icon={<Maximize2 size={14} />}
                onClick={() => {
                  onClose();
                  onFullscreen();
                }}
              >
                {t("remoteBrowser.fullscreen", "全屏")}
              </Button>
              {hasSession ? (
                <Button
                  block
                  danger
                  icon={<Square size={14} />}
                  onClick={() => {
                    onClose();
                    onShutdown();
                  }}
                >
                  {t("remoteBrowser.stop", "关闭浏览器")}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
