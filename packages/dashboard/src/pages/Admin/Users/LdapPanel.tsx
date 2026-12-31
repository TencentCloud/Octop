import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Form, Spin, Switch, Tag } from "@octop/ui";
import { FlaskConical, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { ssoApi, type LdapConfig } from "@/api/modules/sso";
import { apiErrorMessage } from "@/utils/apiError";
import {
  SSO_DIRTY_HINT_CLASS,
  SSO_ENABLE_SWITCH_CLASS,
  SSO_FOOTER_ACTIONS_CLASS,
  SSO_FOOTER_CLASS,
  SSO_FOOTER_META_CLASS,
  SSO_SCROLL_FORM_CLASS as SSO_FORM_CLASS,
  SSO_KIND_BADGE_CLASS,
  SSO_LAYOUT_CLASS,
  SSO_SCROLL_PROVIDERS_CLASS as SSO_PROVIDERS_CLASS,
  SSO_SCROLL_STANDALONE_CLASS as SSO_STANDALONE_CLASS,
  SSO_STANDALONE_META_CLASS,
  SSO_STANDALONE_TOOLBAR_CLASS,
  SSO_STATUS_DOT_OFF_CLASS,
  SSO_STATUS_DOT_ON_CLASS,
  SSO_STATUS_TAG_OFF_CLASS,
  SSO_STATUS_TAG_ON_CLASS,
  SSO_TEST_HINT_CLASS,
} from "./userStyles";
import {
  LdapPanelAside,
  type LdapTestResult as TestResult,
} from "./LdapPanelAside";
import {
  LDAP_INITIAL_VALUES,
  LdapConfigSections,
  buildLdapPutBody,
  configToLdapFormValues,
  type LdapFormValues,
} from "./LdapConfigSections";

/**
 * Directory (LDAP) sign-in. The login page keeps its plain username/password
 * form — the backend falls back to a directory bind when the local password
 * check fails — so this panel only owns the admin-side configuration.
 */
export default function LdapPanel() {
  const { t } = useTranslation();
  const [form] = Form.useForm<LdapFormValues>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [hasBindPassword, setHasBindPassword] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [detectedSubjectAttribute, setDetectedSubjectAttribute] = useState<
    string | null
  >(null);
  const [dirty, setDirty] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);
  const hydratingRef = useRef(false);

  const enabled = Form.useWatch("enabled", form) ?? false;
  const displayName = Form.useWatch("display_name", form) ?? "";
  const serverUrl = Form.useWatch("server_url", form) ?? "";
  const userBaseDn = Form.useWatch("user_base_dn", form) ?? "";
  const userFilter = Form.useWatch("user_filter", form) ?? "";
  const groupSearch = Form.useWatch("group_search", form) ?? false;
  const subjectAttribute = Form.useWatch("subject_attribute", form) ?? "";

  const applyConfig = useCallback(
    (config: LdapConfig) => {
      hydratingRef.current = true;
      form.setFieldsValue(configToLdapFormValues(config));
      form.setFieldValue("bind_password", undefined);
      setHasBindPassword(config.has_bind_password);
      setWarnings(config.warnings ?? []);
      setDirty(false);
      setTestResult(null);
      queueMicrotask(() => {
        hydratingRef.current = false;
      });
    },
    [form],
  );

  // Also the retry path: the Discard button re-runs it after a failed load.
  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      applyConfig(await ssoApi.getLdapConfig());
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.ldap.loadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [applyConfig, t]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const saveConfig = async (submitted: LdapFormValues) => {
    // onFinish only includes mounted fields. Group-search inputs and the
    // collapsed timeout live in the store, and an unmounted value is
    // undefined — calling trim on it throws before the request is sent.
    const stored = form.getFieldsValue(true) as Partial<LdapFormValues>;
    const values = { ...stored, ...submitted };
    setSaving(true);
    try {
      const body = buildLdapPutBody(values, submitted.bind_password);
      applyConfig(await ssoApi.putLdapConfig(body));
      message.success(t("adminSso.ldap.saved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.ldap.saveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (next: boolean) => {
    const previous = !next;
    const name = displayName.trim() || t("adminSso.ldap.kind");
    setToggling(true);
    try {
      await ssoApi.putLdapConfig({ enabled: next });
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
      message.error(apiErrorMessage(error, t("adminSso.ldap.saveFailed"), t));
    } finally {
      setToggling(false);
    }
  };

  const testConnection = async () => {
    if (dirty) {
      message.warning(t("adminSso.ldap.testNeedsSave"));
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await ssoApi.testLdapConfig();
      const detail =
        result.detail ||
        (result.ok
          ? t("adminSso.ldap.testSuccess")
          : t("adminSso.ldap.testFailed"));
      setTestResult({ ok: result.ok, detail });
      if (result.warnings) setWarnings(result.warnings);
      setDetectedSubjectAttribute(result.detected_subject_attribute ?? null);
      if (result.ok) message.success(detail);
      else message.error(detail);
    } catch (error) {
      const detail = apiErrorMessage(error, t("adminSso.ldap.testFailed"), t);
      setTestResult({ ok: false, detail });
      message.error(detail);
    } finally {
      setTesting(false);
    }
  };

  const previewName = displayName.trim() || t("adminSso.ldap.kind");

  const guideStep = (() => {
    if (!serverUrl.trim() || !userBaseDn.trim() || !userFilter.trim()) return 0;
    if (dirty) return 2;
    if (!testResult?.ok) return 3;
    if (!enabled) return 4;
    return 5;
  })();

  return (
    <div className={SSO_PROVIDERS_CLASS}>
      <Spin
        spinning={loading}
        className="flex min-h-0 flex-1 flex-col max-md:block [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col max-md:[&>div]:block"
      >
        <Form<LdapFormValues>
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
          initialValues={LDAP_INITIAL_VALUES}
          className={SSO_FORM_CLASS}
        >
          <div className={SSO_STANDALONE_CLASS}>
            <div className={SSO_STANDALONE_TOOLBAR_CLASS}>
              <div className={SSO_STANDALONE_META_CLASS}>
                <span className={SSO_KIND_BADGE_CLASS}>
                  {t("adminSso.ldap.kind")}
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
                  {enabled
                    ? t("adminSso.statusEnabled", { name: previewName })
                    : t("adminSso.statusDisabled")}
                </Tag>
              </div>
              <Form.Item
                name="enabled"
                valuePropName="checked"
                className={SSO_ENABLE_SWITCH_CLASS}
              >
                <Switch
                  aria-label={t("adminSso.ldap.enableLabel")}
                  loading={toggling}
                  disabled={loading || saving || toggling}
                  onChange={(checked) => void toggleEnabled(checked)}
                />
              </Form.Item>
            </div>

            <div className="flex min-h-0 flex-1 flex-col max-md:block">
              <div className="min-h-0 flex-1 overflow-y-auto pr-2 scrollbar-gutter-stable max-md:flex-none max-md:overflow-visible max-md:pr-0 max-md:scrollbar-gutter-auto">
                <div className={SSO_LAYOUT_CLASS}>
                  <LdapPanelAside
                    guideStep={guideStep}
                    enabled={enabled}
                    previewName={previewName}
                    warnings={warnings}
                    testResult={testResult}
                    setTestResult={setTestResult}
                  />

                  <div>
                    <LdapConfigSections
                      hasBindPassword={hasBindPassword}
                      groupSearch={groupSearch}
                      subjectAttribute={subjectAttribute}
                      detectedSubjectAttribute={detectedSubjectAttribute}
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
                    {t("adminSso.ldap.save")}
                  </Button>
                  <Button
                    icon={<FlaskConical size={15} />}
                    loading={testing}
                    disabled={dirty}
                    onClick={() => void testConnection()}
                  >
                    {t("adminSso.ldap.testConnection")}
                  </Button>
                  {dirty && (
                    <Button
                      type="link"
                      onClick={() => void loadConfig()}
                      disabled={saving || loading}
                    >
                      {t("adminSso.ldap.discard")}
                    </Button>
                  )}
                </div>
                <div className={SSO_FOOTER_META_CLASS}>
                  {dirty ? (
                    <span className={SSO_DIRTY_HINT_CLASS}>
                      {t("adminSso.ldap.unsavedChanges")}
                    </span>
                  ) : (
                    <span className={SSO_TEST_HINT_CLASS}>
                      {t("adminSso.ldap.testHint")}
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
