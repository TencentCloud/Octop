import type { ComponentType } from "react";
import { Button } from "antd";
import { CheckCircle2, Copy, Download, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  ConnectorCatalogEntry,
  ConnectorCliInstallResult,
} from "../../../api/modules/connectors";
import ComputerUseHostPanel from "./ComputerUseHostPanel";
import styles from "./index.module.less";

export interface HostCliExtraPanelProps {
  open: boolean;
  cliInfo: ConnectorCliInstallResult | null;
  refreshKey: number;
}

export interface HostCliConfig {
  fallbackInstallCommand?: string;
  ExtraPanel?: ComponentType<HostCliExtraPanelProps>;
}

function ObsidianCliGuide() {
  const { t } = useTranslation();
  return (
    <div className={styles.cliInstallHint}>
      <a href="https://obsidian.md/zh/cli" target="_blank" rel="noreferrer">
        {t(
          "connectors.obsidianCliGuide",
          "Obsidian-cli官方安装指引：https://obsidian.md/zh/cli",
        )}
      </a>
    </div>
  );
}

const HOST_CLI_CONNECTORS: Record<string, HostCliConfig> = {
  "feishu-cli": {
    fallbackInstallCommand: "npm install -g @larksuite/cli",
  },
  "wecom-cli": {
    fallbackInstallCommand: "npm install -g @wecom/cli",
  },
  "agently-cli": {},
  "dingtalk-cli": {},
  "obsidian-cli": {
    ExtraPanel: ObsidianCliGuide,
  },
  "open-computer-use": {
    fallbackInstallCommand: "npm install -g open-computer-use",
    ExtraPanel: ComputerUseHostPanel,
  },
};

export function getHostCliConfig(
  kind: string | undefined,
): HostCliConfig | null {
  if (!kind || !Object.hasOwn(HOST_CLI_CONNECTORS, kind)) return null;
  return HOST_CLI_CONNECTORS[kind];
}

export function isHostCliConnector(kind: string | undefined): boolean {
  return getHostCliConfig(kind) !== null;
}

export function HostCliActions({
  entry,
  cliInfo,
  canInstallCli,
  installingCli,
  onInstall,
  onCopyCommand,
  onOpenUrl,
}: {
  entry: ConnectorCatalogEntry;
  cliInfo: ConnectorCliInstallResult | null;
  canInstallCli: boolean;
  installingCli: boolean;
  onInstall: () => void;
  onCopyCommand: (command: string) => void;
  onOpenUrl: (url: string | null | undefined) => void;
}) {
  const { t } = useTranslation();
  const config = getHostCliConfig(entry.kind);
  if (!config) return null;

  const installed = cliInfo?.installed === true;
  const installCommand =
    cliInfo?.install_command || config.fallbackInstallCommand;
  const docsUrl =
    cliInfo?.guide_url || entry.guide_url || cliInfo?.doc_url || entry.doc_url;

  return (
    <>
      {canInstallCli && (
        <Button
          type={installed ? "default" : "primary"}
          icon={installed ? <CheckCircle2 size={14} /> : <Download size={14} />}
          loading={installingCli}
          onClick={onInstall}
        >
          {installed
            ? t("connectors.cliReady", "CLI 已就绪")
            : t("connectors.installCli", "安装 CLI")}
        </Button>
      )}
      {!canInstallCli && installed && (
        <Button type="default" icon={<CheckCircle2 size={14} />} disabled>
          {t("connectors.cliReady", "CLI 已就绪")}
        </Button>
      )}
      {!canInstallCli && !installed && (
        <span className={styles.feishuUserAuthHint}>
          {t(
            "connectors.cliInstallAdminOnly",
            "主机 CLI 需管理员安装；可复制命令交给管理员执行",
          )}
        </span>
      )}
      {installCommand && (
        <Button
          icon={<Copy size={14} />}
          onClick={() => onCopyCommand(installCommand)}
        >
          {t("connectors.copyInstallCommand", "复制安装命令")}
        </Button>
      )}
      {docsUrl && (
        <Button
          icon={<ExternalLink size={14} />}
          onClick={() => onOpenUrl(docsUrl)}
        >
          {t("connectors.openCliDocs", "安装文档")}
        </Button>
      )}
    </>
  );
}

export function HostCliStatusPanel({
  open,
  entry,
  cliInfo,
  refreshKey,
}: {
  open: boolean;
  entry: ConnectorCatalogEntry;
  cliInfo: ConnectorCliInstallResult | null;
  refreshKey: number;
}) {
  const { t } = useTranslation();
  const config = getHostCliConfig(entry.kind);
  if (!config) return null;

  const ExtraPanel = config.ExtraPanel;
  const needsInstall = cliInfo && (!cliInfo.installed || cliInfo.ok === false);

  return (
    <>
      {cliInfo && (
        <div
          className={
            needsInstall ? styles.cliInstallHintError : styles.cliInstallHint
          }
        >
          {cliInfo.installed ? (
            <div>
              {t("connectors.cliInstalledHint", {
                binary: cliInfo.binary,
                version: cliInfo.version ?? "",
                defaultValue: cliInfo.version
                  ? `主机已检测到 ${cliInfo.binary}（${cliInfo.version}）`
                  : `主机已检测到 ${cliInfo.binary}`,
              })}
            </div>
          ) : (
            <div>
              {cliInfo.error ??
                t(
                  "connectors.cliMissingHint",
                  "主机尚未安装 CLI。可点击「安装 CLI」，或在 Octop 主机终端手动执行下方命令。",
                )}
            </div>
          )}
          {needsInstall && cliInfo.install_command && (
            <code className={styles.cliInstallCommand}>
              {cliInfo.install_command}
            </code>
          )}
          {needsInstall && (
            <div className={styles.cliInstallLinks}>
              {(cliInfo.guide_url || entry.guide_url) && (
                <a
                  href={cliInfo.guide_url || entry.guide_url || undefined}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("connectors.openCliDocs", "安装文档")}
                </a>
              )}
              {(cliInfo.doc_url || entry.doc_url) && (
                <a
                  href={cliInfo.doc_url || entry.doc_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("connectors.openCliRepo", "项目主页")}
                </a>
              )}
            </div>
          )}
        </div>
      )}
      {ExtraPanel ? (
        <ExtraPanel open={open} cliInfo={cliInfo} refreshKey={refreshKey} />
      ) : null}
    </>
  );
}
