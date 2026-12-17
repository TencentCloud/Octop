import { useCallback, useMemo } from "react";
import {
  Alert,
  Button,
  Modal,
  Result,
  Select,
  Space,
  Spin,
  Tooltip,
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
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, cn } from "@octop/ui";

import StreamEdgeControls from "../../../components/StreamEdgeControls/StreamEdgeControls";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import PageShell from "../../../layouts/PageShell";
import PeerOnlyRemoteAlert from "../../../components/PeerOnlyRemoteAlert";
import BrowserAiPanel from "../../../components/BrowserAiPanel";
import SkillRecordGuideModal from "../../../components/SkillRecordGuideModal";
import { normalizeUrl } from "../../../utils/normalizeUrl";
import { useLandscapeFullscreen } from "../../../hooks/useLandscapeFullscreen";
import { useRemoteBrowserContext } from "./remoteBrowserContext";
import BrowserViewer from "../../../components/BrowserViewer";
import {
  CONTROLS_LABEL_CLASS,
  CONTROLS_SECTION_CLASS,
  INSTALL_LOG_CLASS,
  INSTALL_PROGRESS_CLASS,
  INSTALL_PROGRESS_TITLE_CLASS,
  Text,
} from "./remoteBrowserShared";
import { BookmarkBar } from "./BookmarkBar";

export function RemoteBrowserView() {
  const {
    installLogRef,
    installLogs,
    t,
    logEndRef,
    uninstallLogs,
    cancelInstall,
    envLoading,
    installPhase,
    handleCopyInstallLog,
    envReady,
    envStatus,
    embedded,
    isVisible,
    antMessage,
    isMobile,
    uninstalling,
    envModalOpen,
    controlsOpen,
    setControlsOpen,
    bookmarks,
    isBookmarked,
    toggle,
    remove,
    session,
    creating,
    navUrl,
    setNavUrl,
    isAiPanelOpen,
    setAiPlacement,
    assistantPlacement,
    viewportMode,
    viewportSelectOptions,
    refreshSelectOptions,
    refreshInterval,
    containerRef,
    profileIdRef,
    viewerRef,
    status,
    streamTabs,
    sendEvent,
    streamNavigate,
    switchTab,
    closeTab,
    newTab,
    isStreaming,
    handleFrameReadyChange,
    startInstall,
    handleUninstall,
    openEnvModal,
    closeEnvModal,
    handleViewportChange,
    handleRefreshIntervalChange,
    createSession,
    shutdownBrowser,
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
    needsEnable,
    showEdgeControls,
  } = useRemoteBrowserContext();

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

  const renderViewportInstallProgress = () => (
    <div className={INSTALL_PROGRESS_CLASS}>
      <RefreshCw size={32} className="animate-spin text-muted-foreground" />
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
        <CheckCircle2 size={14} style={{ color: "var(--success)" }} />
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
              <div className="flex min-h-60 flex-1 items-stretch justify-center overflow-auto rounded-lg border-none bg-background">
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
