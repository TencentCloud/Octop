import { Form, Input, Select, type FormInstance } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { ConnectorCatalogEntry } from "@/api/modules/connectors";
import {
  MAIL_PROVIDERS,
  type mailProviderById,
} from "@/components/connectorDefs";
import {
  CONFIGURED_BADGE_CLASS,
  configuredExtra,
  secretFieldRules,
} from "./connectorConfigModel";

export function ConnectorOAuthMailFields({
  entry,
  form,
  showManual,
  setShowManual,
  hasOAuthPopup,
  manualUrl,
  preview,
  secretRequired,
  hasStoredCredentials,
  mailProvider,
  selectedMailProvider,
}: {
  entry: ConnectorCatalogEntry;
  form: FormInstance;
  showManual: boolean;
  setShowManual: (updater: (v: boolean) => boolean) => void;
  hasOAuthPopup: boolean;
  manualUrl: string | null | undefined;
  preview: Record<string, unknown> | undefined;
  secretRequired: boolean;
  hasStoredCredentials: boolean;
  mailProvider: string;
  selectedMailProvider: ReturnType<typeof mailProviderById>;
}) {
  const { t } = useTranslation();

  return (
    <>
      {entry.auth_kind === "oauth2" && (
        <>
          <Form.Item name="access_token" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="refresh_token" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="expires_at" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="oauth_client_id" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="oauth_client_secret" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="openid" hidden>
            <Input />
          </Form.Item>
          {preview?.oauth_configured && !showManual && (
            <div className={CONFIGURED_BADGE_CLASS}>
              {t("connectors.oauthConfigured", "已授权，可直接探测或保存")}
            </div>
          )}
          {entry.kind === "qcc" &&
            preview?.api_key_configured &&
            !showManual && (
              <div className={CONFIGURED_BADGE_CLASS}>
                {t(
                  "connectors.qccApiKeyConfigured",
                  "已配置 API Key，可直接探测或保存",
                )}
              </div>
            )}
          {entry.oauth_ready &&
            hasOAuthPopup &&
            !preview?.oauth_configured &&
            !(entry.kind === "qcc" && preview?.api_key_configured) && (
              <div
                style={{
                  fontSize: 13,
                  color: "var(--muted-foreground)",
                  marginBottom: 8,
                }}
              >
                {entry.kind === "qcc"
                  ? t(
                      "connectors.qccOauthHint",
                      "点击「一键授权」完成登录后将自动保存；也可打开授权页获取 API Key 后粘贴",
                    )
                  : t(
                      "connectors.oauthHint",
                      "点击「一键授权」完成登录后将自动保存；也可手动粘贴 Token",
                    )}
              </div>
            )}
          {entry.kind === "qcc" ? (
            <Form.Item
              name="api_key"
              label={t("connectors.qccApiKey", "API Key")}
              extra={configuredExtra(preview, "api_key_configured", t)}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={
                  preview?.api_key_configured
                    ? t("connectors.secretPlaceholder", "留空表示不修改")
                    : t("connectors.qccApiKeyPlaceholder", "粘贴企查查 API Key")
                }
              />
            </Form.Item>
          ) : (
            <>
              <div
                className="mt-2 cursor-pointer text-[13px] text-muted-foreground hover:text-muted-foreground"
                onClick={() => setShowManual((v: boolean) => !v)}
                role="button"
                tabIndex={0}
              >
                {showManual
                  ? t("connectors.hideManual", "收起手动输入")
                  : t("connectors.showManual", "手动粘贴 Token")}
              </div>
              {showManual && (
                <Form.Item
                  name="access_token_manual"
                  label={t("connectors.accessTokenManual", "Access Token")}
                  extra={
                    manualUrl ? (
                      <a href={manualUrl} target="_blank" rel="noreferrer">
                        {t("connectors.manualTokenDoc", "手动获取 Token 文档")}
                      </a>
                    ) : undefined
                  }
                >
                  <Input.Password
                    autoComplete="new-password"
                    onChange={(e) =>
                      form.setFieldValue("access_token", e.target.value)
                    }
                  />
                </Form.Item>
              )}
            </>
          )}
        </>
      )}

      {entry.auth_kind === "imap_app_password" && (
        <>
          <Form.Item
            name="mail_provider"
            label={t("connectors.mailProvider", "邮箱服务商")}
            initialValue="qq"
          >
            <Select
              options={MAIL_PROVIDERS.map((item) => ({
                value: item.id,
                label: t(`connectors.mailProviders.${item.id}`),
              }))}
            />
          </Form.Item>
          <Form.Item
            name="email"
            label={t("connectors.email", "邮箱地址")}
            rules={[{ required: true }]}
          >
            <Input placeholder={selectedMailProvider.emailPlaceholder} />
          </Form.Item>
          <Form.Item
            name="password"
            label={t("connectors.authCode", "授权码")}
            rules={secretFieldRules(secretRequired)}
            extra={
              configuredExtra(preview, "password_configured", t) ??
              (selectedMailProvider.guideUrl ? (
                <a
                  href={selectedMailProvider.guideUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("connectors.personalMailAuthGuide", "如何获取邮箱授权码")}
                </a>
              ) : undefined)
            }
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
          {mailProvider === "custom" && (
            <>
              <Form.Item
                name="imap_host"
                label={t("connectors.imapHost", "IMAP 服务器")}
                rules={[{ required: true }]}
              >
                <Input placeholder="imap.example.com" />
              </Form.Item>
              <Form.Item
                name="smtp_host"
                label={t("connectors.smtpHost", "SMTP 服务器")}
                rules={[{ required: true }]}
              >
                <Input placeholder="smtp.example.com" />
              </Form.Item>
            </>
          )}
        </>
      )}
    </>
  );
}
