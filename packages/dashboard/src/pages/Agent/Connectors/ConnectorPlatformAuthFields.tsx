import { Button, Form, Input } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  ConnectorCatalogEntry,
  FeishuUserAuthStartResult,
} from "@/api/modules/connectors";
import {
  FEISHU_USER_AUTH_BOX_CLASS,
  FEISHU_USER_AUTH_HINT_CLASS,
  FEISHU_USER_AUTH_TITLE_CLASS,
  QUICK_AUTH_BAR_CLASS,
} from "./connectorStyles";
import { configuredExtra, secretFieldRules } from "./connectorConfigModel";

export function ConnectorPlatformAuthFields({
  entry,
  preview,
  secretRequired,
  hasStoredCredentials,
  hideFieldGuide,
  manualUrl,
  feishuUserAuth,
  feishuUserAuthBusy,
  feishuUserReady,
  feishuAuthNeedsReauth,
  feishuRefreshExpiresAt,
  openUrl,
  handleFeishuUserAuthStart,
  handleFeishuUserAuthComplete,
}: {
  entry: ConnectorCatalogEntry;
  preview: Record<string, unknown> | undefined;
  secretRequired: boolean;
  hasStoredCredentials: boolean;
  hideFieldGuide: boolean;
  manualUrl: string | null | undefined;
  feishuUserAuth: FeishuUserAuthStartResult | null;
  feishuUserAuthBusy: boolean;
  feishuUserReady: boolean;
  feishuAuthNeedsReauth: boolean;
  feishuRefreshExpiresAt: string | null;
  openUrl: (url: string | null | undefined) => void;
  handleFeishuUserAuthStart: () => void | Promise<void>;
  handleFeishuUserAuthComplete: () => void | Promise<void>;
}) {
  const { t } = useTranslation();

  return (
    <>
      {entry.kind === "feishu-cli" && (
        <>
          <Form.Item name="default_as" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="cli_config_key" hidden>
            <Input />
          </Form.Item>
          <Form.Item
            name="app_id"
            label={t("connectors.feishuAppId", "App ID")}
            rules={[{ required: true }]}
            extra={
              !hideFieldGuide && manualUrl ? (
                <a href={manualUrl} target="_blank" rel="noreferrer">
                  {t(
                    "connectors.feishuAppCredDoc",
                    "在飞书开放平台创建应用并获取 App ID / App Secret",
                  )}
                </a>
              ) : undefined
            }
          >
            <Input
              placeholder={t(
                "connectors.feishuAppIdPlaceholder",
                "例如 cli_xxxxxxxx",
              )}
            />
          </Form.Item>
          <Form.Item
            name="app_secret"
            label={t("connectors.feishuAppSecret", "App Secret")}
            rules={secretFieldRules(secretRequired)}
            extra={configuredExtra(preview, "app_secret_configured", t)}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={
                hasStoredCredentials
                  ? t("connectors.secretPlaceholder", "留空表示不修改")
                  : t(
                      "connectors.feishuAppSecretPlaceholder",
                      "飞书应用 App Secret",
                    )
              }
            />
          </Form.Item>
          <div className={FEISHU_USER_AUTH_BOX_CLASS}>
            <div className={FEISHU_USER_AUTH_TITLE_CLASS}>
              {t("connectors.feishuUserAuthTitle", "飞书账号授权")}
            </div>
            <p className="m-0 text-xs leading-[1.55] text-muted-foreground">
              {t(
                "connectors.feishuUserAuthWhy",
                "上方 App ID / Secret 只代表应用（Bot）。文档搜索、访问你云空间里的个人文档和日程等，必须以你的飞书账号身份调用，因此需要额外授权一次。授权后 Agent 只能访问你本人有权限的内容。",
              )}
            </p>
            <div className={FEISHU_USER_AUTH_HINT_CLASS}>
              {feishuAuthNeedsReauth
                ? t(
                    "connectors.feishuUserAuthExpired",
                    "用户授权已失效，请重新登录授权。",
                  )
                : feishuUserReady
                  ? t("connectors.feishuUserAuthReady", "已授权，可搜索文档。")
                  : feishuUserAuth
                    ? t(
                        "connectors.feishuUserAuthPendingHint",
                        "请在弹出的页面完成授权，然后点「我已授权」。",
                      )
                    : t(
                        "connectors.feishuUserAuthHint",
                        "点击登录授权，完成后点「我已授权」。",
                      )}
            </div>
            {feishuUserReady && feishuRefreshExpiresAt && (
              <div className={FEISHU_USER_AUTH_HINT_CLASS}>
                {t(
                  "connectors.feishuUserAuthRefreshUntil",
                  "刷新令牌约有效至 {{time}}（到期后需重新授权）",
                  { time: feishuRefreshExpiresAt },
                )}
              </div>
            )}
            <div className={QUICK_AUTH_BAR_CLASS}>
              <Button
                type={
                  feishuUserReady && !feishuAuthNeedsReauth
                    ? "default"
                    : "primary"
                }
                loading={feishuUserAuthBusy}
                onClick={() => void handleFeishuUserAuthStart()}
              >
                {feishuUserReady || feishuAuthNeedsReauth
                  ? t("connectors.feishuUserAuthAgain", "重新授权")
                  : t("connectors.feishuUserAuthStart", "登录授权")}
              </Button>
              {feishuUserAuth && (
                <Button
                  type="primary"
                  loading={feishuUserAuthBusy}
                  onClick={() => void handleFeishuUserAuthComplete()}
                >
                  {t("connectors.feishuUserAuthConfirm", "我已授权")}
                </Button>
              )}
            </div>
            {feishuUserAuth && (
              <button
                type="button"
                className="cursor-pointer self-start border-0 bg-transparent p-0 text-xs text-primary underline underline-offset-2"
                onClick={() => openUrl(feishuUserAuth.verification_url)}
              >
                {t("connectors.feishuUserAuthReopen", "未弹出？再打开一次")}
              </button>
            )}
          </div>
        </>
      )}

      {entry.kind === "wecom-cli" && (
        <>
          <Form.Item
            name="bot_id"
            label={t("connectors.wecomBotId", "Bot ID")}
            rules={[{ required: true }]}
            extra={
              !hideFieldGuide && manualUrl ? (
                <a href={manualUrl} target="_blank" rel="noreferrer">
                  {t(
                    "connectors.wecomBotCredDoc",
                    "在企业微信开放平台获取智能机器人 Bot ID / Secret",
                  )}
                </a>
              ) : undefined
            }
          >
            <Input
              placeholder={t(
                "connectors.wecomBotIdPlaceholder",
                "企业微信智能机器人 Bot ID",
              )}
            />
          </Form.Item>
          <Form.Item
            name="bot_secret"
            label={t("connectors.wecomBotSecret", "Secret")}
            rules={secretFieldRules(secretRequired)}
            extra={configuredExtra(preview, "bot_secret_configured", t)}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={
                hasStoredCredentials
                  ? t("connectors.secretPlaceholder", "留空表示不修改")
                  : t(
                      "connectors.wecomBotSecretPlaceholder",
                      "企业微信机器人 Secret",
                    )
              }
            />
          </Form.Item>
        </>
      )}

      {entry.auth_kind === "api_key" &&
        entry.kind !== "feishu-cli" &&
        entry.kind !== "wecom-cli" && (
          <>
            <Form.Item
              name="api_key"
              label={t("connectors.apiKey", "API Key")}
              rules={secretFieldRules(secretRequired)}
              extra={
                configuredExtra(preview, "api_key_configured", t) ??
                (!hideFieldGuide && manualUrl ? (
                  <a href={manualUrl} target="_blank" rel="noreferrer">
                    {t("connectors.apiKeyDoc", "查看如何获取 API Key")}
                  </a>
                ) : undefined)
              }
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={
                  hasStoredCredentials
                    ? t("connectors.secretPlaceholder", "留空表示不修改")
                    : entry.kind === "tencent-ima"
                      ? t(
                          "connectors.imaApiKeyPlaceholder",
                          "从 IMA 配置页复制（仅展示一次）",
                        )
                      : t("connectors.apiKeyPlaceholder", "粘贴 API Key")
                }
              />
            </Form.Item>
            {entry.kind === "tencent-ima" && (
              <Form.Item
                name="client_id"
                label="Client ID"
                rules={[{ required: true }]}
              >
                <Input
                  placeholder={t(
                    "connectors.imaClientIdPlaceholder",
                    "从 IMA 配置页复制",
                  )}
                />
              </Form.Item>
            )}
            {entry.kind === "tencent-lexiang" && (
              <Form.Item
                name="client_id"
                label={t(
                  "connectors.lexiangCompanyFrom",
                  "企业标识 (company_from)",
                )}
                rules={[{ required: true }]}
              >
                <Input
                  placeholder={t(
                    "connectors.lexiangCompanyFromPlaceholder",
                    "从乐享凭证页复制",
                  )}
                />
              </Form.Item>
            )}
          </>
        )}

      {entry.auth_kind === "api_credentials" && (
        <>
          <Form.Item name="app_id" label="AppId" rules={[{ required: true }]}>
            <Input placeholder="企业 ID / AppId" />
          </Form.Item>
          <Form.Item name="sdk_id" label="SdkId" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="secret_key"
            label="Secret"
            rules={secretFieldRules(secretRequired)}
            extra={configuredExtra(preview, "secret_key_configured", t)}
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={
                hasStoredCredentials
                  ? t("connectors.secretPlaceholder", "留空表示不修改")
                  : undefined
              }
            />
          </Form.Item>
        </>
      )}
    </>
  );
}
