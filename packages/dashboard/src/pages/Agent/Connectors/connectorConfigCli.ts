import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { apiErrorMessage } from "@/utils/apiError";
import {
  connectorsApi,
  type ConnectorCatalogEntry,
  type ConnectorCliInstallResult,
} from "@/api/modules/connectors";
import { isHostCliConnector } from "./connectorConfigModel";

export async function refreshConnectorCliStatus({
  entry,
  setCliInfo,
  setCliRefreshTick,
  t,
}: {
  entry: ConnectorCatalogEntry | null;
  setCliInfo: (value: ConnectorCliInstallResult | null) => void;
  setCliRefreshTick: (updater: (tick: number) => number) => void;
  t: TFunction;
}): Promise<void> {
  if (!entry || !isHostCliConnector(entry.kind)) return;
  try {
    const status = await connectorsApi.cliStatus(entry.kind);
    setCliInfo(status);
    setCliRefreshTick((tick) => tick + 1);
    if (status.installed) {
      message.success(
        t("connectors.cliAlreadyInstalled", {
          binary: status.binary,
          defaultValue: `${status.binary} 已安装`,
        }),
      );
    }
  } catch (e) {
    console.error(e);
    message.error(
      apiErrorMessage(
        e,
        t("connectors.cliInstallFailed", "主机 CLI 安装失败"),
        t,
      ),
    );
  }
}

export async function installConnectorCli({
  entry,
  cliInfo,
  installingCli,
  setCliInfo,
  setCliRefreshTick,
  setInstallingCli,
  t,
}: {
  entry: ConnectorCatalogEntry | null;
  cliInfo: ConnectorCliInstallResult | null;
  installingCli: boolean;
  setCliInfo: (value: ConnectorCliInstallResult | null) => void;
  setCliRefreshTick: (updater: (tick: number) => number) => void;
  setInstallingCli: (value: boolean) => void;
  t: TFunction;
}): Promise<void> {
  if (!entry || !isHostCliConnector(entry.kind) || installingCli) return;
  const canUpgradeNpm = Boolean(cliInfo?.installed && cliInfo.npm_package);
  if (cliInfo?.installed && !canUpgradeNpm) {
    await refreshConnectorCliStatus({
      entry,
      setCliInfo,
      setCliRefreshTick,
      t,
    });
    return;
  }
  setInstallingCli(true);
  try {
    const result = await connectorsApi.installCli(
      entry.kind,
      canUpgradeNpm ? { upgrade: true } : undefined,
    );
    setCliInfo(result);
    setCliRefreshTick((tick) => tick + 1);
    if (result.ok) {
      const key = canUpgradeNpm
        ? "connectors.cliUpgradeSuccess"
        : result.already_installed
          ? "connectors.cliAlreadyInstalled"
          : "connectors.cliInstallSuccess";
      message.success(
        t(key, { binary: result.binary, version: result.version ?? "" }),
      );
    } else {
      let errText = t("connectors.cliInstallFailed", "主机 CLI 安装失败");
      if (result.error) errText = result.error;
      message.error(errText);
    }
  } catch (e) {
    console.error(e);
    message.error(
      apiErrorMessage(
        e,
        t("connectors.cliInstallFailed", "主机 CLI 安装失败"),
        t,
      ),
    );
  }
  setInstallingCli(false);
}

export async function openConnectorAuthorizePage({
  entry,
  setOpeningAuthorize,
  openUrl,
  t,
}: {
  entry: ConnectorCatalogEntry | null;
  setOpeningAuthorize: (value: boolean) => void;
  openUrl: (url: string | null | undefined) => void;
  t: TFunction;
}): Promise<void> {
  if (!entry) return;
  setOpeningAuthorize(true);
  try {
    const { authorize_url } = await connectorsApi.authorizeUrl(entry.kind);
    if (!authorize_url) {
      message.error(t("connectors.authUrlMissing", "无法获取授权页地址"));
      setOpeningAuthorize(false);
      return;
    }
    openUrl(authorize_url);
  } catch (e) {
    console.error(e);
    message.error(
      apiErrorMessage(e, t("connectors.authUrlFailed", "打开授权页失败"), t),
    );
  }
  setOpeningAuthorize(false);
}
