import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Divider,
  Form,
  Input,
  Segmented,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "@octop/ui";
import { Check, Copy, Lock, RefreshCw, Save, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  tencentCloudAuthApi,
  type TencentAdminConfig,
  type TencentAdminConfigPut,
  type TencentLinkedMember,
  type TencentLinkedMembersResponse,
  type TencentOAuthFlow,
} from "../../../api/modules/tencentCloudAuth";
import {
  authModeLabel,
  identityTypeLabel,
} from "../../../components/TencentCloudAuthModal";
import { apiErrorMessage } from "../../../utils/apiError";
import { copyText } from "../../../utils/copyText";
import { formatServerDateTime } from "../../../utils/formatMessageTime";
import { useServerTimezone } from "../../../hooks/useServerTimezone";

const { Text, Paragraph } = Typography;

interface TencentCloudConfigContentProps {
  /** True when turning Tencent Cloud off would leave zero active login methods. */
  isLastActiveMethod?: boolean;
  onChanged?: () => void;
}

interface TencentFormValues {
  enabled: boolean;
  display_name: string;
  allow_oauth: boolean;
  allow_cam: boolean;
  oauth_flow: TencentOAuthFlow;
  oauth_app_id: string;
  oauth_client_secret?: string;
  oauth_authorize_url: string;
  oauth_token_url: string;
  oauth_sts_url: string;
  oauth_scope: string;
  dashboard_origin?: string;
  auto_provision: boolean;
  allowed_account_ids: string;
  grant_cloud_permission: boolean;
}

function configToForm(config: TencentAdminConfig): TencentFormValues {
  return {
    enabled: config.enabled,
    display_name: config.display_name,
    allow_oauth: config.allow_oauth,
    allow_cam: config.allow_cam,
    oauth_flow: config.oauth_flow,
    oauth_app_id: config.oauth_app_id,
    oauth_authorize_url: config.oauth_authorize_url,
    oauth_token_url: config.oauth_token_url,
    oauth_sts_url: config.oauth_sts_url,
    oauth_scope: config.oauth_scope,
    dashboard_origin: config.dashboard_origin ?? "",
    auto_provision: config.auto_provision,
    allowed_account_ids: config.allowed_account_ids,
    grant_cloud_permission: config.grant_cloud_permission,
  };
}

/** Configuration form + Root-UIN grouped member list for Tencent Cloud / CAM login. */
export default function TencentCloudConfigContent({
  isLastActiveMethod = false,
  onChanged,
}: TencentCloudConfigContentProps) {
  const { t } = useTranslation();
  const serverTimezone = useServerTimezone();
  const [form] = Form.useForm<TencentFormValues>();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [hasClientSecret, setHasClientSecret] = useState(false);
  const [redirectUri, setRedirectUri] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  const [membersLoading, setMembersLoading] = useState(false);
  const [membersData, setMembersData] =
    useState<TencentLinkedMembersResponse | null>(null);

  const hydratingRef = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;

  const enabled = Form.useWatch("enabled", form) ?? false;
  const displayName = Form.useWatch("display_name", form) ?? "";
  const oauthFlow = Form.useWatch("oauth_flow", form) ?? "tccli";
  const allowOauth = Form.useWatch("allow_oauth", form) ?? true;

  const applyConfig = useCallback(
    (config: TencentAdminConfig) => {
      hydratingRef.current = true;
      form.setFieldsValue(configToForm(config));
      form.setFieldValue("oauth_client_secret", undefined);
      setHasClientSecret(config.has_oauth_client_secret);
      setRedirectUri(config.redirect_uri || "");
      setWarnings(config.warnings ?? []);
      setDirty(false);
      queueMicrotask(() => {
        hydratingRef.current = false;
      });
    },
    [form],
  );

  const loadMembers = useCallback(async () => {
    setMembersLoading(true);
    try {
      setMembersData(await tencentCloudAuthApi.getLinkedMembers());
    } catch {
      // Keep config form usable even if member list fails.
    } finally {
      setMembersLoading(false);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      applyConfig(await tencentCloudAuthApi.getAdminConfig());
    } catch (error) {
      message.error(
        apiErrorMessage(
          error,
          tRef.current("adminSso.loadFailed"),
          tRef.current,
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [applyConfig]);

  useEffect(() => {
    void loadConfig();
    void loadMembers();
  }, [loadConfig, loadMembers]);

  const toggleEnabled = async (next: boolean) => {
    const previous = !next;
    const name = displayName.trim() || t("adminSso.tencent.kind");
    setToggling(true);
    try {
      const saved = await tencentCloudAuthApi.putAdminConfig({ enabled: next });
      applyConfig(saved);
      onChanged?.();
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

  const saveConfig = async (submitted: TencentFormValues) => {
    const stored = form.getFieldsValue(true) as Partial<TencentFormValues>;
    const values = { ...stored, ...submitted };
    setSaving(true);
    try {
      const body: TencentAdminConfigPut = {
        enabled: Boolean(values.enabled),
        display_name: (values.display_name || "").trim(),
        allow_oauth: Boolean(values.allow_oauth),
        allow_cam: Boolean(values.allow_cam),
        oauth_flow: values.oauth_flow === "callback" ? "callback" : "tccli",
        oauth_app_id: (values.oauth_app_id || "").trim(),
        oauth_authorize_url: (values.oauth_authorize_url || "").trim(),
        oauth_token_url: (values.oauth_token_url || "").trim(),
        oauth_sts_url: (values.oauth_sts_url || "").trim(),
        oauth_scope: (values.oauth_scope || "").trim(),
        dashboard_origin: (values.dashboard_origin || "").trim() || null,
        auto_provision: Boolean(values.auto_provision),
        allowed_account_ids: (values.allowed_account_ids || "").trim(),
        grant_cloud_permission: Boolean(values.grant_cloud_permission),
      };
      const secret = (submitted.oauth_client_secret || "").trim();
      if (secret) body.oauth_client_secret = secret;
      applyConfig(await tencentCloudAuthApi.putAdminConfig(body));
      onChanged?.();
      message.success(t("adminSso.saved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.saveFailed"), t));
    } finally {
      setSaving(false);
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

  return (
    <Spin spinning={loading}>
      <Form<TencentFormValues>
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={(values) => void saveConfig(values)}
        onValuesChange={(changed) => {
          if (hydratingRef.current) return;
          const keys = Object.keys(changed);
          if (keys.length === 1 && keys[0] === "enabled") return;
          setDirty(true);
        }}
        initialValues={{
          enabled: false,
          display_name: t("adminSso.tencent.kind"),
          allow_oauth: true,
          allow_cam: true,
          oauth_flow: "tccli",
          auto_provision: true,
          grant_cloud_permission: true,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px solid var(--fn-border-primary)",
            background: "var(--fn-bg-subtle, rgba(0,0,0,0.02))",
            marginBottom: 16,
          }}
        >
          <Space size={8}>
            <Text strong>{t("adminSso.tencent.enabled")}</Text>
            <Tag color={enabled ? "green" : "default"} style={{ margin: 0 }}>
              {enabled
                ? t("adminUsers.loginSettings.stateEnabled")
                : t("adminUsers.loginSettings.stateDisabled")}
            </Tag>
          </Space>
          <Tooltip
            title={
              isLastActiveMethod && enabled
                ? t("adminUsers.loginSettings.cannotDisableLastMethod")
                : undefined
            }
          >
            <span style={{ display: "inline-flex" }}>
              <Form.Item
                name="enabled"
                valuePropName="checked"
                style={{ marginBottom: 0 }}
              >
                <Switch
                  aria-label={t("adminSso.tencent.enabled")}
                  loading={toggling}
                  disabled={
                    loading ||
                    saving ||
                    toggling ||
                    (isLastActiveMethod && enabled)
                  }
                  onChange={(checked) => void toggleEnabled(checked)}
                />
              </Form.Item>
            </span>
          </Tooltip>
        </div>

        {warnings.includes("open_auto_provision") ? (
          <Alert
            style={{ marginBottom: 16 }}
            type="warning"
            showIcon
            message={t("adminSso.tencent.warnOpenTitle")}
            description={t("adminSso.tencent.warnOpenDesc")}
          />
        ) : null}

        <Form.Item name="display_name" label={t("adminSso.displayName")}>
          <Input placeholder={t("adminSso.tencent.kind")} />
        </Form.Item>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 12,
          }}
        >
          <Form.Item
            name="allow_oauth"
            label={t("adminSso.tencent.allowOauth")}
            extra={t("adminSso.tencent.allowOauthHint")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="allow_cam"
            label={t("adminSso.tencent.allowCam")}
            extra={t("adminSso.tencent.allowCamHint")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </div>

        {allowOauth ? (
          <>
            <Form.Item
              name="oauth_flow"
              label={t("adminSso.tencent.oauthFlow")}
              extra={t("adminSso.tencent.oauthFlowHint")}
            >
              <Segmented
                block
                options={[
                  {
                    label: t("adminSso.tencent.flowTccli"),
                    value: "tccli",
                  },
                  {
                    label: t("adminSso.tencent.flowCallback"),
                    value: "callback",
                  },
                ]}
              />
            </Form.Item>

            {oauthFlow === "callback" ? (
              <>
                <Form.Item
                  label={t("adminSso.redirectUri")}
                  extra={t("adminSso.tencent.redirectHint")}
                >
                  <Space.Compact style={{ width: "100%" }}>
                    <Input readOnly value={redirectUri} />
                    <Button
                      icon={copied ? <Check size={14} /> : <Copy size={14} />}
                      onClick={() => void copyRedirectUri()}
                      disabled={!redirectUri}
                    >
                      {copied ? t("adminSso.copied") : t("adminSso.copy")}
                    </Button>
                  </Space.Compact>
                </Form.Item>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: 12,
                  }}
                >
                  <Form.Item
                    name="oauth_app_id"
                    label={t("adminSso.tencent.oauthAppId")}
                    rules={[
                      {
                        required: true,
                        message: t("adminSso.tencent.oauthAppIdRequired"),
                      },
                    ]}
                  >
                    <Input autoComplete="off" />
                  </Form.Item>
                  <Form.Item
                    name="oauth_client_secret"
                    label={
                      <Space size={6}>
                        <span>{t("adminSso.clientSecret")}</span>
                        {hasClientSecret ? (
                          <Tag style={{ margin: 0 }}>
                            <Lock size={11} />{" "}
                            {t("adminSso.clientSecretConfiguredTag")}
                          </Tag>
                        ) : null}
                      </Space>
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
                  name="oauth_authorize_url"
                  label={t("adminSso.tencent.oauthAuthorizeUrl")}
                >
                  <Input placeholder="https://cloud.tencent.com/open/authorize" />
                </Form.Item>
                <Form.Item
                  name="oauth_token_url"
                  label={t("adminSso.tencent.oauthTokenUrl")}
                  rules={[
                    {
                      required: true,
                      message: t("adminSso.tencent.oauthTokenUrlRequired"),
                    },
                  ]}
                >
                  <Input placeholder="https://..." />
                </Form.Item>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: 12,
                  }}
                >
                  <Form.Item name="oauth_scope" label={t("adminSso.scopes")}>
                    <Input placeholder="login" />
                  </Form.Item>
                  <Form.Item
                    name="dashboard_origin"
                    label={t("adminSso.dashboardOrigin")}
                  >
                    <Input placeholder="https://octop.example.com" />
                  </Form.Item>
                </div>
              </>
            ) : null}
          </>
        ) : null}

        <Form.Item
          name="allowed_account_ids"
          label={t("adminSso.tencent.allowedUins")}
          extra={t("adminSso.tencent.allowedUinsHint")}
        >
          <Input placeholder="100012345678, 100087654321" />
        </Form.Item>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 12,
          }}
        >
          <Form.Item
            name="auto_provision"
            label={t("adminSso.tencent.autoProvision")}
            extra={t("adminSso.tencent.autoProvisionHint")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="grant_cloud_permission"
            label={t("adminSso.tencent.grantCloudPerm")}
            extra={t("adminSso.tencent.grantCloudPermHint")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 8,
            borderTop: "1px solid var(--fn-border-primary)",
          }}
        >
          <Space>
            <Button
              type="primary"
              htmlType="submit"
              icon={<Save size={15} />}
              loading={saving}
            >
              {t("adminSso.save")}
            </Button>
            {dirty ? (
              <Button
                type="link"
                onClick={() => void loadConfig()}
                disabled={saving || loading}
              >
                {t("adminSso.discard")}
              </Button>
            ) : null}
          </Space>
          {dirty ? (
            <Text type="warning" style={{ fontSize: 12 }}>
              {t("adminSso.unsavedChanges")}
            </Text>
          ) : null}
        </div>
      </Form>

      <Divider style={{ margin: "20px 0 16px" }} />

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Space size={8}>
            <Users size={16} />
            <Text strong>{t("adminSso.tencent.membersTitle")}</Text>
            <Tag style={{ margin: 0 }}>{membersData?.total ?? 0}</Tag>
          </Space>
          <Button
            size="small"
            icon={<RefreshCw size={13} />}
            loading={membersLoading}
            onClick={() => void loadMembers()}
          >
            {t("common.refresh")}
          </Button>
        </div>

        <Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }}>
          {t("adminSso.tencent.membersDesc")}
        </Paragraph>

        {membersData && membersData.accounts.length > 0 ? (
          <Space wrap size={[6, 6]}>
            {membersData.accounts.map((group) => (
              <Tag key={group.account_id || "unknown"} color="blue">
                {t("adminSso.tencent.groupSummary", {
                  uin: group.account_id || "—",
                  total: group.total_members,
                  root: group.root_count,
                  sub: group.sub_user_count,
                  role: group.role_count,
                })}
              </Tag>
            ))}
          </Space>
        ) : null}

        <Table<TencentLinkedMember>
          size="small"
          rowKey={(row) => String(row.user_id)}
          loading={membersLoading}
          dataSource={membersData?.members ?? []}
          pagination={{ pageSize: 8, hideOnSinglePage: true }}
          scroll={{ x: 560 }}
          columns={[
            {
              title: t("adminSso.tencent.colOctopUser"),
              render: (_, row) => (
                <Space size={4}>
                  <Text strong>{row.display_name || row.username}</Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    @{row.username}
                  </Text>
                </Space>
              ),
            },
            {
              title: t("tencentAuth.fieldRootUin"),
              dataIndex: "account_id",
              render: (val: string) => (val ? <Text code>{val}</Text> : "—"),
            },
            {
              title: t("tencentAuth.fieldIdentityType"),
              render: (_, row) => (
                <Tag>{identityTypeLabel(row.identity_type, t)}</Tag>
              ),
            },
            {
              title: t("tencentAuth.fieldAuthMode"),
              render: (_, row) =>
                row.auth_mode ? (
                  <Tag color={row.credential_valid ? "green" : "default"}>
                    {authModeLabel(row.auth_mode, t)}
                  </Tag>
                ) : (
                  "—"
                ),
            },
            {
              title: t("adminSso.tencent.colLastLogin"),
              dataIndex: "last_login_at",
              render: (val: number | null) =>
                val ? formatServerDateTime(val, serverTimezone) : "—",
            },
          ]}
        />
      </div>
    </Spin>
  );
}
