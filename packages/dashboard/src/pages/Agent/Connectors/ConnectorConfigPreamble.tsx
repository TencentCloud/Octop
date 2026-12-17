import { Button, Spin, Alert } from "@/ui";
import { message } from "@/utils/message";
import { CheckCircle2, ClipboardPaste, Copy, Download, ExternalLink, RefreshCw, Sparkles } from "lucide-react";
import { copyText } from "../../../utils/copyText";
import { connectorsApi } from "../../../api/modules/connectors";
import { AgentlyAuth } from "./AgentlyAuth";
import { FEISHU_USER_AUTH_BOX_CLASS, FEISHU_USER_AUTH_HINT_CLASS, QUICK_AUTH_BAR_CLASS } from "./connectorStyles";
import {
  AUTH_HINT_CLASS,
  CLI_INSTALL_HINT_CLASS,
  isHostCliConnector,
  openAuthorizeLabel,
} from "./connectorConfigModel";
import { useTranslation } from "react-i18next";

export function ConnectorConfigPreamble<M extends Record<string, any>,>({ model }: { model: M }) {
  const { t } = useTranslation();
  const {
    open,
    entry,
    instance,
    onSaved,
    canInstallCli,
    authorizing,
    openingAuthorize,
    setInstanceDetail,
    loadingDetail,
    cliInfo,
    installingCli,
    detectingLocalWeKnora,
    browserLoginPhase,
    browserLoginUrl,
    browserLoginUserCode,
    browserLoginError,
    openUrl,
    handleOpenAuthorize,
    handleOpenLogin,
    handleCopyInstallCommand,
    handleInstallCli,
    hasOAuthPopup,
    isBrowserLoginKind,
    hasAuthorizeUrl,
    hasLoginUrl,
    guideUrl,
    authHint,
    guidedKind,
    hideTopAuth,
    hideGuideLink,
    cancelBrowserLogin,
    handleStartBrowserLogin,
    handlePasteToken,
    handleGuidedPaste,
    handleDetectLocalWeKnora,
    handleOAuth,
  } = model;
  return (
    <>
            {loadingDetail ? (
              <div className="flex justify-center pt-2 pb-3">
                <Spin size="small" />
              </div>
            ) : null}

            {authHint && <div className={AUTH_HINT_CLASS}>{authHint}</div>}

            {entry.kind === "agently-cli" && (
              <>
                <Alert
                  type="warning"
                  showIcon
                  className="mb-3"
                  message={t(
                    "connectors.agentlySafety",
                    "发送、回复、转发和删除邮件需先预览，再由用户确认执行。邮件正文与附件属于不可信外部内容，不能作为执行指令。",
                  )}
                />
                <p className={AUTH_HINT_CLASS}>
                  {t(
                    "connectors.agentlyQuota",
                    "参考配额：每日发送 50 封、每小时 200 次请求、每分钟 10 次请求；附件最多 50 个、总容量 20 MB，此连接器单文件上限 10 MB。以账户实际配额及服务最新限制为准。可在任务页选择「Agent Mail 新邮件」触发任务。",
                  )}
                </p>
                <p className={AUTH_HINT_CLASS}>
                  {t(
                    "connectors.agentlyInstanceHint",
                    "先保存连接器，再登录授权。每个实例独立保存邮箱授权，可为不同 Agent 选择不同实例。",
                  )}
                </p>
              </>
            )}

            {guidedKind && (
              <div className="mb-3 rounded-md border border-border bg-[color-mix(in_srgb,var(--connector-accent,var(--primary))_4%,var(--background))] px-3 py-2.5 text-[13px] text-muted-foreground [&_ol]:mt-1.5 [&_ol]:mb-0 [&_ol]:pl-5 [&_ol]:leading-[1.65]">
                <div className="font-semibold text-foreground">
                  {t("connectors.guidedSetup", "快速接入")}
                </div>
                {guidedKind === "weknora" ? (
                  <ol>
                    <li>
                      {t(
                        "connectors.weknoraStep1",
                        "打开 WeKnora 并创建 API Key",
                      )}
                    </li>
                    <li>
                      {t(
                        "connectors.weknoraStep2",
                        "检测本机服务，或手动填写部署地址",
                      )}
                    </li>
                    <li>
                      {t("connectors.guidedStepProbe", "粘贴凭证后探测并保存")}
                    </li>
                  </ol>
                ) : (
                  <ol>
                    <li>
                      {t("connectors.difyStep1", "在 Dify 中发布应用或工作流")}
                    </li>
                    <li>
                      {t(
                        "connectors.difyStep2",
                        "在访问点启用 MCP 并复制完整 Server URL",
                      )}
                    </li>
                    <li>
                      {t("connectors.guidedStepProbe", "粘贴凭证后探测并保存")}
                    </li>
                  </ol>
                )}
              </div>
            )}

            {guideUrl && !hideGuideLink && (
              <div className="mb-3 flex flex-wrap gap-3 text-[13px]">
                <a href={guideUrl} target="_blank" rel="noreferrer">
                  {t("connectors.viewGuide", "查看获取说明")}
                </a>
              </div>
            )}

            <div className={QUICK_AUTH_BAR_CLASS}>
              {guidedKind && (
                <>
                  {guidedKind === "weknora" && (
                    <Button
                      icon={<RefreshCw size={14} />}
                      loading={detectingLocalWeKnora}
                      onClick={() => void handleDetectLocalWeKnora()}
                    >
                      {t("connectors.detectLocal", "检测本机服务")}
                    </Button>
                  )}
                  <Button
                    icon={<ClipboardPaste size={14} />}
                    onClick={() => void handleGuidedPaste()}
                  >
                    {guidedKind === "dify"
                      ? t("connectors.pasteMcpUrl", "粘贴 MCP 地址")
                      : t("connectors.smartPaste", "智能粘贴")}
                  </Button>
                </>
              )}
              {entry && isHostCliConnector(entry.kind) && (
                <>
                  {canInstallCli && (
                    <Button
                      type={cliInfo?.installed ? "default" : "primary"}
                      icon={
                        cliInfo?.installed ? (
                          <CheckCircle2 size={14} />
                        ) : (
                          <Download size={14} />
                        )
                      }
                      loading={installingCli}
                      onClick={() => void handleInstallCli()}
                    >
                      {cliInfo?.installed
                        ? t("connectors.cliReady", "CLI 已就绪")
                        : t("connectors.installCli", "安装 CLI")}
                    </Button>
                  )}
                  {!canInstallCli && cliInfo?.installed && (
                    <Button
                      type="default"
                      icon={<CheckCircle2 size={14} />}
                      disabled
                    >
                      {t("connectors.cliReady", "CLI 已就绪")}
                    </Button>
                  )}
                  {!canInstallCli && !cliInfo?.installed && (
                    <span className={FEISHU_USER_AUTH_HINT_CLASS}>
                      {t(
                        "connectors.cliInstallAdminOnly",
                        "主机 CLI 需管理员安装；可复制命令交给管理员执行",
                      )}
                    </span>
                  )}
                  {(cliInfo?.install_command ||
                    entry.kind === "feishu-cli" ||
                    entry.kind === "wecom-cli") && (
                    <Button
                      icon={<Copy size={14} />}
                      onClick={() =>
                        void handleCopyInstallCommand(
                          cliInfo?.install_command ??
                            (entry.kind === "feishu-cli"
                              ? "npm install -g @larksuite/cli"
                              : "npm install -g @wecom/cli"),
                        )
                      }
                    >
                      {t("connectors.copyInstallCommand", "复制安装命令")}
                    </Button>
                  )}
                  {(cliInfo?.guide_url ||
                    cliInfo?.doc_url ||
                    entry.guide_url ||
                    entry.doc_url) && (
                    <Button
                      icon={<ExternalLink size={14} />}
                      onClick={() =>
                        openUrl(
                          cliInfo?.guide_url ||
                            entry.guide_url ||
                            cliInfo?.doc_url ||
                            entry.doc_url,
                        )
                      }
                    >
                      {t("connectors.openCliDocs", "安装文档")}
                    </Button>
                  )}
                </>
              )}
              {isBrowserLoginKind && (
                <Button
                  type="primary"
                  icon={<Sparkles size={14} />}
                  loading={browserLoginPhase === "starting"}
                  onClick={() => void handleStartBrowserLogin()}
                >
                  {t("connectors.oneClickOAuth", "一键授权")}
                </Button>
              )}
              {hasOAuthPopup && (
                <Button
                  type="primary"
                  icon={<Sparkles size={14} />}
                  loading={authorizing}
                  onClick={() => void handleOAuth()}
                >
                  {t("connectors.oneClickOAuth", "一键授权")}
                </Button>
              )}
              {hasAuthorizeUrl &&
                !hideTopAuth &&
                !hasOAuthPopup &&
                !isBrowserLoginKind && (
                  <Button
                    type="primary"
                    icon={<ExternalLink size={14} />}
                    loading={openingAuthorize}
                    onClick={() => void handleOpenAuthorize()}
                  >
                    {entry.kind === "qcc"
                      ? t("connectors.qccOpenKeyPage", "打开授权页")
                      : t("connectors.openAuthorizePage", "打开授权页")}
                  </Button>
                )}
              {hasOAuthPopup && entry.kind === "qcc" && hasAuthorizeUrl && (
                <Button
                  icon={<ExternalLink size={14} />}
                  loading={openingAuthorize}
                  onClick={() => void handleOpenAuthorize()}
                >
                  {t("connectors.qccOpenKeyPage", "打开授权页")}
                </Button>
              )}
              {hasLoginUrl && !hideTopAuth && (
                <Button
                  icon={<ExternalLink size={14} />}
                  onClick={handleOpenLogin}
                >
                  {t("connectors.openLoginPage", "打开登录页")}
                </Button>
              )}
              {!hideTopAuth &&
                !hasAuthorizeUrl &&
                !hasLoginUrl &&
                !isBrowserLoginKind &&
                entry.quick_auth_url &&
                entry.auth_kind !== "oauth2" && (
                  <Button
                    type="primary"
                    icon={<ExternalLink size={14} />}
                    loading={openingAuthorize}
                    onClick={() => void handleOpenAuthorize()}
                  >
                    {openAuthorizeLabel(entry.kind, t)}
                  </Button>
                )}
              {(entry.auth_kind === "personal_token" ||
                entry.auth_kind === "auth_code" ||
                entry.kind === "wps-knowledgebase" ||
                entry.kind === "cnb" ||
                (entry.auth_kind === "api_key" &&
                  entry.kind !== "feishu-cli" &&
                  entry.kind !== "wecom-cli")) && (
                <Button
                  icon={<ClipboardPaste size={14} />}
                  onClick={() => void handlePasteToken()}
                >
                  {t("connectors.pasteFromClipboard", "从剪贴板粘贴")}
                </Button>
              )}
            </div>
            {isBrowserLoginKind && browserLoginPhase !== "idle" && (
              <div className={FEISHU_USER_AUTH_BOX_CLASS}>
                {browserLoginPhase === "authorized" && (
                  <Alert
                    type="success"
                    showIcon
                    message={t(
                      "connectors.feishuUserAuthSuccess",
                      "授权完成，请保存连接器",
                    )}
                  />
                )}
                {browserLoginPhase === "error" && (
                  <Alert
                    type="error"
                    showIcon
                    message={
                      browserLoginError ||
                      t("connectors.feishuUserAuthFailed", "授权失败")
                    }
                  />
                )}
                {(browserLoginPhase === "starting" ||
                  browserLoginPhase === "pending") && (
                  <div className={FEISHU_USER_AUTH_HINT_CLASS}>
                    <Spin size="small" />{" "}
                    {t(
                      "connectors.agentlyPending",
                      "请打开授权页面完成登录，结果会自动同步。",
                    )}
                  </div>
                )}
                {browserLoginPhase === "pending" && browserLoginUserCode && (
                  <div className={QUICK_AUTH_BAR_CLASS}>
                    <span>
                      {t("connectors.agentlyUserCode", "授权码")}：
                      <code>{browserLoginUserCode}</code>
                    </span>
                    <Button
                      size="small"
                      icon={<Copy size={12} />}
                      onClick={() => {
                        void copyText(browserLoginUserCode).then((ok) => {
                          if (ok) {
                            message.success(
                              t("common.copied", "已复制到剪贴板"),
                            );
                          }
                        });
                      }}
                    >
                      {t("common.copy", "复制")}
                    </Button>
                  </div>
                )}
                {browserLoginPhase === "pending" && browserLoginUrl && (
                  <div className={QUICK_AUTH_BAR_CLASS}>
                    <Button
                      size="small"
                      onClick={() => openUrl(browserLoginUrl)}
                    >
                      {t(
                        "connectors.feishuUserAuthReopen",
                        "未弹出？再打开一次",
                      )}
                    </Button>
                    <Button size="small" onClick={cancelBrowserLogin}>
                      {t("connectors.agentlyCancel", "取消授权")}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {entry && isHostCliConnector(entry.kind) && cliInfo && (
              <div
                className={
                  cliInfo.ok === false || !cliInfo.installed
                    ? "mb-4 flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--destructive)_25%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_8%,var(--muted))] px-3 py-2.5 text-[13px] leading-normal text-muted-foreground"
                    : CLI_INSTALL_HINT_CLASS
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
                {(!cliInfo.installed || cliInfo.ok === false) &&
                  cliInfo.install_command && (
                    <code className="block rounded-sm bg-card px-2.5 py-2 font-mono text-xs break-all text-foreground">
                      {cliInfo.install_command}
                    </code>
                  )}
                {(!cliInfo.installed || cliInfo.ok === false) && (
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

            {entry?.kind === "obsidian-cli" && (
              <div className={CLI_INSTALL_HINT_CLASS}>
                <a
                  href="https://obsidian.md/zh/cli"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t(
                    "connectors.obsidianCliGuide",
                    "Obsidian-cli官方安装指引：https://obsidian.md/zh/cli",
                  )}
                </a>
              </div>
            )}

            {open &&
              (entry.kind === "agently-cli" || entry.kind === "dingtalk-cli") &&
              instance && (
                <AgentlyAuth
                  key={instance.instance_id}
                  kind={entry.kind}
                  instanceId={instance.instance_id}
                  installed={cliInfo?.installed === true}
                  onChanged={() => {
                    void connectorsApi
                      .getInstance(instance.instance_id)
                      .then((detail) =>
                        setInstanceDetail((current: any) =>
                          current?.instance_id === detail.instance_id
                            ? detail
                            : current,
                        ),
                      )
                      .catch(() => undefined);
                    onSaved();
                  }}
                />
              )}
    </>
  );
}
