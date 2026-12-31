import { useCallback, useMemo } from "react";
import { Button, Tooltip, cn, message } from "@octop/ui";

import {
  Bot,
  CheckCircle2,
  Globe,
  Play,
  Square,
  Sparkles,
  Trash2,
} from "lucide-react";

import StreamEdgeControls from "@/components/StreamEdgeControls/StreamEdgeControls";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { OctopEmptyMascot } from "@/components/EmptyState";
import PageShell from "@/layouts/PageShell";
import PeerOnlyRemoteAlert from "@/components/PeerOnlyRemoteAlert";
import BrowserAiPanel from "@/components/BrowserAiPanel";
import SkillRecordGuideModal from "@/components/SkillRecordGuideModal";
import { normalizeUrl } from "@/utils/normalizeUrl";
import { useLandscapeFullscreen } from "@/hooks/useLandscapeFullscreen";
import { useRemoteBrowserContext } from "./remoteBrowserContext";
import BrowserViewer from "@/components/BrowserViewer";
import { BookmarkBar } from "./BookmarkBar";
import {
  RemoteBrowserControlsSheet,
  RemoteBrowserEnvModal,
  RemoteBrowserInstallProgress,
  RemoteBrowserUninstallProgress,
} from "./RemoteBrowserEnvModal";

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

  const tabs = useMemo(() => session?.tabs ?? [], [session?.tabs]);

  const currentBookmarked = isBookmarked(navUrl);

  const openBookmark = useCallback(
    (url: string) => {
      const target = normalizeUrl(url);
      if (!target) return;
      setNavUrl(target);
      streamNavigate(target);
    },
    [streamNavigate, setNavUrl],
  );

  const handleFullscreen = useLandscapeFullscreen(containerRef, {
    isMobile,
    onError: () =>
      message.error(t("remoteBrowser.fullscreenFailed", "无法进入全屏")),
  });

  const openControlsDrawer = useCallback(
    () => setControlsOpen(true),
    [setControlsOpen],
  );
  const closeControlsDrawer = useCallback(
    () => setControlsOpen(false),
    [setControlsOpen],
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
      <RemoteBrowserEnvModal
        open={envModalOpen}
        isMobile={isMobile}
        envLoading={envLoading}
        installPhase={installPhase}
        envReady={envReady}
        envStatus={envStatus}
        needsEnable={needsEnable}
        installLogRef={installLogRef}
        logEndRef={logEndRef}
        installLogs={installLogs}
        onClose={closeEnvModal}
        onStartInstall={startInstall}
        onCopyInstallLog={() => void handleCopyInstallLog()}
      />

      <SkillRecordGuideModal
        open={skillGuideOpen}
        onCancel={() => setSkillGuideOpen(false)}
        onStartRecording={handleStartRecording}
        envReady={envReady}
      />

      <RemoteBrowserControlsSheet
        open={controlsOpen}
        isMobile={isMobile}
        refreshInterval={refreshInterval}
        refreshSelectOptions={refreshSelectOptions}
        viewportMode={viewportMode}
        viewportSelectOptions={viewportSelectOptions}
        hasSession={Boolean(session)}
        onClose={closeControlsDrawer}
        onRefreshIntervalChange={handleRefreshIntervalChange}
        onViewportChange={handleViewportChange}
        onFullscreen={() => void handleFullscreen()}
        onShutdown={shutdownBrowser}
      />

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
                  <RemoteBrowserInstallProgress
                    installLogRef={installLogRef}
                    logEndRef={logEndRef}
                    installLogs={installLogs}
                    cancelInstall={cancelInstall}
                  />
                ) : uninstalling ? (
                  <RemoteBrowserUninstallProgress
                    uninstallLogs={uninstallLogs}
                  />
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
