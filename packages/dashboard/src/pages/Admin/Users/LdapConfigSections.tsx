import {
  Alert,
  Collapse,
  Form,
  Input,
  InputNumber,
  Switch,
  Tag,
} from "@octop/ui";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SSO_ADVANCED_CLASS,
  SSO_ALERT_CLASS,
  SSO_FIELD_GRID_CLASS,
  SSO_SECRET_LABEL_CLASS,
  SSO_SECRET_TAG_CLASS,
  SSO_SECTION_CLASS,
  SSO_SECTION_HEADER_CLASS,
  SSO_SECTION_HINT_CLASS,
  SSO_SECTION_TITLE_CLASS,
} from "./userStyles";
import type { LdapConfig, LdapConfigPut } from "@/api/modules/sso";

export interface LdapFormValues {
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

/** Directory-side defaults; not UI copy, so they stay code constants. */
export const LDAP_INITIAL_VALUES: Partial<LdapFormValues> = {
  enabled: false,
  start_tls: false,
  verify_tls: true,
  auto_provision: true,
  timeout_seconds: 10,
  user_filter:
    "(|(uid={username})(sAMAccountName={username})(mail={username}))",
  username_attribute: "uid",
  email_attribute: "mail",
  display_name_attribute: "cn",
  subject_attribute: "entryUUID",
  group_attribute: "memberOf",
  group_member_attribute: "member",
};

const DEFAULT_TIMEOUT_SECONDS = 10;

export function textField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function configToLdapFormValues(config: LdapConfig): LdapFormValues {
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

export function buildLdapPutBody(
  values: Partial<LdapFormValues>,
  submittedBindPassword?: string,
): LdapConfigPut {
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
  const bindPassword = textField(submittedBindPassword);
  if (bindPassword) body.bind_password = bindPassword;
  return body;
}

export function LdapConfigSections({
  hasBindPassword,
  groupSearch,
  subjectAttribute,
  detectedSubjectAttribute,
}: {
  hasBindPassword: boolean;
  groupSearch: boolean;
  subjectAttribute: string;
  detectedSubjectAttribute: string | null;
}) {
  const { t } = useTranslation();

  return (
    <>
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
          <Input placeholder={t("adminSso.ldap.displayNamePlaceholder")} />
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
                  throw new Error(t("adminSso.ldap.serverUrlInvalid"));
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
                <InputNumber min={1} max={60} style={{ width: "100%" }} />
              </Form.Item>
            ),
          },
        ]}
      />
    </>
  );
}
