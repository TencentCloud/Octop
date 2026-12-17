import { Fragment } from "react";
import { Alert, Button, Select, Spin, Tooltip } from "@/ui";
import {
  Cpu,
  Download,
  HardDrive,
  MonitorSmartphone,
  Smartphone,
} from "lucide-react";
import { cn } from "@octop/ui";

import ForbiddenPage from "../../../components/ForbiddenPage";
import MobileAiPanel from "../../../components/MobileAiPanel";
import StreamConnectingIndicator from "../../../components/StreamConnectingIndicator";
import PageShell from "../../../layouts/PageShell";
import AdbShellPanel from "./AdbShellPanel";
import { useRemoteAndroidContext } from "./remoteAndroidContext";
import {
  IDLE_FILL_CLASS,
  INFO_LABEL_CLASS,
  INFO_LABEL_WITH_ICON_CLASS,
  INFO_LIST_CLASS,
  INFO_ROW_CLASS,
  INFO_SECTION_CLASS,
  INFO_SECTION_HEAD_CLASS,
  INFO_SUB_CLASS,
  INFO_VALUE_CLASS,
  PHONE_TAB_PANEL_CLASS,
  SIDE_PANEL_TITLE_CLASS,
} from "./remoteAndroidShared";

export function RemoteAndroidBody() {
  const {
    embedded,
    actions,
    needsInstall,
    installPhase,
    t,
    handleInstall,
    needsDevice,
    statusData,
    ready,
    showStream,
    isMobile,
    isAiPanelOpen,
    viewSwitcher,
    showTopBar,
    device,
    setDevice,
    streamSize,
    statusClass,
    statusLabel,
    qualityControl,
    aiToggleButton,
    desktopShellOpen,
    mountScreenPanel,
    showScreenPanel,
    loading,
    remotePhoneIdleGuide,
    frameReady,
    isLandscape,
    canvasRef,
    interaction,
    onKeyDown,
    streamStatus,
    railItems,
    railEnabled,
    showSidePanel,
    deviceInfoLoading,
    displayName,
    none,
    hardwareLabel,
    storagePrimary,
    storageSecondary,
    screenPrimary,
    screenSecondary,
    handleShellSplitResizeMouseDown,
    mountShellPanel,
    showShellPanel,
    shellSplitWidth,
    shellPanelVisible,
    remotePhoneShellIdleGuide,
    aiPanelHeight,
    aiPanelWidth,
    handleAiResizeMouseDown,
    effectiveActiveAgent,
    deviceInfo,
    handleAiPanelClose,
    canMobile,
  } = useRemoteAndroidContext();

  if (!canMobile) {
    return <ForbiddenPage />;
  }

  const pageBody = (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {embedded && <div className="flex shrink-0 justify-end">{actions}</div>}
      {needsInstall && installPhase !== "installing" && (
        <Alert
          type="info"
          showIcon
          message={t(
            "remoteAndroid.needsInstall",
            "Container install required",
          )}
          description={t(
            "remoteAndroid.needsInstallDesc",
            "此主机使用容器 Android 后端。可一键拉取并启动容器；若未安装 Docker 将自动尝试安装（失败时需手动安装）。",
          )}
          action={
            <Button
              size="small"
              type="primary"
              icon={<Download size={14} />}
              onClick={handleInstall}
            >
              {t("remoteAndroid.install", "安装容器")}
            </Button>
          }
        />
      )}
      {needsDevice && (
        <Alert
          type="warning"
          showIcon
          message={t("remoteAndroid.needsDevice", "No device connected")}
          description={
            statusData?.reason ||
            t(
              "remoteAndroid.needsDeviceDesc",
              "Start an Android emulator or connect a phone via USB, then refresh.",
            )
          }
        />
      )}
      {ready && !showStream && (
        <Alert
          type="success"
          showIcon
          message={t("remoteAndroid.readyTitle", "Phone ready")}
          description={t(
            "remoteAndroid.readyDesc",
            "A connected device was found. Click Connect to stream and control it.",
          )}
        />
      )}

      <div
        className={cn(
          "flex min-h-0 flex-1 items-stretch gap-0",
          isMobile && isAiPanelOpen && "flex-col",
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-border bg-card shadow-[0_1px_2px_rgba(26,28,40,0.04)]">
            <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-card px-3.5 py-2.5 max-sm:items-start">
              <div className="inline-flex min-w-0 flex-wrap items-center gap-2.5">
                {isMobile ? viewSwitcher : null}
                {showTopBar ? (
                  <>
                    <Select
                      style={{ minWidth: 200 }}
                      placeholder={t(
                        "remoteAndroid.devicePlaceholder",
                        "Select device",
                      )}
                      value={device || undefined}
                      onChange={(value) => setDevice(value)}
                      options={(statusData?.devices ?? []).map((d) => ({
                        value: d,
                        label: d,
                      }))}
                      disabled={showStream}
                    />
                    {streamSize.width > 0 ? (
                      <span className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 text-xs leading-5 text-muted-foreground tabular-nums">
                        {streamSize.width}×{streamSize.height}
                      </span>
                    ) : null}
                    <span className={statusClass}>{statusLabel}</span>
                  </>
                ) : null}
              </div>
              <div className="min-w-2 flex-1 max-sm:hidden" />
              <div className="inline-flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-between">
                {qualityControl}
                {aiToggleButton}
              </div>
            </div>
            <div
              className={
                desktopShellOpen
                  ? "flex min-h-0 flex-1 flex-row items-stretch [&>.phone-tab-panel:first-child]:min-w-0 [&>.phone-tab-panel:first-child]:flex-auto"
                  : "flex min-h-0 flex-1 flex-col"
              }
            >
              {mountScreenPanel ? (
                <div
                  className={PHONE_TAB_PANEL_CLASS}
                  style={{
                    display: showScreenPanel ? "flex" : "none",
                  }}
                  aria-hidden={!showScreenPanel}
                >
                  <div className="relative flex min-h-0 w-full flex-auto items-stretch justify-stretch overflow-hidden bg-background">
                    {loading && !statusData ? (
                      <div className={IDLE_FILL_CLASS}>
                        <Spin size="large" />
                      </div>
                    ) : (
                      <>
                        {!showStream ? (
                          <div className={IDLE_FILL_CLASS}>
                            {remotePhoneIdleGuide}
                          </div>
                        ) : null}

                        <div
                          className="flex h-full min-h-0 w-full min-w-0 flex-1 [[hidden]]:hidden!"
                          hidden={!showStream}
                          aria-hidden={!showStream}
                        >
                          <div className="relative box-border flex min-h-0 min-w-0 flex-1 items-center justify-center bg-[#111318] p-5 max-sm:p-3">
                            {showStream && !frameReady ? (
                              <div className="flex h-full min-h-70 w-full flex-1 items-center justify-center bg-[#111318]">
                                <StreamConnectingIndicator
                                  label={t(
                                    "remoteAndroid.connecting",
                                    "Connecting…",
                                  )}
                                  hint={t(
                                    "remoteAndroid.connectingHint",
                                    "Waiting for the first frame",
                                  )}
                                />
                              </div>
                            ) : null}
                            <div
                              className={cn(
                                "flex max-h-full max-w-full items-center gap-0",
                                !frameReady &&
                                  "pointer-events-none absolute m-0 h-px w-px overflow-hidden p-0 opacity-0",
                              )}
                              aria-hidden={!frameReady}
                            >
                              <div
                                className={cn(
                                  "relative flex items-center justify-center overflow-hidden rounded-[28px] border-[3px] border-[#2a2d3d] bg-[#0d0f14] p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.35)]",
                                  isLandscape && "rounded-[22px]",
                                )}
                              >
                                <canvas
                                  ref={canvasRef}
                                  className={cn(
                                    "block h-auto max-h-[calc(100%-8px)] w-auto max-w-[min(36vw,420px)] touch-none rounded-[22px] outline-none max-[960px]:max-w-[min(70vw,360px)] max-sm:max-h-[min(62vh,620px)] max-sm:max-w-[min(100vw-88px,300px)]",
                                    isLandscape &&
                                      "max-h-[min(52vh,420px)] max-w-[min(72vw,780px)] max-[960px]:max-h-[min(40vh,320px)] max-[960px]:max-w-[min(88vw,640px)] max-sm:max-h-[min(42vh,280px)] max-sm:max-w-[min(100vw-88px,520px)]",
                                  )}
                                  tabIndex={0}
                                  onPointerDown={(e) => {
                                    canvasRef.current?.focus();
                                    interaction.onPointerDown(e);
                                  }}
                                  onPointerMove={interaction.onPointerMove}
                                  onPointerLeave={interaction.onPointerLeave}
                                  onContextMenu={interaction.onContextMenu}
                                  onDoubleClick={interaction.onDoubleClick}
                                  onWheel={interaction.onWheel}
                                  onKeyDown={onKeyDown}
                                  style={{
                                    ...interaction.pointerStyle,
                                    cursor:
                                      streamStatus === "streaming"
                                        ? "crosshair"
                                        : undefined,
                                  }}
                                />
                              </div>
                              <aside
                                className="flex w-13 flex-col items-center justify-start gap-2 self-stretch border-l border-border bg-muted px-2 py-2.5"
                                aria-label={t(
                                  "remoteAndroid.railLabel",
                                  "Device controls",
                                )}
                              >
                                {railItems.map((item) => (
                                  <Fragment key={item.key}>
                                    <Tooltip
                                      title={item.label}
                                      placement="right"
                                    >
                                      <button
                                        type="button"
                                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border border-border bg-card p-0 text-muted-foreground transition-[background-color,color,border-color,transform] duration-120 ease-out hover:not-disabled:border-[color-mix(in_srgb,var(--primary)_35%,var(--border))] hover:not-disabled:bg-muted hover:not-disabled:text-foreground active:not-disabled:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35"
                                        aria-label={item.label}
                                        disabled={
                                          item.key === "screenshot"
                                            ? !frameReady
                                            : !railEnabled
                                        }
                                        onClick={item.onClick}
                                      >
                                        {item.icon}
                                      </button>
                                    </Tooltip>
                                    {item.dividerAfter ? (
                                      <div
                                        className="mx-0 my-0.5 h-px w-5.5 bg-(--border)"
                                        aria-hidden
                                      />
                                    ) : null}
                                  </Fragment>
                                ))}
                              </aside>
                            </div>
                          </div>

                          {showSidePanel ? (
                            <aside className="box-border flex h-full w-70 shrink-0 flex-col gap-0 overflow-auto border-l border-border bg-card px-4.5 py-4 max-[960px]:hidden">
                              <section className={INFO_SECTION_CLASS}>
                                <header className={INFO_SECTION_HEAD_CLASS}>
                                  <Smartphone
                                    size={15}
                                    strokeWidth={2}
                                    aria-hidden
                                  />
                                  <h3 className={SIDE_PANEL_TITLE_CLASS}>
                                    {t(
                                      "remoteAndroid.infoTitle",
                                      "Device info",
                                    )}
                                  </h3>
                                  {deviceInfoLoading ? (
                                    <Spin size="small" />
                                  ) : null}
                                </header>
                                <dl className={INFO_LIST_CLASS}>
                                  <div className={INFO_ROW_CLASS}>
                                    <dt className={INFO_LABEL_CLASS}>
                                      {t(
                                        "remoteAndroid.infoName",
                                        "Device name",
                                      )}
                                    </dt>
                                    <dd className={INFO_VALUE_CLASS}>
                                      {displayName}
                                    </dd>
                                  </div>
                                  <div className={INFO_ROW_CLASS}>
                                    <dt className={INFO_LABEL_CLASS}>
                                      {t(
                                        "remoteAndroid.infoSerial",
                                        "Device ID",
                                      )}
                                    </dt>
                                    <dd className={INFO_VALUE_CLASS}>
                                      {device || none}
                                    </dd>
                                  </div>
                                </dl>
                              </section>

                              <section className={INFO_SECTION_CLASS}>
                                <header className={INFO_SECTION_HEAD_CLASS}>
                                  <Cpu size={15} strokeWidth={2} aria-hidden />
                                  <h3 className={SIDE_PANEL_TITLE_CLASS}>
                                    {t(
                                      "remoteAndroid.infoSpecsTitle",
                                      "Specifications",
                                    )}
                                  </h3>
                                </header>
                                <dl className={INFO_LIST_CLASS}>
                                  <div className={INFO_ROW_CLASS}>
                                    <dt className={INFO_LABEL_CLASS}>
                                      <span
                                        className={INFO_LABEL_WITH_ICON_CLASS}
                                      >
                                        <Cpu size={12} aria-hidden />
                                        {t(
                                          "remoteAndroid.infoHardware",
                                          "Hardware",
                                        )}
                                      </span>
                                    </dt>
                                    <dd className={INFO_VALUE_CLASS}>
                                      {hardwareLabel}
                                    </dd>
                                  </div>
                                  <div className={INFO_ROW_CLASS}>
                                    <dt className={INFO_LABEL_CLASS}>
                                      <span
                                        className={INFO_LABEL_WITH_ICON_CLASS}
                                      >
                                        <HardDrive size={12} aria-hidden />
                                        {t(
                                          "remoteAndroid.infoStorage",
                                          "Storage",
                                        )}
                                      </span>
                                    </dt>
                                    <dd className={INFO_VALUE_CLASS}>
                                      {storagePrimary}
                                      {storageSecondary ? (
                                        <span className={INFO_SUB_CLASS}>
                                          {storageSecondary}
                                        </span>
                                      ) : null}
                                    </dd>
                                  </div>
                                  <div className={INFO_ROW_CLASS}>
                                    <dt className={INFO_LABEL_CLASS}>
                                      <span
                                        className={INFO_LABEL_WITH_ICON_CLASS}
                                      >
                                        <MonitorSmartphone
                                          size={12}
                                          aria-hidden
                                        />
                                        {t(
                                          "remoteAndroid.infoScreen",
                                          "Screen",
                                        )}
                                      </span>
                                    </dt>
                                    <dd className={INFO_VALUE_CLASS}>
                                      {screenPrimary}
                                      {screenSecondary ? (
                                        <span className={INFO_SUB_CLASS}>
                                          {screenSecondary}
                                        </span>
                                      ) : null}
                                    </dd>
                                  </div>
                                </dl>
                              </section>

                              <section className={INFO_SECTION_CLASS}>
                                <header className={INFO_SECTION_HEAD_CLASS}>
                                  <h3 className={SIDE_PANEL_TITLE_CLASS}>
                                    {t(
                                      "remoteAndroid.infoStatusTitle",
                                      "Current status",
                                    )}
                                  </h3>
                                  <span className={statusClass}>
                                    {statusLabel}
                                  </span>
                                </header>
                                <dl className={INFO_LIST_CLASS}>
                                  <div className={INFO_ROW_CLASS}>
                                    <dt className={INFO_LABEL_CLASS}>
                                      {t(
                                        "remoteAndroid.infoBackend",
                                        "Backend",
                                      )}
                                    </dt>
                                    <dd className={INFO_VALUE_CLASS}>
                                      {statusData?.backend || none}
                                    </dd>
                                  </div>
                                  {streamSize.width > 0 ? (
                                    <div className={INFO_ROW_CLASS}>
                                      <dt className={INFO_LABEL_CLASS}>
                                        {t(
                                          "remoteAndroid.infoResolution",
                                          "Stream size",
                                        )}
                                      </dt>
                                      <dd className={INFO_VALUE_CLASS}>
                                        {`${streamSize.width} × ${streamSize.height}`}
                                      </dd>
                                    </div>
                                  ) : null}
                                </dl>
                              </section>
                            </aside>
                          ) : null}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ) : null}
              {desktopShellOpen ? (
                <div
                  className="relative z-2 w-2.5 shrink-0 cursor-col-resize touch-none border-x border-border bg-muted transition-[background-color] duration-120 ease-out select-none before:absolute before:inset-y-0 before:-right-1.5 before:-left-1.5 before:content-[''] after:absolute after:top-1/2 after:left-1/2 after:h-10 after:w-1 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:bg-(--muted-foreground) after:shadow-[0_0_0_1px_var(--border)] after:transition-[background-color,box-shadow,height] after:duration-120 after:ease-out after:content-[''] hover:border-x-primary hover:bg-accent hover:after:h-12 hover:after:bg-primary hover:after:shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_35%,transparent)] active:border-x-primary active:bg-accent active:after:h-12 active:after:bg-primary active:after:shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_35%,transparent)]"
                  onMouseDown={handleShellSplitResizeMouseDown}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t(
                    "remoteAndroid.shellSplitHandle",
                    "Resize shell panel",
                  )}
                />
              ) : null}
              {mountShellPanel ? (
                <div
                  className={cn(
                    PHONE_TAB_PANEL_CLASS,
                    desktopShellOpen &&
                      "max-w-full min-w-0 flex-none border-l-0",
                  )}
                  style={{
                    display: showShellPanel ? "flex" : "none",
                    ...(desktopShellOpen
                      ? {
                          flex: `0 0 ${shellSplitWidth}px`,
                          width: shellSplitWidth,
                        }
                      : null),
                  }}
                  aria-hidden={!showShellPanel}
                >
                  <AdbShellPanel
                    device={device}
                    streamActive={showStream}
                    visible={shellPanelVisible}
                    idleGuide={remotePhoneShellIdleGuide}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {isAiPanelOpen ? (
          <div
            className={
              isMobile
                ? "relative flex min-h-0 shrink-0 flex-col border-t border-border bg-background"
                : "relative flex min-h-0 shrink-0 border-l border-border bg-background"
            }
            style={
              isMobile ? { height: aiPanelHeight } : { width: aiPanelWidth }
            }
          >
            <div
              className={
                isMobile
                  ? "h-1.25 shrink-0 cursor-row-resize"
                  : "w-1.25 shrink-0 cursor-col-resize"
              }
              onMouseDown={handleAiResizeMouseDown}
            />
            <MobileAiPanel
              activeAgent={effectiveActiveAgent}
              device={device || null}
              deviceName={deviceInfo?.model ?? null}
              streamActive={showStream}
              layout={isMobile ? "bottom" : "right"}
              onClose={handleAiPanelClose}
            />
          </div>
        ) : null}
      </div>
    </div>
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
      title={t("pageShell.mobile.title", "Remote Phone")}
      subtitle={t(
        "pageShell.mobile.subtitle",
        "View and control a connected phone or emulator, and operate its screen remotely",
      )}
      fill
      actions={actions}
    >
      {pageBody}
    </PageShell>
  );
}
