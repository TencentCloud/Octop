import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Collapse,
  Form,
  Input,
  InputNumber,
  Spin,
  Switch,
  Tag,
} from "@/ui";
import {
  Check,
  CheckCircle2,
  FlaskConical,
  Lock,
  Save,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { message } from "@/utils/message";
import {
  ssoApi,
  type LdapConfig,
  type LdapConfigPut,
} from "../../../api/modules/sso";
import { apiErrorMessage } from "../../../utils/apiError";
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
  SSO_FORM_CLASS,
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
  SSO_PROVIDERS_CLASS,
  SSO_SECRET_LABEL_CLASS,
  SSO_SECRET_TAG_CLASS,
  SSO_SECTION_CLASS,
  SSO_SECTION_HEADER_CLASS,
  SSO_SECTION_HINT_CLASS,
  SSO_SECTION_TITLE_CLASS,
  SSO_STANDALONE_CLASS,
  SSO_STANDALONE_META_CLASS,
  SSO_STANDALONE_TOOLBAR_CLASS,
  SSO_STATUS_DOT_OFF_CLASS,
  SSO_STATUS_DOT_ON_CLASS,
  SSO_STATUS_TAG_OFF_CLASS,
  SSO_STATUS_TAG_ON_CLASS,
  SSO_TEST_HINT_CLASS,
} from "./userStyles";

interface LdapFormValues {
  enabled: boolean;
  display_name: string;
  server_url: string;
  start_tls: boolean;
  verify_tls: boolean;
  bind_dn: string;
  bind_password?: string;
  user_base_dn: string;
  user_filter: string;
  username_attribute: string;
  email_attribute: string;
  display_name_attribute: string;
  subject_attribute: string;
  group_attribute: string;
  group_search: boolean;
  group_search_base: string;
  group_member_attribute: string;
  admin_groups: string;
  allowed_groups: string;
  auto_provision: boolean;
  timeout_seconds: number;
}

type TestResult = { ok: boolean; detail: string } | null;

const GUIDE_STEPS = [
  "adminSso.ldap.guideStep1",
  "adminSso.ldap.guideStep2",
  "adminSso.ldap.guideStep3",
  "adminSso.ldap.guideStep4",
  "adminSso.ldap.guideStep5",
] as const;

/** Directory-side defaults; not UI copy, so they stay code constants. */
const DEFAULT_USER_FILTER =
  "(|(uid={username})(sAMAccountName={username})(mail={username}))";
const DEFAULT_USERNAME_ATTRIBUTE = "uid";
const DEFAULT_EMAIL_ATTRIBUTE = "mail";
const DEFAULT_DISPLAY_NAME_ATTRIBUTE = "cn";
const DEFAULT_SUBJECT_ATTRIBUTE = "entryUUID";
const DEFAULT_GROUP_ATTRIBUTE = "memberOf";
const DEFAULT_GROUP_MEMBER_ATTRIBUTE = "member";
const DEFAULT_TIMEOUT_SECONDS = 10;

function textField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function configToFormValues(config: LdapConfig): LdapFormValues {
  return {
    enabled: config.enabled,
    display_name: config.display_name,
    server_url: config.server_url,
    start_tls: config.start_tls,
    verify_tls: config.verify_tls,
    bind_dn: config.bind_dn,
    user_base_dn: config.user_base_dn,
    user_filter: config.user_filter,
    username_attribute: config.username_attribute,
    email_attribute: config.email_attribute,
    display_name_attribute: config.display_name_attribute,
    subject_attribute: config.subject_attribute,
    group_attribute: config.group_attribute,
    group_search: config.group_search,
    group_search_base: config.group_search_base,
    group_member_attribute: config.group_member_attribute,
    admin_groups: config.admin_groups,
    allowed_groups: config.allowed_groups,
    auto_provision: config.auto_provision,
    timeout_seconds: config.timeout_seconds,
  };
}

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
      form.setFieldsValue(configToFormValues(config));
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
      const body: LdapConfigPut = {
        enabled: Boolean(values.enabled),
        display_name: textField(values.display_name),
        server_url: textField(values.server_url),
        start_tls: Boolean(values.start_tls),
        verify_tls: values.verify_tls !== false,
        bind_dn: textField(values.bind_dn),
        user_base_dn: textField(values.user_base_dn),
        user_filter: textField(values.user_filter),
        username_attribute: textField(values.username_attribute),
        email_attribute: textField(values.email_attribute),
        display_name_attribute: textField(values.display_name_attribute),
        subject_attribute: textField(values.subject_attribute),
        group_attribute: textField(values.group_attribute),
        group_search: Boolean(values.group_search),
        group_search_base: textField(values.group_search_base),
        group_member_attribute: textField(values.group_member_attribute),
        admin_groups: textField(values.admin_groups),
        allowed_groups: textField(values.allowed_groups),
        auto_provision: Boolean(values.auto_provision),
        timeout_seconds:
          typeof values.timeout_seconds === "number"
            ? values.timeout_seconds
            : DEFAULT_TIMEOUT_SECONDS,
      };
      // Write-only: an untouched field must never clobber the stored secret.
      // Read it from the submit payload only, not the preserved store.
      const bindPassword = textField(submitted.bind_password);
      if (bindPassword) body.bind_password = bindPassword;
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
      <Spin spinning={loading}>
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
          initialValues={{
            enabled: false,
            start_tls: false,
            verify_tls: true,
            auto_provision: true,
            timeout_seconds: DEFAULT_TIMEOUT_SECONDS,
            user_filter: DEFAULT_USER_FILTER,
            username_attribute: DEFAULT_USERNAME_ATTRIBUTE,
            email_attribute: DEFAULT_EMAIL_ATTRIBUTE,
            display_name_attribute: DEFAULT_DISPLAY_NAME_ATTRIBUTE,
            subject_attribute: DEFAULT_SUBJECT_ATTRIBUTE,
            group_attribute: DEFAULT_GROUP_ATTRIBUTE,
            group_member_attribute: DEFAULT_GROUP_MEMBER_ATTRIBUTE,
          }}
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
                          <span className={SSO_GUIDE_INDEX_CLASS} aria-hidden>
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
                    {t("login.ldapHint", { name: previewName })}
                  </div>
                  {!enabled && (
                    <p className={SSO_PREVIEW_HINT_CLASS}>
                      {t("adminSso.loginPreviewDisabled")}
                    </p>
                  )}
                </div>

                {warnings.length > 0 && (
                  <Alert
                    className={SSO_ALERT_CLASS}
                    type="warning"
                    showIcon
                    message={t("adminSso.ldap.warningsTitle")}
                    description={
                      <ul className={SSO_GUIDE_LIST_CLASS}>
                        {warnings.map((code) => (
                          <li key={code}>
                            {t(`adminSso.ldap.warning.${code}`, {
                              defaultValue: code,
                            })}
                          </li>
                        ))}
                      </ul>
                    }
                  />
                )}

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
                        ? t("adminSso.ldap.testSuccess")
                        : t("adminSso.ldap.testFailed")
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
                      {t("adminSso.ldap.sectionServer")}
                    </h4>
                    <p className={SSO_SECTION_HINT_CLASS}>
                      {t("adminSso.ldap.sectionServerHint")}
                    </p>
                  </div>

                  <Form.Item
                    name="display_name"
                    label={t("adminSso.ldap.displayName")}
                    rules={[
                      {
                        required: true,
                        message: t("adminSso.ldap.displayNameRequired"),
                      },
                    ]}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.displayNamePlaceholder")}
                    />
                  </Form.Item>

                  <Form.Item
                    name="server_url"
                    label={t("adminSso.ldap.serverUrl")}
                    extra={t("adminSso.ldap.serverUrlHint")}
                    rules={[
                      {
                        required: true,
                        message: t("adminSso.ldap.serverUrlRequired"),
                      },
                      {
                        validator: async (_, value: string | undefined) => {
                          const raw = (value ?? "").trim();
                          if (!raw) return;
                          if (!/^ldaps?:\/\/[^\s/]+/i.test(raw)) {
                            throw new Error(
                              t("adminSso.ldap.serverUrlInvalid"),
                            );
                          }
                        },
                      },
                    ]}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.serverUrlPlaceholder")}
                      autoComplete="off"
                    />
                  </Form.Item>

                  <div className={SSO_FIELD_GRID_CLASS}>
                    <Form.Item
                      name="start_tls"
                      label={t("adminSso.ldap.startTls")}
                      extra={t("adminSso.ldap.startTlsHint")}
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name="verify_tls"
                      label={t("adminSso.ldap.verifyTls")}
                      extra={t("adminSso.ldap.verifyTlsHint")}
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                  </div>
                </section>

                <section className={SSO_SECTION_CLASS}>
                  <div className={SSO_SECTION_HEADER_CLASS}>
                    <h4 className={SSO_SECTION_TITLE_CLASS}>
                      {t("adminSso.ldap.sectionBind")}
                    </h4>
                    <p className={SSO_SECTION_HINT_CLASS}>
                      {t("adminSso.ldap.sectionBindHint")}
                    </p>
                  </div>

                  <Form.Item
                    name="bind_dn"
                    label={t("adminSso.ldap.bindDn")}
                    extra={t("adminSso.ldap.bindDnHint")}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.bindDnPlaceholder")}
                      autoComplete="off"
                    />
                  </Form.Item>

                  <Form.Item
                    name="bind_password"
                    label={
                      <span className={SSO_SECRET_LABEL_CLASS}>
                        {t("adminSso.ldap.bindPassword")}
                        {hasBindPassword && (
                          <Tag className={SSO_SECRET_TAG_CLASS}>
                            <Lock size={11} />
                            {t("adminSso.ldap.bindPasswordConfiguredTag")}
                          </Tag>
                        )}
                      </span>
                    }
                    extra={
                      hasBindPassword
                        ? t("adminSso.ldap.bindPasswordConfigured")
                        : t("adminSso.ldap.bindPasswordHint")
                    }
                  >
                    <Input.Password
                      autoComplete="new-password"
                      placeholder={
                        hasBindPassword
                          ? t("adminSso.ldap.bindPasswordPlaceholder")
                          : undefined
                      }
                    />
                  </Form.Item>
                </section>

                <section className={SSO_SECTION_CLASS}>
                  <div className={SSO_SECTION_HEADER_CLASS}>
                    <h4 className={SSO_SECTION_TITLE_CLASS}>
                      {t("adminSso.ldap.sectionSearch")}
                    </h4>
                    <p className={SSO_SECTION_HINT_CLASS}>
                      {t("adminSso.ldap.sectionSearchHint")}
                    </p>
                  </div>

                  <Form.Item
                    name="user_base_dn"
                    label={t("adminSso.ldap.userBaseDn")}
                    rules={[
                      {
                        required: true,
                        message: t("adminSso.ldap.userBaseDnRequired"),
                      },
                    ]}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.userBaseDnPlaceholder")}
                      autoComplete="off"
                    />
                  </Form.Item>

                  <Form.Item
                    name="user_filter"
                    label={t("adminSso.ldap.userFilter")}
                    extra={t("adminSso.ldap.userFilterHint")}
                    rules={[
                      {
                        required: true,
                        message: t("adminSso.ldap.userFilterRequired"),
                      },
                      {
                        validator: async (_, value: string | undefined) => {
                          const raw = (value ?? "").trim();
                          if (raw && !raw.includes("{username}")) {
                            throw new Error(
                              t("adminSso.ldap.userFilterPlaceholderRequired"),
                            );
                          }
                        },
                      },
                    ]}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.userFilterPlaceholder")}
                      autoComplete="off"
                    />
                  </Form.Item>
                </section>

                <section className={SSO_SECTION_CLASS}>
                  <div className={SSO_SECTION_HEADER_CLASS}>
                    <h4 className={SSO_SECTION_TITLE_CLASS}>
                      {t("adminSso.ldap.sectionAttributes")}
                    </h4>
                    <p className={SSO_SECTION_HINT_CLASS}>
                      {t("adminSso.ldap.sectionAttributesHint")}
                    </p>
                  </div>

                  <div className={SSO_FIELD_GRID_CLASS}>
                    <Form.Item
                      name="username_attribute"
                      label={t("adminSso.ldap.usernameAttribute")}
                      rules={[
                        {
                          required: true,
                          message: t("adminSso.ldap.usernameAttributeRequired"),
                        },
                      ]}
                    >
                      <Input autoComplete="off" />
                    </Form.Item>
                    <Form.Item
                      name="email_attribute"
                      label={t("adminSso.ldap.emailAttribute")}
                    >
                      <Input autoComplete="off" />
                    </Form.Item>
                    <Form.Item
                      name="display_name_attribute"
                      label={t("adminSso.ldap.displayNameAttribute")}
                    >
                      <Input autoComplete="off" />
                    </Form.Item>
                    <Form.Item
                      name="subject_attribute"
                      label={t("adminSso.ldap.subjectAttribute")}
                      extra={
                        !subjectAttribute.trim() && detectedSubjectAttribute
                          ? t("adminSso.ldap.subjectAttributeDetected", {
                              name: detectedSubjectAttribute,
                            })
                          : t("adminSso.ldap.subjectAttributeHint")
                      }
                    >
                      <Input autoComplete="off" />
                    </Form.Item>
                    <Form.Item
                      name="group_attribute"
                      label={t("adminSso.ldap.groupAttribute")}
                      extra={t("adminSso.ldap.groupAttributeHint")}
                    >
                      <Input autoComplete="off" disabled={groupSearch} />
                    </Form.Item>
                  </div>

                  <Form.Item
                    name="group_search"
                    label={t("adminSso.ldap.groupSearch")}
                    extra={t("adminSso.ldap.groupSearchHint")}
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>

                  {groupSearch && (
                    <div className={SSO_FIELD_GRID_CLASS}>
                      <Form.Item
                        name="group_search_base"
                        label={t("adminSso.ldap.groupSearchBase")}
                        extra={t("adminSso.ldap.groupSearchBaseHint")}
                      >
                        <Input autoComplete="off" />
                      </Form.Item>
                      <Form.Item
                        name="group_member_attribute"
                        label={t("adminSso.ldap.groupMemberAttribute")}
                        extra={t("adminSso.ldap.groupMemberAttributeHint")}
                      >
                        <Input autoComplete="off" />
                      </Form.Item>
                    </div>
                  )}
                </section>

                <section className={SSO_SECTION_CLASS}>
                  <div className={SSO_SECTION_HEADER_CLASS}>
                    <h4 className={SSO_SECTION_TITLE_CLASS}>
                      {t("adminSso.ldap.sectionAccess")}
                    </h4>
                    <p className={SSO_SECTION_HINT_CLASS}>
                      {t("adminSso.ldap.sectionAccessHint")}
                    </p>
                  </div>

                  <Form.Item
                    name="admin_groups"
                    label={t("adminSso.ldap.adminGroups")}
                    extra={t("adminSso.ldap.adminGroupsHint")}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.adminGroupsPlaceholder")}
                      autoComplete="off"
                    />
                  </Form.Item>

                  <Alert
                    className={SSO_ALERT_CLASS}
                    type="info"
                    showIcon
                    message={t("adminSso.ldap.adminGroupsOnceTitle")}
                    description={t("adminSso.ldap.adminGroupsOnceBody")}
                  />

                  <Form.Item
                    name="allowed_groups"
                    label={t("adminSso.ldap.allowedGroups")}
                    extra={t("adminSso.ldap.allowedGroupsHint")}
                  >
                    <Input
                      placeholder={t("adminSso.ldap.allowedGroupsPlaceholder")}
                      autoComplete="off"
                    />
                  </Form.Item>

                  <Form.Item
                    name="auto_provision"
                    label={t("adminSso.ldap.autoProvision")}
                    extra={t("adminSso.ldap.autoProvisionHint")}
                    valuePropName="checked"
                  >
                    <Switch />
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
                          name="timeout_seconds"
                          label={t("adminSso.ldap.timeout")}
                          extra={t("adminSso.ldap.timeoutHint")}
                          rules={[
                            {
                              required: true,
                              message: t("adminSso.ldap.timeoutRequired"),
                            },
                          ]}
                        >
                          <InputNumber
                            min={1}
                            max={60}
                            style={{ width: "100%" }}
                          />
                        </Form.Item>
                      ),
                    },
                  ]}
                />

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
          </div>
        </Form>
      </Spin>
    </div>
  );
}
