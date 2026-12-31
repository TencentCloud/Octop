import { Form, Input, Select, Switch, Alert } from "@octop/ui";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "@/components/ResourceVisibilityFields";
import { TextAssistBar } from "@/components/TextAssistBar";
import { CALDAV_PROVIDERS } from "./caldavProviders";
import { isDifyMcpServerUrl } from "./guidedConnectorUtils";
import {
  FORM_OPTIONS_CLASS,
  FORM_OPTION_COPY_CLASS,
  FORM_OPTION_COPY_NONE_CLASS,
  FORM_OPTION_HINT_CLASS,
  FORM_OPTION_ROW_CLASS,
  FORM_OPTION_ROW_VISIBILITY_CLASS,
  SWITCH_LABEL_CLASS,
} from "./connectorStyles";
import {
  authCodeGuideLabel,
  configuredExtra,
  secretFieldRules,
} from "./connectorConfigModel";
import { ConnectorPlatformAuthFields } from "./ConnectorPlatformAuthFields";
import { ConnectorOAuthMailFields } from "./ConnectorOAuthMailFields";
import { useTranslation } from "react-i18next";

export function ConnectorConfigFields<M extends Record<string, any>>({
  model,
}: {
  model: M;
}) {
  const { t } = useTranslation();
  const {
    entry,
    form,
    showManual,
    setShowManual,
    feishuUserAuth,
    feishuUserAuthBusy,
    feishuUserReady,
    feishuAuthNeedsReauth,
    feishuRefreshExpiresAt,
    connectorVisibility,
    setConnectorVisibility,
    connectorGroupIds,
    setConnectorGroupIds,
    hasStoredCredentials,
    mailProvider,
    defaultOpen,
    selectedMailProvider,
    caldavProvider,
    applyCaldavProvider,
    openUrl,
    hasOAuthPopup,
    manualUrl,
    preview,
    secretRequired,
    hideFieldGuide,
    handleFeishuUserAuthStart,
    handleFeishuUserAuthComplete,
  } = model;
  return (
    <>
      <div className="mb-3 text-[13px] font-semibold text-foreground">
        {t("connectors.configSection", "连接配置")}
      </div>
      <Form.Item
        name="display_name"
        label={t("connectors.displayName", "显示名称")}
        rules={[{ required: true }]}
      >
        <Input placeholder={entry.name} />
      </Form.Item>
      <Form.Item
        name="description"
        label={t("connectors.description", "描述")}
        rules={[{ required: true }]}
        className="mb-1!"
      >
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 5 }}
          placeholder={entry.description}
        />
      </Form.Item>
      <TextAssistBar
        kind="connector.description"
        getName={() =>
          String(form.getFieldValue("display_name") ?? entry.name ?? "")
        }
        getText={() => String(form.getFieldValue("description") ?? "")}
        onApply={(text) =>
          form.setFieldsValue({ description: text.slice(0, 500) })
        }
      />

      {entry.kind === "caldav" && (
        <Form.Item
          name="caldav_provider"
          label={t("connectors.caldavProvider", "日历服务商")}
          initialValue="custom"
          extra={
            <>
              {t(`connectors.caldavProviderHints.${caldavProvider.id}`)}
              {caldavProvider.id !== "custom" && (
                <>
                  {" "}
                  <a
                    href={t(
                      `connectors.caldavProviderGuides.${caldavProvider.id}`,
                    )}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("connectors.caldavOfficialGuide", "查看官方文档")}
                  </a>
                </>
              )}
            </>
          }
        >
          <Select
            options={CALDAV_PROVIDERS.map((item) => ({
              value: item.id,
              label: t(`connectors.caldavProviders.${item.id}`),
            }))}
            onChange={applyCaldavProvider}
          />
        </Form.Item>
      )}

      {entry.auth_kind === "custom_fields" &&
        (entry.credential_fields ?? []).map((field: any) => {
          const isSecret = field.secret || field.field_type === "password";
          const isCaldavUrl = entry.kind === "caldav" && field.key === "url";
          let help = field.help;
          let placeholder = field.placeholder ?? undefined;
          if (isCaldavUrl && caldavProvider.id === "nextcloud") {
            help = t("connectors.caldavUrlNextcloudHelp");
            placeholder = "https://cloud.example.com/remote.php/dav";
          } else if (isCaldavUrl && caldavProvider.url) {
            help = t("connectors.caldavUrlPresetHelp");
          }
          const input = isSecret ? (
            <Input.Password
              autoComplete="new-password"
              data-1p-ignore="true"
              data-lpignore="true"
              placeholder={
                hasStoredCredentials && field.secret
                  ? t("connectors.secretPlaceholder", "留空表示不修改")
                  : (field.placeholder ?? undefined)
              }
            />
          ) : (
            <Input
              type={
                field.field_type === "url" && entry.kind !== "caldav"
                  ? "url"
                  : "text"
              }
              autoComplete="off"
              data-1p-ignore="true"
              data-lpignore="true"
              placeholder={placeholder}
            />
          );
          return (
            <Form.Item
              key={field.key}
              name={field.key}
              label={field.label}
              rules={[
                ...(isSecret
                  ? secretFieldRules(field.required && secretRequired)
                  : [{ required: field.required }]),
                ...(entry.kind === "dify" && field.key === "mcp_url"
                  ? [
                      {
                        validator: (_: unknown, value: unknown) =>
                          !value || isDifyMcpServerUrl(String(value))
                            ? Promise.resolve()
                            : Promise.reject(
                                new Error(
                                  t(
                                    "connectors.difyMcpUrlInvalid",
                                    "请粘贴 Dify 访问点提供的完整 MCP Server URL",
                                  ),
                                ),
                              ),
                      },
                    ]
                  : []),
              ]}
              extra={
                configuredExtra(preview, `${field.key}_configured`, t) ?? help
              }
            >
              {input}
            </Form.Item>
          );
        })}

      {entry.auth_kind === "personal_token" && (
        <Form.Item
          name="token"
          label={t("connectors.token", "访问 Token")}
          rules={secretFieldRules(secretRequired)}
          extra={
            configuredExtra(preview, "token_configured", t) ??
            (!hideFieldGuide && manualUrl ? (
              <a href={manualUrl} target="_blank" rel="noreferrer">
                {t("connectors.getTokenAt", "前往获取 Token")}
              </a>
            ) : !hideFieldGuide ? (
              <a href={entry.doc_url} target="_blank" rel="noreferrer">
                {t("connectors.getToken", "获取 Token")}
              </a>
            ) : undefined)
          }
        >
          <Input.Password
            autoComplete="new-password"
            placeholder={hasStoredCredentials ? "••••••••" : undefined}
          />
        </Form.Item>
      )}

      {entry.auth_kind === "auth_code" && (
        <>
          <Form.Item
            name="auth_code"
            label={t("connectors.authCode", "授权码")}
            rules={secretFieldRules(secretRequired)}
            extra={
              configuredExtra(preview, "auth_configured", t) ??
              (!hideFieldGuide && entry.manual_url ? (
                <a href={entry.manual_url} target="_blank" rel="noreferrer">
                  {authCodeGuideLabel(entry.kind, t)}
                </a>
              ) : !hideFieldGuide && manualUrl ? (
                <a href={manualUrl} target="_blank" rel="noreferrer">
                  {authCodeGuideLabel(entry.kind, t)}
                </a>
              ) : undefined)
            }
          >
            <Input.Password
              autoComplete="new-password"
              placeholder={
                hasStoredCredentials
                  ? t("connectors.secretPlaceholder", "留空表示不修改")
                  : t("connectors.authCodePlaceholder", "粘贴授权码")
              }
            />
          </Form.Item>
        </>
      )}

      <ConnectorPlatformAuthFields
        entry={entry}
        preview={preview}
        secretRequired={secretRequired}
        hasStoredCredentials={hasStoredCredentials}
        hideFieldGuide={hideFieldGuide}
        manualUrl={manualUrl}
        feishuUserAuth={feishuUserAuth}
        feishuUserAuthBusy={feishuUserAuthBusy}
        feishuUserReady={feishuUserReady}
        feishuAuthNeedsReauth={feishuAuthNeedsReauth}
        feishuRefreshExpiresAt={feishuRefreshExpiresAt}
        openUrl={openUrl}
        handleFeishuUserAuthStart={handleFeishuUserAuthStart}
        handleFeishuUserAuthComplete={handleFeishuUserAuthComplete}
      />

      <ConnectorOAuthMailFields
        entry={entry}
        form={form}
        showManual={showManual}
        setShowManual={setShowManual}
        hasOAuthPopup={hasOAuthPopup}
        manualUrl={manualUrl}
        preview={preview}
        secretRequired={secretRequired}
        hasStoredCredentials={hasStoredCredentials}
        mailProvider={mailProvider}
        selectedMailProvider={selectedMailProvider}
      />

      <div className={FORM_OPTIONS_CLASS}>
        <div className={FORM_OPTION_ROW_CLASS}>
          <div className={FORM_OPTION_COPY_CLASS}>
            <span className={SWITCH_LABEL_CLASS}>
              {t("connectors.defaultEnabled", "是否默认开启")}
            </span>
            <span className={FORM_OPTION_HINT_CLASS}>
              {t(
                "connectors.defaultOpenHint",
                "关闭时需在对话中手动勾选才会注入工具。",
              )}
            </span>
          </div>
          <Form.Item name="default_open" valuePropName="checked" noStyle>
            <Switch size="small" />
          </Form.Item>
        </div>
        <ResourceVisibilityGate allowOwner visibility={connectorVisibility}>
          <div className={FORM_OPTION_ROW_VISIBILITY_CLASS}>
            <div className={FORM_OPTION_COPY_NONE_CLASS}>
              <span className={SWITCH_LABEL_CLASS}>
                {t("resourceVisibility.label")}
              </span>
              <span className={FORM_OPTION_HINT_CLASS}>
                {t("connectors.visibilityHint")}
              </span>
            </div>
            <ResourceVisibilityFields
              allowOwner
              visibility={connectorVisibility}
              groupIds={connectorGroupIds}
              onChange={(next) => {
                setConnectorVisibility(next.visibility);
                setConnectorGroupIds(
                  next.visibility === "groups" ? next.groupIds : [],
                );
              }}
            />
          </div>
        </ResourceVisibilityGate>
      </div>
      {defaultOpen ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12, marginBottom: 0 }}
          message={t(
            "connectors.defaultOpenWarning",
            "开启后默认会在 Dashboard、IM 与 Cron（未特殊选连接器时）携带该工具（额外消耗 token）。Dashboard 可关本轮；Cron 若显式选择连接器则以选择为准。",
          )}
        />
      ) : null}
    </>
  );
}
