import type { Ref } from "react";
import { Button } from "@/ui";
import { Download, PlugZap, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import { OctopEmptyMascot } from "../../../components/EmptyState";
import type { MobileStatusResponse } from "../../../api/modules/mobile";

type RemotePhoneIdleGuideProps = {
  variant?: "screen" | "shell";
  loading: boolean;
  statusData: MobileStatusResponse | null;
  installPhase: "idle" | "installing" | "success" | "failed";
  installLogs: string[];
  installLogRef: Ref<HTMLDivElement>;
  ready: boolean;
  needsInstall: boolean;
  needsDevice: boolean;
  device: string;
  onConnect: () => void;
  onInstall: () => void;
  onRefresh: () => void;
  onCancelInstall: () => void;
};

export default function RemotePhoneIdleGuide({
  variant = "screen",
  loading,
  statusData,
  installPhase,
  installLogs,
  installLogRef,
  ready,
  needsInstall,
  needsDevice,
  device,
  onConnect,
  onInstall,
  onRefresh,
  onCancelInstall,
}: RemotePhoneIdleGuideProps) {
  const { t } = useTranslation();

  if (loading && !statusData) {
    return null;
  }

  if (installPhase === "installing") {
    return (
      <div className="flex w-[min(520px,92%)] flex-col items-center justify-center gap-4 px-5 py-6">
        <RefreshCw size={32} className="animate-spin text-primary" />
        <div className="text-center text-[15px] font-semibold text-foreground">
          {t("remoteAndroid.installProgress", "正在安装 Android 容器…")}
        </div>
        <div
          ref={installLogRef}
          className="box-border max-h-70 w-full overflow-auto rounded-[8px] border border-border bg-card px-3 py-2.5 font-[ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-xs leading-normal text-muted-foreground"
        >
          {installLogs.length === 0 ? (
            <div>{t("remoteAndroid.installing", "正在启动安装…")}</div>
          ) : (
            installLogs.map((line, i) => <div key={i}>{line}</div>)
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={onCancelInstall}>
            {t("common.cancel", "取消")}
          </Button>
        </div>
      </div>
    );
  }

  const isShell = variant === "shell";

  return (
    <StreamSetupGuide
      icon={
        <OctopEmptyMascot
          size={120}
          className="block h-30 w-30 object-contain select-none [-webkit-user-drag:none]"
        />
      }
      title={
        ready
          ? isShell
            ? t("remoteAndroid.shellConnectTitle", "Connect for ADB Shell")
            : t("remoteAndroid.connectTitle", "Connect remote phone")
          : needsInstall
            ? t("remoteAndroid.needsInstall", "Container install required")
            : needsDevice
              ? t("remoteAndroid.needsDevice", "No device connected")
              : t("pageShell.mobile.title", "Remote Phone")
      }
      description={
        ready
          ? isShell
            ? t(
                "remoteAndroid.shellConnectIdleDesc",
                "Click Connect to start streaming, then run commands in the terminal below.",
              )
            : t(
                "remoteAndroid.connectIdleDesc",
                "Click Connect below to stream and control the phone in real time.",
              )
          : needsInstall
            ? t(
                "remoteAndroid.needsInstallDesc",
                "此主机使用容器 Android 后端。可一键拉取并启动容器；若未安装 Docker 将自动尝试安装（失败时需手动安装）。",
              )
            : needsDevice
              ? t(
                  "remoteAndroid.needsDeviceDesc",
                  "Start an Android emulator or connect a phone via USB, then refresh.",
                )
              : t(
                  "remoteAndroid.setupDesc",
                  "Connect a phone over USB with debugging enabled, then start streaming.",
                )
      }
      steps={
        ready
          ? [
              {
                label: t("remoteAndroid.idleStep1", "Select a device"),
              },
              {
                label: isShell
                  ? t(
                      "remoteAndroid.shellIdleStep2",
                      "Click Connect, then use the terminal below to run adb shell commands",
                    )
                  : t(
                      "remoteAndroid.idleStep2",
                      "Click Connect, then tap, swipe, and type on the phone screen; once connected the Agent can use the device too",
                    ),
              },
            ]
          : needsInstall
            ? [
                {
                  label: t(
                    "remoteAndroid.installStep1",
                    "点击「安装容器」；若主机未安装 Docker 将自动安装",
                  ),
                },
                {
                  label: t(
                    "remoteAndroid.installStep2",
                    "等待拉取并启动 Android 容器",
                  ),
                },
                {
                  label: t(
                    "remoteAndroid.installStep3",
                    "安装完成后刷新状态，再点击「连接」",
                  ),
                },
              ]
            : [
                {
                  label: t(
                    "remoteAndroid.setupStep1",
                    "Enable USB debugging on the phone and plug it in",
                  ),
                },
                {
                  label: t(
                    "remoteAndroid.setupStep2",
                    "Click Refresh until the device appears in the list",
                  ),
                },
                {
                  label: t(
                    "remoteAndroid.setupStep3",
                    "Click Connect to start live control",
                  ),
                },
              ]
      }
      primaryAction={
        ready
          ? {
              label: t("remoteAndroid.connect", "Connect"),
              onClick: onConnect,
              icon: <PlugZap size={14} />,
              disabled: !device,
            }
          : needsInstall
            ? {
                label:
                  installPhase === "failed"
                    ? t("remoteAndroid.installRetry", "重新安装")
                    : t("remoteAndroid.install", "安装容器"),
                onClick: onInstall,
                icon: <Download size={14} />,
              }
            : {
                label: t("remoteAndroid.refresh", "Refresh"),
                onClick: onRefresh,
                icon: <RefreshCw size={14} />,
                loading,
              }
      }
      secondaryAction={
        needsInstall
          ? {
              label: t("remoteAndroid.refresh", "Refresh"),
              onClick: onRefresh,
              icon: <RefreshCw size={14} />,
              loading,
              type: "default",
            }
          : undefined
      }
    />
  );
}
