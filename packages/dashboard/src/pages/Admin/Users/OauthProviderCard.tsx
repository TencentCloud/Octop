import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Form, Input, Select, Spin, Switch, Tag } from "@/ui";
import { FlaskConical, Lock, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  ssoApi,
  type OauthAppConfig,
  type OauthAppConfigPut,
} from "../../../api/modules/sso";
import { apiErrorMessage } from "../../../utils/apiError";
import { copyText } from "../../../utils/copyText";
import SsoAppProviderShell from "./SsoAppProviderShell";
import SsoProviderCard from "./SsoProviderCard";
import type { OauthProviderDef } from "./oauthProviders";
import {
  SSO_DIRTY_HINT_CLASS,
  SSO_ENABLE_SWITCH_CLASS,
  SSO_FIELD_GRID_CLASS,
  SSO_FOOTER_ACTIONS_CLASS,
  SSO_FOOTER_CLASS,
  SSO_FOOTER_META_CLASS,
  SSO_FORM_CLASS,
  SSO_SECRET_LABEL_CLASS,
  SSO_SECRET_TAG_CLASS,
  SSO_SECTION_CLASS,
  SSO_SECTION_HEADER_CLASS,
  SSO_SECTION_HINT_CLASS,
  SSO_SECTION_TITLE_CLASS,
  SSO_STANDALONE_CLASS,
  SSO_STATUS_DOT_OFF_CLASS,
  SSO_STATUS_DOT_ON_CLASS,
  SSO_STATUS_TAG_OFF_CLASS,
  SSO_STATUS_TAG_ON_CLASS,
  SSO_TEST_HINT_CLASS,
} from "./userStyles";

const COMING_SOON_BODY_CLASS =
  "m-0 px-0.5 pt-1 pb-2 text-[13px] leading-normal text-muted-foreground";

interface OauthFormValues {
  enabled: boolean;
  display_name: string;
  client_id: string;
  client_secret?: string;
  region?: "feishu" | "lark";
  agent_id?: string;
}

interface OauthProviderCardProps {
  provider: OauthProviderDef;
  /** Full-page tab: no Collapse wrapper. */
  standalone?: boolean;
}

/** Shared admin card for one App ID / Secret OAuth provider. */
export default function OauthProviderCard({
  provider,
  standalone = false,
}: OauthProviderCardProps) {
  const { t } = useTranslation();

  if (!provider.available) {
    if (standalone) {
      return (
        <div className={SSO_STANDALONE_CLASS}>
          <p className={COMING_SOON_BODY_CLASS}>
            {t("adminSso.oauthComingSoonHint", {
              name: t(provider.defaultNameKey),
            })}
          </p>
        </div>
      );
    }
    return (
      <SsoProviderCard
        kind={t("adminSso.oauthKind")}
        title={t(provider.titleKey)}
        description={t(provider.descKey)}
        extra={
          <Tag className={SSO_STATUS_TAG_OFF_CLASS}>
            <span className={SSO_STATUS_DOT_OFF_CLASS} />
            {t("adminSso.oauthComingSoon")}
          </Tag>
        }
      >
        <p className={COMING_SOON_BODY_CLASS}>
          {t("adminSso.oauthComingSoonHint", {
            name: t(provider.defaultNameKey),
          })}
        </p>
      </SsoProviderCard>
    );
  }

  return <OauthProviderCardLive provider={provider} standalone={standalone} />;
}

function OauthProviderCardLive({
  provider,
  standalone,
}: OauthProviderCardProps) {
  const { t } = useTranslation();
  const [form] = Form.useForm<OauthFormValues>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean } | null>(null);
  const [toggling, setToggling] = useState(false);
  const [redirectUri, setRedirectUri] = useState("");
  const [hasClientSecret, setHasClientSecret] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const hydratingRef = useRef(false);
  const enabled = Form.useWatch("enabled", form) ?? false;
  const displayName = Form.useWatch("display_name", form) ?? "";
  const clientId = Form.useWatch("client_id", form) ?? "";
  const agentId = Form.useWatch("agent_id", form) ?? "";

  const applyConfig = useCallback(
    (config: OauthAppConfig) => {
      hydratingRef.current = true;
      form.setFieldsValue({
        enabled: config.enabled,
        display_name: config.display_name.trim() || t(provider.defaultNameKey),
        client_id: config.client_id,
        client_secret: undefined,
        region: config.extra?.region === "lark" ? "lark" : "feishu",
        agent_id:
          typeof config.extra?.agent_id === "string"
            ? config.extra.agent_id
            : "",
      });
      setRedirectUri(config.redirect_uri ?? "");
      setHasClientSecret(config.has_client_secret);
      setDirty(false);
      setTestResult(null);
      queueMicrotask(() => {
        hydratingRef.current = false;
      });
    },
    [form, provider.defaultNameKey, t],
  );

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      applyConfig(await ssoApi.getOauthProvider(provider.kind));
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.loadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [applyConfig, provider.kind, t]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const saveConfig = async (values: OauthFormValues) => {
    setSaving(true);
    try {
      const body: OauthAppConfigPut = {
        enabled: values.enabled,
        display_name: values.display_name.trim(),
        client_id: values.client_id.trim(),
        client_secret: values.client_secret?.trim() || undefined,
      };
      if (provider.hasRegion) {
        body.extra = { region: values.region === "lark" ? "lark" : "feishu" };
      }
      if (provider.hasAgentId) {
        body.extra = {
          ...body.extra,
          agent_id: values.agent_id?.trim() || "",
        };
      }
      applyConfig(await ssoApi.putOauthProvider(provider.kind, body));
      message.success(
        t("adminSso.oauthSaved", { name: t(provider.defaultNameKey) }),
      );
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.saveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (next: boolean) => {
    const previous = !next;
    const name = displayName.trim() || t(provider.defaultNameKey);
    setToggling(true);
    try {
      await ssoApi.putOauthProvider(provider.kind, { enabled: next });
      message.success(
        next
          ? t("adminSso.statusEnabled", { name })
          : t("adminSso.statusDisabled"),
      );
    } catch (error) {
      hydratingRef.current = true;
      form.setFieldsValue({ enabled: previous });
      queueMicrotask(() => {
        hydratingRef.current = false;
      });
      message.error(apiErrorMessage(error, t("adminSso.saveFailed"), t));
    } finally {
      setToggling(false);
    }
  };

  const testConnection = async () => {
    if (dirty) {
      message.warning(t("adminSso.testNeedsSave"));
      return;
    }
    setTesting(true);
    try {
      const result = await ssoApi.testOauthProvider(provider.kind);
      setTestResult({ ok: result.ok });
      const detail =
        result.detail ||
        (result.ok
          ? t("adminSso.oauthTestSuccess", {
              name: t(provider.defaultNameKey),
            })
          : t("adminSso.oauthTestFailed", {
              name: t(provider.defaultNameKey),
            }));
      if (result.ok) message.success(detail);
      else message.error(detail);
    } catch (error) {
      setTestResult({ ok: false });
      message.error(
        apiErrorMessage(
          error,
          t("adminSso.oauthTestFailed", { name: t(provider.defaultNameKey) }),
          t,
        ),
      );
    } finally {
      setTesting(false);
    }
  };

  const copyRedirectUri = async () => {
    if (!redirectUri) return;
    const ok = await copyText(redirectUri);
    if (ok) {
      message.success(t("adminSso.copySuccess"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      message.error(t("adminSso.copyFailed"));
    }
  };

  const callbackDomain = (() => {
    if (!provider.showCallbackDomain || !redirectUri) return "";
    try {
      return new URL(redirectUri).hostname;
    } catch {
      return "";
    }
  })();

  const copyCallbackDomain = async () => {
    if (!callbackDomain) return;
    const ok = await copyText(callbackDomain);
    if (ok) {
      message.success(t("adminSso.copyDomainSuccess"));
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 2000);
    } else {
      message.error(t("adminSso.copyFailed"));
    }
  };

  const previewName = displayName.trim() || t(provider.defaultNameKey);

  const guideStep = (() => {
    const credentialsReady =
      Boolean(clientId.trim()) &&
      (!provider.hasAgentId || Boolean(String(agentId).trim()));
    if (!credentialsReady) return 0;
    if (!redirectUri) return 1;
    if (dirty) return 2;
    if (!testResult?.ok) return 3;
    if (!enabled) return 4;
    return 5;
  })();

  const extraFields: ReactNode = (
    <>
      {provider.hasRegion ? (
        <Form.Item name="region" label={t("adminSso.feishuRegion")}>
          <Select
            options={[
              {
                value: "feishu",
                label: t("adminSso.feishuRegionFeishu"),
              },
              { value: "lark", label: t("adminSso.feishuRegionLark") },
            ]}
          />
        </Form.Item>
      ) : null}
      {provider.hasAgentId ? (
        <Form.Item
          name="agent_id"
          label={t("adminSso.wecomAgentId")}
          rules={[
            { required: true, message: t("adminSso.wecomAgentIdRequired") },
          ]}
        >
          <Input autoComplete="off" />
        </Form.Item>
      ) : null}
    </>
  );

  return (
    <Spin spinning={loading}>
      <Form<OauthFormValues>
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={(values) => void saveConfig(values)}
        onValuesChange={(changed) => {
          if (hydratingRef.current) return;
          const keys = Object.keys(changed);
          if (keys.length === 1 && keys[0] === "enabled") return;
          setDirty(true);
          setTestResult(null);
        }}
        initialValues={{
          enabled: false,
          region: provider.hasRegion ? "feishu" : undefined,
        }}
        className={SSO_FORM_CLASS}
      >
        <SsoAppProviderShell
          kind={t("adminSso.oauthKind")}
          title={t(provider.titleKey)}
          description={t(provider.descKey)}
          standalone={standalone}
          statusLabel={
            <Tag
              className={
                enabled ? SSO_STATUS_TAG_ON_CLASS : SSO_STATUS_TAG_OFF_CLASS
              }
            >
              <span
                className={
                  enabled ? SSO_STATUS_DOT_ON_CLASS : SSO_STATUS_DOT_OFF_CLASS
                }
              />
              {enabled
                ? t("adminSso.statusEnabled", { name: previewName })
                : t("adminSso.statusDisabled")}
            </Tag>
          }
          enableSwitch={
            <Form.Item
              name="enabled"
              valuePropName="checked"
              className={SSO_ENABLE_SWITCH_CLASS}
            >
              <Switch
                aria-label={t(provider.enabledAriaKey)}
                loading={toggling}
                disabled={loading || saving || toggling}
                onChange={(checked) => void toggleEnabled(checked)}
              />
            </Form.Item>
          }
          redirectUri={redirectUri}
          redirectHint={t(
            provider.redirectHintKey ?? "adminSso.oauthRedirectHint",
            {
              name: t(provider.defaultNameKey),
            },
          )}
          redirectDocs={t(
            provider.redirectDocsKey ?? "adminSso.oauthRedirectDocs",
          )}
          callbackDomain={callbackDomain || undefined}
          callbackDomainHint={
            provider.showCallbackDomain
              ? t("adminSso.wecomCallbackDomainHint")
              : undefined
          }
          copied={copied}
          copiedDomain={copiedDomain}
          onCopyRedirect={() => void copyRedirectUri()}
          onCopyDomain={
            provider.showCallbackDomain
              ? () => void copyCallbackDomain()
              : undefined
          }
          guideStep={guideStep}
          enabled={enabled}
          previewName={previewName}
        >
          <section className={SSO_SECTION_CLASS}>
            <div className={SSO_SECTION_HEADER_CLASS}>
              <h4 className={SSO_SECTION_TITLE_CLASS}>
                {t("adminSso.sectionProvider")}
              </h4>
              <p className={SSO_SECTION_HINT_CLASS}>
                {t("adminSso.oauthSectionProviderHint")}
              </p>
            </div>
            <Form.Item
              name="display_name"
              label={t("adminSso.displayName")}
              rules={[
                {
                  required: true,
                  message: t("adminSso.displayNameRequired"),
                },
              ]}
            >
              <Input placeholder={t("adminSso.displayNamePlaceholder")} />
            </Form.Item>
          </section>

          <section className={SSO_SECTION_CLASS}>
            <div className={SSO_SECTION_HEADER_CLASS}>
              <h4 className={SSO_SECTION_TITLE_CLASS}>
                {t("adminSso.oauthSectionCredentials")}
              </h4>
              <p className={SSO_SECTION_HINT_CLASS}>
                {t("adminSso.oauthSectionCredentialsHint")}
              </p>
            </div>
            <div className={SSO_FIELD_GRID_CLASS}>
              <Form.Item
                name="client_id"
                label={t(provider.clientIdKey ?? "adminSso.oauthAppId")}
                rules={[
                  { required: true, message: t("adminSso.clientIdRequired") },
                ]}
              >
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item
                name="client_secret"
                label={
                  <span className={SSO_SECRET_LABEL_CLASS}>
                    {t(provider.clientSecretKey ?? "adminSso.oauthAppSecret")}
                    {hasClientSecret && (
                      <Tag className={SSO_SECRET_TAG_CLASS}>
                        <Lock size={11} />
                        {t("adminSso.clientSecretConfiguredTag")}
                      </Tag>
                    )}
                  </span>
                }
                extra={
                  hasClientSecret
                    ? t("adminSso.clientSecretConfigured")
                    : t("adminSso.oauthClientSecretHint")
                }
              >
                <Input.Password
                  autoComplete="new-password"
                  placeholder={
                    hasClientSecret
                      ? t("adminSso.clientSecretPlaceholder")
                      : undefined
                  }
                />
              </Form.Item>
            </div>
            {extraFields}
          </section>

          <div className={SSO_FOOTER_CLASS}>
            <div className={SSO_FOOTER_ACTIONS_CLASS}>
              <Button
                type="primary"
                htmlType="submit"
                icon={<Save size={15} />}
                loading={saving}
              >
                {t("adminSso.save")}
              </Button>
              <Button
                icon={<FlaskConical size={15} />}
                loading={testing}
                disabled={dirty}
                onClick={() => void testConnection()}
              >
                {t("adminSso.testConnection")}
              </Button>
              {dirty && (
                <Button
                  type="link"
                  onClick={() => void loadConfig()}
                  disabled={saving || loading}
                >
                  {t("adminSso.discard")}
                </Button>
              )}
            </div>
            <div className={SSO_FOOTER_META_CLASS}>
              {dirty ? (
                <span className={SSO_DIRTY_HINT_CLASS}>
                  {t("adminSso.unsavedChanges")}
                </span>
              ) : (
                <span className={SSO_TEST_HINT_CLASS}>
                  {t("adminSso.oauthTestHint")}
                </span>
              )}
            </div>
          </div>
        </SsoAppProviderShell>
      </Form>
    </Spin>
  );
}
