import { Alert, Button, Modal, Spin } from "@/ui";

import { Sheet, SheetContent, SheetHeader, SheetTitle, cn } from "@octop/ui";

import ForbiddenPage from "../../../components/ForbiddenPage";
import StreamConnectingIndicator from "../../../components/StreamConnectingIndicator";
import StreamEdgeControls from "../../../components/StreamEdgeControls/StreamEdgeControls";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import PageShell from "../../../layouts/PageShell";
import { useDesktopPanelContext } from "./desktopPanelContext";
import { useDesktopPanelChrome } from "./useDesktopPanelChrome";
import { EMBEDDED_ROOT_CLASS } from "./useDesktopPanelState";

export function DesktopPanelBody() {
  const {
    t,
    envModalOpen,
    closeEnvModal,
    isMobile,
    installPhase,
    embedded,
    needsMacPermissions,
    showStream,
    permissionLabels,
    envLoading,
    refreshEnv,
    envReady,
    envStatus,
    viewportRef,
    uninstalling,
    desktopBundled,
    isStreaming,
    frameReady,
    status,
    showEdgeControls,
    handleFullscreen,
    openControlsDrawer,
    canvasRef,
    interaction,
    controlsOpen,
    closeControlsDrawer,
    user,
    canDesktop,
  } = useDesktopPanelContext();

  const {
    envModalFooter,
    renderEnvModalContent,
    headerActions,
    renderViewportInstallProgress,
    renderViewportUninstallProgress,
    setupMascot,
    connectGuideAction,
    checkGuideAction,
    uninstallGuideAction,
    renderControlsContent,
    pageTitle,
    pageSubtitle,
  } = useDesktopPanelChrome();

  if (user === null) {
    const loading = (
      <div className="flex min-h-60 flex-1 items-center justify-center">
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
            "relative flex min-h-60 flex-1 items-stretch justify-center overflow-auto rounded-lg border-none bg-background",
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
                      : t(
                          "remoteDesktop.subtitle",
                          "控制 Octop 主机操作系统桌面",
                        )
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
                              label: t(
                                "remoteDesktop.setupStep2",
                                "按引导安装",
                              ),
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
                <div className="absolute inset-0 z-2 flex flex-col items-center justify-center gap-3">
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
