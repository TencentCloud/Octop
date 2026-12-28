import type { ComponentType } from "react";
import { Button } from "@octop/ui";
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  ConnectorCatalogEntry,
  ConnectorCliInstallResult,
} from "../../../api/modules/connectors";
import ComputerUseHostPanel from "./ComputerUseHostPanel";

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
    <div className="mb-4 flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground">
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
  const outdated = cliInfo?.outdated === true;
  const canUpgradeNpm = Boolean(installed && cliInfo?.npm_package);
  const installCommand =
    cliInfo?.install_command || config.fallbackInstallCommand;
  const docsUrl =
    cliInfo?.guide_url || entry.guide_url || cliInfo?.doc_url || entry.doc_url;

  return (
    <>
      {canInstallCli && (
        <Button
          type={!installed || outdated ? "primary" : "default"}
          icon={
            canUpgradeNpm ? (
              <RefreshCw size={14} />
            ) : installed ? (
              <CheckCircle2 size={14} />
            ) : (
              <Download size={14} />
            )
          }
          loading={installingCli}
          onClick={onInstall}
        >
          {canUpgradeNpm
            ? t("connectors.upgradeCli", "升级 CLI")
            : installed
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
        <span className="text-xs text-muted-foreground">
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
  const needsInstall =
    cliInfo &&
    (!cliInfo.installed || cliInfo.outdated === true || cliInfo.ok === false);

  return (
    <>
      {cliInfo && (
        <div
          className={
            needsInstall
              ? "mb-4 flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--destructive)_25%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_8%,var(--muted))] px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground"
              : "mb-4 flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground"
          }
        >
          {cliInfo.installed && cliInfo.outdated ? (
            <div>
              {t("connectors.cliOutdatedHint", {
                binary: cliInfo.binary,
                version: cliInfo.version ?? "",
                minVersion: cliInfo.min_version ?? "",
                defaultValue: `主机上的 ${cliInfo.binary}（${cliInfo.version ?? "旧版"}）版本过旧，需升级至 ≥ ${cliInfo.min_version} 才能使用完整工具。请点击「升级 CLI」。`,
              })}
            </div>
          ) : cliInfo.installed ? (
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
            <code className="block rounded-sm bg-card px-2.5 py-2 font-mono text-xs break-all text-foreground">
              {cliInfo.install_command}
            </code>
          )}
          {needsInstall && (
            <div className="flex flex-wrap gap-3 text-[13px]">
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
