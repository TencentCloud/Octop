import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  Alert,
  Button,
  Collapse,
  Form,
  Input,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  cn,
} from "@octop/ui";
import {
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Lock,
  Save,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { ssoApi, type OidcConfig, type OidcConfigPut } from "@/api/modules/sso";
import { apiErrorMessage } from "@/utils/apiError";
import { copyText } from "@/utils/copyText";
import {
  SSO_ADVANCED_CLASS,
  SSO_ALERT_CLASS,
  SSO_ASIDE_CARD_CLASS,
  SSO_ASIDE_CLASS,
  SSO_ASIDE_TITLE_CLASS,
  SSO_DIRTY_HINT_CLASS,
  SSO_ENABLE_SWITCH_CLASS,
  SSO_FIELD_GRID_CLASS,
  SSO_FOOTER_ACTIONS_CLASS,
  SSO_FOOTER_CLASS,
  SSO_FOOTER_META_CLASS,
  SSO_SCROLL_FORM_CLASS as SSO_FORM_CLASS,
  SSO_GUIDE_CLASS,
  SSO_GUIDE_CURRENT_CLASS,
  SSO_GUIDE_DONE_CLASS,
  SSO_GUIDE_INDEX_CLASS,
  SSO_GUIDE_ITEM_CLASS,
  SSO_GUIDE_LIST_CLASS,
  SSO_KIND_BADGE_CLASS,
  SSO_LAYOUT_CLASS,
  SSO_PREVIEW_BTN_CLASS,
  SSO_PREVIEW_BTN_MUTED_CLASS,
  SSO_PREVIEW_HINT_CLASS,
  SSO_SCROLL_PROVIDERS_CLASS as SSO_PROVIDERS_CLASS,
  SSO_REDIRECT_CARD_CLASS,
  SSO_REDIRECT_DOCS_CLASS,
  SSO_REDIRECT_HEADER_CLASS,
  SSO_REDIRECT_INPUT_CLASS,
  SSO_REDIRECT_ROW_CLASS,
  SSO_SECRET_LABEL_CLASS,
  SSO_SECRET_TAG_CLASS,
  SSO_SECTION_CLASS,
  SSO_SECTION_HEADER_CLASS,
  SSO_SECTION_HINT_CLASS,
  SSO_SECTION_TITLE_CLASS,
  SSO_SCROLL_STANDALONE_CLASS as SSO_STANDALONE_CLASS,
  SSO_STANDALONE_META_CLASS,
  SSO_STANDALONE_TOOLBAR_CLASS,
  SSO_STATUS_DOT_OFF_CLASS,
  SSO_STATUS_DOT_ON_CLASS,
  SSO_STATUS_TAG_OFF_CLASS,
  SSO_STATUS_TAG_ON_CLASS,
  SSO_TEST_HINT_CLASS,
} from "./userStyles";

const PRESET_CHIP_CLASS =
  "inline-flex h-7 cursor-pointer items-center rounded-full border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-[border-color,background,color] duration-150 hover:border-border hover:text-foreground";
const PRESET_CHIP_ACTIVE_CLASS = "border-primary/45 bg-primary/10 text-primary";

interface SsoFormValues {
  enabled: boolean;
  display_name: string;
  issuer: string;
  client_id: string;
  client_secret?: string;
  scopes: string[];
  dashboard_origin?: string;
}

type TestResult = { ok: boolean; detail: string } | null;

type IdpPresetId = "azure" | "google" | "keycloak" | "okta";

interface IdpPreset {
  id: IdpPresetId;
  labelKey: string;
  displayName: string;
  scopes: string[];
  issuerPlaceholder: string;
}

const IDP_PRESETS: IdpPreset[] = [
  {
    id: "azure",
    labelKey: "adminSso.presetAzure",
    displayName: "Microsoft",
    scopes: ["openid", "profile", "email"],
    issuerPlaceholder: "https://login.microsoftonline.com/{tenant}/v2.0",
  },
  {
    id: "google",
    labelKey: "adminSso.presetGoogle",
    displayName: "Google",
    scopes: ["openid", "profile", "email"],
    issuerPlaceholder: "https://accounts.google.com",
  },
  {
    id: "keycloak",
    labelKey: "adminSso.presetKeycloak",
    displayName: "Keycloak",
    scopes: ["openid", "profile", "email"],
    issuerPlaceholder: "https://keycloak.example.com/realms/{realm}",
  },
  {
    id: "okta",
    labelKey: "adminSso.presetOkta",
    displayName: "Okta",
    scopes: ["openid", "profile", "email"],
    issuerPlaceholder: "https://{domain}.okta.com",
  },
];

const SCOPE_OPTIONS = ["openid", "profile", "email", "offline_access"].map(
  (value) => ({
    value,
    label: value,
  }),
);

const GUIDE_STEPS = [
  "adminSso.guideStep1",
  "adminSso.guideStep2",
  "adminSso.guideStep3",
  "adminSso.guideStep4",
  "adminSso.guideStep5",
] as const;

function configToFormValues(config: OidcConfig): SsoFormValues {
  return {
    enabled: config.enabled,
    display_name: config.display_name,
    issuer: config.issuer,
    client_id: config.client_id,
    scopes: config.scopes
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean),
    dashboard_origin: config.dashboard_origin ?? "",
  };
}

function normalizeIssuer(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

export default function SsoPanel() {
  const { t } = useTranslation();
  const [form] = Form.useForm<SsoFormValues>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [redirectUri, setRedirectUri] = useState("");
  const [hasClientSecret, setHasClientSecret] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);
  const [issuerPlaceholder, setIssuerPlaceholder] = useState(
    "https://identity.example.com",
  );
  const [activePreset, setActivePreset] = useState<IdpPresetId | null>(null);
  const hydratingRef = useRef(false);

  const enabled = Form.useWatch("enabled", form) ?? false;
  const displayName = Form.useWatch("display_name", form) ?? "";
  const issuer = Form.useWatch("issuer", form) ?? "";
  const clientId = Form.useWatch("client_id", form) ?? "";

  const applyConfig = useCallback(
    (config: OidcConfig) => {
      hydratingRef.current = true;
      form.setFieldsValue(configToFormValues(config));
      form.setFieldValue("client_secret", undefined);
      setRedirectUri(config.redirect_uri ?? "");
      setHasClientSecret(config.has_client_secret);
      setDirty(false);
      setTestResult(null);
      setActivePreset(null);
      queueMicrotask(() => {
        hydratingRef.current = false;
      });
    },
    [form],
  );

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const config = await ssoApi.getOidcConfig();
      applyConfig(config);
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.loadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [applyConfig, t]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const config = await ssoApi.getOidcConfig();
        if (cancelled) return;
        applyConfig(config);
      } catch (error) {
        if (cancelled) return;
        message.error(apiErrorMessage(error, t("adminSso.loadFailed"), t));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount-only load; reload goes through loadConfig().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveConfig = async (values: SsoFormValues) => {
    setSaving(true);
    try {
      const body: OidcConfigPut = {
        enabled: values.enabled,
        display_name: values.display_name.trim(),
        issuer: normalizeIssuer(values.issuer),
        client_id: values.client_id.trim(),
        client_secret: values.client_secret?.trim() || undefined,
        scopes: values.scopes.join(" "),
        dashboard_origin: values.dashboard_origin?.trim() || null,
      };
      const saved = await ssoApi.putOidcConfig(body);
      applyConfig(saved);
      message.success(t("adminSso.saved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.saveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (next: boolean) => {
    const previous = !next;
    const name = displayName.trim() || t("adminSso.statusUnnamed");
    setToggling(true);
    try {
      await ssoApi.putOidcConfig({ enabled: next });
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
    setTestResult(null);
    try {
      const result = await ssoApi.testOidcConfig();
      const detail =
        result.detail ||
        (result.ok ? t("adminSso.testSuccess") : t("adminSso.testFailed"));
      setTestResult({ ok: result.ok, detail });
      if (result.ok) message.success(detail);
      else message.error(detail);
    } catch (error) {
      const detail = apiErrorMessage(error, t("adminSso.testFailed"), t);
      setTestResult({ ok: false, detail });
      message.error(detail);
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

  const applyPreset = (preset: IdpPreset) => {
    form.setFieldsValue({
      display_name: preset.displayName,
      scopes: preset.scopes,
    });
    setIssuerPlaceholder(preset.issuerPlaceholder);
    setActivePreset(preset.id);
    setDirty(true);
    setTestResult(null);
  };

  const guideStep = (() => {
    if (!issuer.trim() || !clientId.trim()) return 0;
    if (!redirectUri) return 1;
    if (dirty) return 2;
    if (!testResult?.ok) return 3;
    if (!enabled) return 4;
    return 5;
  })();

  const statusLabel = enabled
    ? t("adminSso.statusEnabled", {
        name: displayName.trim() || t("adminSso.statusUnnamed"),
      })
    : t("adminSso.statusDisabled");

  return (
    <div className={SSO_PROVIDERS_CLASS}>
      <Spin
        spinning={loading}
        className="flex min-h-0 flex-1 flex-col max-md:block [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col max-md:[&>div]:block"
      >
        <Form<SsoFormValues>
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
            scopes: ["openid", "profile", "email"],
          }}
          className={SSO_FORM_CLASS}
        >
          <div className={SSO_STANDALONE_CLASS}>
            <div className={SSO_STANDALONE_TOOLBAR_CLASS}>
              <div className={SSO_STANDALONE_META_CLASS}>
                <span className={SSO_KIND_BADGE_CLASS}>
                  {t("adminSso.oidcKind")}
                </span>
                <Tag
                  className={
                    enabled ? SSO_STATUS_TAG_ON_CLASS : SSO_STATUS_TAG_OFF_CLASS
                  }
                >
                  <span
                    className={
                      enabled
                        ? SSO_STATUS_DOT_ON_CLASS
                        : SSO_STATUS_DOT_OFF_CLASS
                    }
                  />
                  {statusLabel}
                </Tag>
              </div>
              <Form.Item
                name="enabled"
                valuePropName="checked"
                className={SSO_ENABLE_SWITCH_CLASS}
              >
                <Switch
                  aria-label={t("adminSso.oidcEnabled")}
                  loading={toggling}
                  disabled={loading || saving || toggling}
                  onChange={(checked) => void toggleEnabled(checked)}
                />
              </Form.Item>
            </div>
            <div className="flex min-h-0 flex-1 flex-col max-md:block">
              <div className="min-h-0 flex-1 overflow-y-auto pr-2 scrollbar-gutter-stable max-md:flex-none max-md:overflow-visible max-md:pr-0 max-md:scrollbar-gutter-auto">
                <div className={SSO_LAYOUT_CLASS}>
                  <aside className={SSO_ASIDE_CLASS}>
                    <div className={SSO_GUIDE_CLASS}>
                      <div className={SSO_ASIDE_TITLE_CLASS}>
                        {t("adminSso.guideTitle")}
                      </div>
                      <ol className={SSO_GUIDE_LIST_CLASS}>
                        {GUIDE_STEPS.map((key, index) => {
                          const done = guideStep > index;
                          const current = guideStep === index;
                          return (
                            <li
                              key={key}
                              data-guide-state={
                                done ? "done" : current ? "current" : undefined
                              }
                              className={cn(
                                SSO_GUIDE_ITEM_CLASS,
                                done && SSO_GUIDE_DONE_CLASS,
                                current && SSO_GUIDE_CURRENT_CLASS,
                              )}
                            >
                              <span
                                className={SSO_GUIDE_INDEX_CLASS}
                                aria-hidden
                              >
                                {done ? <Check size={12} /> : index + 1}
                              </span>
                              <span>{t(key)}</span>
                            </li>
                          );
                        })}
                      </ol>
                    </div>

                    <div className={SSO_ASIDE_CARD_CLASS}>
                      <div className={SSO_ASIDE_TITLE_CLASS}>
                        {t("adminSso.loginPreview")}
                      </div>
                      <div
                        className={cn(
                          SSO_PREVIEW_BTN_CLASS,
                          !enabled && SSO_PREVIEW_BTN_MUTED_CLASS,
                        )}
                      >
                        {t("login.oidcWith", {
                          name:
                            displayName.trim() || t("adminSso.statusUnnamed"),
                        })}
                      </div>
                      {!enabled && (
                        <p className={SSO_PREVIEW_HINT_CLASS}>
                          {t("adminSso.loginPreviewDisabled")}
                        </p>
                      )}
                    </div>

                    <section className={SSO_REDIRECT_CARD_CLASS}>
                      <div className={SSO_REDIRECT_HEADER_CLASS}>
                        <h4 className={SSO_SECTION_TITLE_CLASS}>
                          {t("adminSso.redirectUri")}
                        </h4>
                        <p className={SSO_SECTION_HINT_CLASS}>
                          {t("adminSso.redirectUriHint")}
                        </p>
                      </div>
                      <Space.Compact className={SSO_REDIRECT_ROW_CLASS}>
                        <Tooltip title={redirectUri || undefined}>
                          <Input
                            readOnly
                            value={redirectUri}
                            className={SSO_REDIRECT_INPUT_CLASS}
                            placeholder={t("adminSso.redirectUriEmpty")}
                          />
                        </Tooltip>
                        <Button
                          type="primary"
                          icon={
                            copied ? <Check size={15} /> : <Copy size={15} />
                          }
                          onClick={() => void copyRedirectUri()}
                          disabled={!redirectUri}
                          aria-label={t("adminSso.copyRedirectUri")}
                        >
                          {copied ? t("adminSso.copied") : t("adminSso.copy")}
                        </Button>
                      </Space.Compact>
                      <Typography.Paragraph
                        type="secondary"
                        className={SSO_REDIRECT_DOCS_CLASS}
                      >
                        {t("adminSso.redirectUriDocs")}
                      </Typography.Paragraph>
                    </section>

                    {testResult && (
                      <Alert
                        className={SSO_ALERT_CLASS}
                        type={testResult.ok ? "success" : "error"}
                        showIcon
                        icon={
                          testResult.ok ? (
                            <CheckCircle2 size={16} />
                          ) : (
                            <XCircle size={16} />
                          )
                        }
                        message={
                          testResult.ok
                            ? t("adminSso.testSuccess")
                            : t("adminSso.testFailed")
                        }
                        description={testResult.detail}
                        closable
                        onClose={() => setTestResult(null)}
                      />
                    )}
                  </aside>

                  <div>
                    <section className={SSO_SECTION_CLASS}>
                      <div className={SSO_SECTION_HEADER_CLASS}>
                        <h4 className={SSO_SECTION_TITLE_CLASS}>
                          {t("adminSso.sectionProvider")}
                        </h4>
                        <p className={SSO_SECTION_HINT_CLASS}>
                          {t("adminSso.sectionProviderHint")}
                        </p>
                      </div>

                      <div className="mb-3.5 flex flex-col gap-2">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("adminSso.presetsLabel")}
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {IDP_PRESETS.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              className={cn(
                                PRESET_CHIP_CLASS,
                                activePreset === preset.id &&
                                  PRESET_CHIP_ACTIVE_CLASS,
                              )}
                              onClick={() => applyPreset(preset)}
                            >
                              {t(preset.labelKey)}
                            </button>
                          ))}
                        </div>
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
                        <Input
                          placeholder={t("adminSso.displayNamePlaceholder")}
                        />
                      </Form.Item>
                      <Form.Item
                        name="issuer"
                        label={t("adminSso.issuer")}
                        extra={t("adminSso.issuerHint")}
                        rules={[
                          {
                            required: true,
                            type: "url",
                            message: t("adminSso.issuerRequired"),
                          },
                        ]}
                        getValueFromEvent={(e: ChangeEvent<HTMLInputElement>) =>
                          e.target.value
                        }
                      >
                        <Input
                          placeholder={issuerPlaceholder}
                          onBlur={(e) => {
                            const next = normalizeIssuer(e.target.value);
                            if (next !== e.target.value) {
                              form.setFieldValue("issuer", next);
                              if (!hydratingRef.current) setDirty(true);
                            }
                          }}
                        />
                      </Form.Item>
                    </section>

                    <section className={SSO_SECTION_CLASS}>
                      <div className={SSO_SECTION_HEADER_CLASS}>
                        <h4 className={SSO_SECTION_TITLE_CLASS}>
                          {t("adminSso.sectionCredentials")}
                        </h4>
                        <p className={SSO_SECTION_HINT_CLASS}>
                          {t("adminSso.sectionCredentialsHint")}
                        </p>
                      </div>
                      <div className={SSO_FIELD_GRID_CLASS}>
                        <Form.Item
                          name="client_id"
                          label={t("adminSso.clientId")}
                          rules={[
                            {
                              required: true,
                              message: t("adminSso.clientIdRequired"),
                            },
                          ]}
                        >
                          <Input autoComplete="off" />
                        </Form.Item>
                        <Form.Item
                          name="client_secret"
                          label={
                            <span className={SSO_SECRET_LABEL_CLASS}>
                              {t("adminSso.clientSecret")}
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
                              : t("adminSso.clientSecretHint")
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
                      <Form.Item
                        name="scopes"
                        label={t("adminSso.scopes")}
                        rules={[
                          {
                            required: true,
                            message: t("adminSso.scopesRequired"),
                            validator: async (
                              _,
                              value: string[] | undefined,
                            ) => {
                              if (!value || value.length === 0) {
                                throw new Error(t("adminSso.scopesRequired"));
                              }
                            },
                          },
                        ]}
                      >
                        <Select
                          mode="tags"
                          tokenSeparators={[",", " "]}
                          options={SCOPE_OPTIONS}
                          placeholder={t("adminSso.scopesPlaceholder")}
                        />
                      </Form.Item>
                    </section>

                    <Collapse
                      ghost
                      className={SSO_ADVANCED_CLASS}
                      items={[
                        {
                          key: "advanced",
                          label: t("adminSso.sectionAdvanced"),
                          children: (
                            <Form.Item
                              name="dashboard_origin"
                              label={t("adminSso.dashboardOrigin")}
                              extra={t("adminSso.dashboardOriginHint")}
                              rules={[
                                {
                                  type: "url",
                                  message: t("adminSso.dashboardOriginInvalid"),
                                },
                              ]}
                            >
                              <Input placeholder="https://octop.example.com" />
                            </Form.Item>
                          ),
                        },
                      ]}
                    />
                  </div>
                </div>
              </div>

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
                      {t("adminSso.testHint")}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Form>
      </Spin>
    </div>
  );
}
