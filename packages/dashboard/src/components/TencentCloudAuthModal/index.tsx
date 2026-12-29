import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Tabs,
  Tag,
  Typography,
} from "@octop/ui";
import {
  ExternalLink,
  KeyRound,
  LogIn,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  tencentCloudAuthApi,
  type TencentAuthMode,
  type TencentCamMode,
  type TencentCamPayload,
  type TencentCloudAccountStatus,
  type TencentLoginResponse,
  type TencentOAuthFlow,
} from "../../api/modules/tencentCloudAuth";
import { apiErrorMessage } from "../../utils/apiError";
import { openSsoPopup } from "../../utils/ssoPopup";
import tencentCloudIcon from "../../assets/providers/tencent-cloud.svg";

export interface TencentCloudAuthModalProps {
  open: boolean;
  mode: "login" | "bind";
  allowOauth?: boolean;
  allowCam?: boolean;
  oauthFlow?: TencentOAuthFlow;
  showTccliImport?: boolean;
  status?: TencentCloudAccountStatus | null;
  onClose: () => void;
  onLoginSuccess?: (res: TencentLoginResponse) => void | Promise<void>;
  onBindSuccess?: (status: TencentCloudAccountStatus) => void | Promise<void>;
  onUnbindSuccess?: () => void | Promise<void>;
}

interface CamFormValues {
  secret_id: string;
  secret_key: string;
  token?: string;
  role_arn?: string;
  external_id?: string;
  role_session_name?: string;
  duration_seconds?: number;
  mirror_tccli?: boolean;
}

const ROLE_ARN_PATTERN = /^qcs::cam::uin\/\d+:roleName\/[\w+=,.@/-]{1,128}$/;

function formatRemaining(
  seconds: number | null | undefined,
  t: (k: string) => string,
): string {
  if (seconds == null) return t("tencentAuth.permanent");
  if (seconds <= 0) return "0 min";
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export function authModeLabel(
  mode: TencentAuthMode | undefined,
  t: (key: string) => string,
): string {
  if (mode === "cam_aksk") return t("tencentAuth.modeCamAksk");
  if (mode === "cam_sts") return t("tencentAuth.modeCamSts");
  if (mode === "cam_role") return t("tencentAuth.modeCamRole");
  return t("tencentAuth.modeOauth");
}

export function identityTypeLabel(
  type: string | undefined,
  t: (key: string) => string,
): string {
  if (type === "Root") return t("tencentAuth.identityRoot");
  if (type === "CAMRole") return t("tencentAuth.identityRole");
  if (type === "FederatedUser") return t("tencentAuth.identityFederated");
  return t("tencentAuth.identitySubUser");
}

export default function TencentCloudAuthModal({
  open,
  mode,
  allowOauth = true,
  allowCam = true,
  oauthFlow = "tccli",
  showTccliImport = true,
  status = null,
  onClose,
  onLoginSuccess,
  onBindSuccess,
  onUnbindSuccess,
}: TencentCloudAuthModalProps) {
  const { t } = useTranslation();
  const [camForm] = Form.useForm<CamFormValues>();
  const [activeTab, setActiveTab] = useState<"oauth" | "cam">(
    allowOauth ? "oauth" : "cam",
  );
  const [camMode, setCamMode] = useState<TencentCamMode>("cam_aksk");
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authUrl, setAuthUrl] = useState("");
  const [authState, setAuthState] = useState("");
  const [code, setCode] = useState("");

  useEffect(() => {
    if (!open) return;
    setSwitching(false);
    setAuthUrl("");
    setAuthState("");
    setCode("");
    setActiveTab(allowOauth ? "oauth" : "cam");
    camForm.resetFields();
  }, [open, allowOauth, camForm]);

  const showConnectedView =
    mode === "bind" && Boolean(status?.authorized) && !switching;

  const startOauth = async () => {
    setBusy(true);
    let popup: Window | null = null;
    if (oauthFlow === "callback") {
      popup = openSsoPopup();
    }
    try {
      let started;
      if (mode === "login") {
        started = await tencentCloudAuthApi.startOauthLogin("/chat");
      } else {
        started = await tencentCloudAuthApi.startOauthBind("/chat");
      }
      if (started.flow === "callback") {
        let reused = false;
        if (popup) {
          if (!popup.closed) {
            popup.location.href = started.auth_url;
            reused = true;
          }
        }
        if (!reused) {
          if (popup) popup.close();
          window.open(started.auth_url, "_blank", "noopener,noreferrer");
        }
        message.info(t("tencentAuth.callbackOpened"));
      } else {
        if (popup) popup.close();
        setAuthUrl(started.auth_url);
        setAuthState(started.state);
        window.open(started.auth_url, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      popup?.close();
      message.error(apiErrorMessage(error, t("cloud.authFailed"), t));
    }
    setBusy(false);
  };

  const submitOauthCode = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      message.warning(t("cloud.pasteFirst"));
      return;
    }
    if (!authState) {
      message.warning(t("tencentAuth.stateExpired"));
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        const res = await tencentCloudAuthApi.completeOauthLogin(
          trimmed,
          authState,
        );
        message.success(t("tencentAuth.loginSuccess"));
        onClose();
        if (onLoginSuccess) await onLoginSuccess(res);
      } else {
        const next = await tencentCloudAuthApi.completeOauthBind(
          trimmed,
          authState,
        );
        message.success(t("cloud.authSuccess"));
        setSwitching(false);
        onClose();
        if (onBindSuccess) await onBindSuccess(next);
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("cloud.authFailed"), t));
    }
    setBusy(false);
  };

  const submitFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        message.warning(t("cloud.clipboardEmpty"));
        return;
      }
      setCode(text.trim());
      await submitOauthCode(text);
    } catch {
      message.info(t("cloud.clipboardDenied"));
    }
  };

  const handleImportTccli = async () => {
    setBusy(true);
    try {
      const next = await tencentCloudAuthApi.importFromTccli();
      message.success(t("cloud.importSuccess"));
      onClose();
      if (onBindSuccess) await onBindSuccess(next);
    } catch (error) {
      message.error(apiErrorMessage(error, t("cloud.importFailed"), t));
    }
    setBusy(false);
  };

  const handleCamSubmit = async (values: CamFormValues) => {
    const payload: TencentCamPayload = {
      mode: camMode,
      secret_id: values.secret_id.trim(),
      secret_key: values.secret_key.trim(),
      token: camMode === "cam_sts" ? (values.token ?? "").trim() : undefined,
      role_arn:
        camMode === "cam_role" ? (values.role_arn ?? "").trim() : undefined,
      external_id:
        camMode === "cam_role"
          ? (values.external_id ?? "").trim() || undefined
          : undefined,
      role_session_name:
        camMode === "cam_role"
          ? (values.role_session_name ?? "").trim() || undefined
          : undefined,
      duration_seconds:
        camMode === "cam_role" ? values.duration_seconds || 7200 : undefined,
      mirror_tccli:
        camMode === "cam_aksk" ? Boolean(values.mirror_tccli) : false,
    };
    setBusy(true);
    try {
      if (mode === "login") {
        const res = await tencentCloudAuthApi.loginWithCam(payload);
        message.success(t("tencentAuth.loginSuccess"));
        onClose();
        if (onLoginSuccess) await onLoginSuccess(res);
      } else {
        const next = await tencentCloudAuthApi.bindCam(payload);
        message.success(t("tencentAuth.camBindSuccess"));
        setSwitching(false);
        onClose();
        if (onBindSuccess) await onBindSuccess(next);
      }
    } catch (error) {
      message.error(apiErrorMessage(error, t("cloud.authFailed"), t));
    }
    setBusy(false);
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      const next = await tencentCloudAuthApi.refreshAccount();
      if (next.authorized) {
        message.success(t("cloud.refreshSuccess"));
      } else {
        let warnMsg = t("cloud.refreshFailed");
        if (next.error) warnMsg = next.error;
        message.warning(warnMsg);
      }
      if (onBindSuccess) await onBindSuccess(next);
    } catch (error) {
      message.error(apiErrorMessage(error, t("cloud.refreshFailed"), t));
    }
    setBusy(false);
  };

  const handleDisconnect = async (unlinkLogin: boolean) => {
    setBusy(true);
    const successMsg = unlinkLogin
      ? t("tencentAuth.unlinkedSuccess")
      : t("tencentAuth.disconnectedSuccess");
    try {
      await tencentCloudAuthApi.unbindAccount(unlinkLogin);
      message.success(successMsg);
      onClose();
      if (onUnbindSuccess) await onUnbindSuccess();
    } catch (error) {
      message.error(apiErrorMessage(error, t("account.ssoUnbindFailed"), t));
    }
    setBusy(false);
  };

  const oauthBody = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        message={t("tencentAuth.oauthIntroTitle")}
        description={t("tencentAuth.oauthIntroDesc")}
      />
      <Space wrap>
        <Button
          type="primary"
          icon={<LogIn size={14} />}
          loading={busy}
          onClick={() => void startOauth()}
        >
          {t("tencentAuth.oauthStartBtn")}
        </Button>
        {mode === "bind" && showTccliImport ? (
          <Button loading={busy} onClick={() => void handleImportTccli()}>
            {t("cloud.importTccli")}
          </Button>
        ) : null}
      </Space>
      {authUrl ? (
        <>
          <Typography.Text type="secondary">
            {t("cloud.authSteps")}
          </Typography.Text>
          <Space wrap>
            <Button
              icon={<ExternalLink size={14} />}
              onClick={() =>
                window.open(authUrl, "_blank", "noopener,noreferrer")
              }
            >
              {t("cloud.reopen")}
            </Button>
            <Button
              type="primary"
              loading={busy}
              onClick={() => void submitFromClipboard()}
            >
              {t("cloud.doneCopied")}
            </Button>
          </Space>
          <Input.TextArea
            rows={3}
            value={code}
            placeholder={t("cloud.pastePlaceholder")}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button
            loading={busy}
            onClick={() => void submitOauthCode(code)}
            disabled={!code.trim()}
          >
            {mode === "login"
              ? t("tencentAuth.submitLogin")
              : t("cloud.submit")}
          </Button>
        </>
      ) : null}
    </Space>
  );

  const camBody = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        message={t("tencentAuth.camIntroTitle")}
        description={t("tencentAuth.camIntroDesc")}
      />
      <Segmented
        block
        value={camMode}
        onChange={(value) => setCamMode(value as TencentCamMode)}
        options={[
          { label: t("tencentAuth.camModeAksk"), value: "cam_aksk" },
          { label: t("tencentAuth.camModeSts"), value: "cam_sts" },
          { label: t("tencentAuth.camModeRole"), value: "cam_role" },
        ]}
      />
      <Form<CamFormValues>
        form={camForm}
        layout="vertical"
        requiredMark={false}
        initialValues={{ duration_seconds: 7200, mirror_tccli: false }}
        onFinish={(values) => void handleCamSubmit(values)}
      >
        <Form.Item
          name="secret_id"
          label={
            camMode === "cam_role"
              ? t("tencentAuth.baseSecretId")
              : t("tencentAuth.secretId")
          }
          rules={[
            { required: true, message: t("tencentAuth.secretIdRequired") },
          ]}
        >
          <Input autoComplete="off" placeholder="AKID..." />
        </Form.Item>
        <Form.Item
          name="secret_key"
          label={
            camMode === "cam_role"
              ? t("tencentAuth.baseSecretKey")
              : t("tencentAuth.secretKey")
          }
          rules={[
            { required: true, message: t("tencentAuth.secretKeyRequired") },
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        {camMode === "cam_sts" ? (
          <Form.Item
            name="token"
            label={t("tencentAuth.stsToken")}
            rules={[
              { required: true, message: t("tencentAuth.stsTokenRequired") },
            ]}
          >
            <Input.TextArea
              rows={2}
              placeholder={t("tencentAuth.stsTokenPlaceholder")}
            />
          </Form.Item>
        ) : null}
        {camMode === "cam_role" ? (
          <>
            <Form.Item
              name="role_arn"
              label={t("tencentAuth.roleArn")}
              rules={[
                { required: true, message: t("tencentAuth.roleArnRequired") },
                {
                  pattern: ROLE_ARN_PATTERN,
                  message: t("tencentAuth.roleArnInvalid"),
                },
              ]}
            >
              <Input placeholder="qcs::cam::uin/100012345678:roleName/octop-ops" />
            </Form.Item>
            <Space style={{ width: "100%" }} size={12} align="start">
              <Form.Item
                name="external_id"
                label={t("tencentAuth.externalId")}
                style={{ flex: 1, marginBottom: 12 }}
              >
                <Input placeholder={t("tencentAuth.optional")} />
              </Form.Item>
              <Form.Item
                name="duration_seconds"
                label={t("tencentAuth.durationSeconds")}
                style={{ width: 160, marginBottom: 12 }}
              >
                <InputNumber
                  min={900}
                  max={43200}
                  step={900}
                  style={{ width: "100%" }}
                />
              </Form.Item>
            </Space>
          </>
        ) : null}
        {camMode === "cam_aksk" ? (
          <Form.Item
            name="mirror_tccli"
            valuePropName="checked"
            extra={t("tencentAuth.mirrorTccliHint")}
          >
            <Checkbox>{t("tencentAuth.mirrorTccliLabel")}</Checkbox>
          </Form.Item>
        ) : null}
        <Button
          type="primary"
          htmlType="submit"
          block
          icon={<KeyRound size={15} />}
          loading={busy}
        >
          {mode === "login"
            ? t("tencentAuth.camLoginBtn")
            : t("tencentAuth.camBindBtn")}
        </Button>
      </Form>
    </Space>
  );

  const tabItems = [
    ...(allowOauth
      ? [
          {
            key: "oauth",
            label: t("tencentAuth.tabOauth"),
            children: oauthBody,
          },
        ]
      : []),
    ...(allowCam
      ? [
          {
            key: "cam",
            label: t("tencentAuth.tabCam"),
            children: camBody,
          },
        ]
      : []),
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={540}
      destroyOnHidden
      title={
        <Space size={8}>
          <img
            src={tencentCloudIcon}
            alt=""
            width={18}
            height={18}
            draggable={false}
          />
          <span>
            {mode === "login"
              ? t("tencentAuth.loginModalTitle")
              : t("tencentAuth.bindModalTitle")}
          </span>
        </Space>
      }
    >
      {showConnectedView && status ? (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Alert
            type="success"
            showIcon
            icon={<ShieldCheck size={16} />}
            message={t("cloud.authorized")}
            description={
              status.expires_at
                ? `${t("cloud.remaining")} ${formatRemaining(
                    status.remaining_seconds,
                    t,
                  )}`
                : t("tencentAuth.permanentDesc")
            }
          />
          <Descriptions size="small" bordered column={1}>
            <Descriptions.Item label={t("tencentAuth.fieldAuthMode")}>
              <Tag color="blue">{authModeLabel(status.auth_mode, t)}</Tag>
              {status.sso_linked ? (
                <Tag color="green">{t("tencentAuth.loginLinkedTag")}</Tag>
              ) : null}
            </Descriptions.Item>
            {status.identity ? (
              <>
                <Descriptions.Item label={t("tencentAuth.fieldRootUin")}>
                  <Typography.Text code>
                    {status.identity.account_id}
                  </Typography.Text>
                </Descriptions.Item>
                <Descriptions.Item label={t("tencentAuth.fieldIdentityType")}>
                  <Tag>
                    {identityTypeLabel(status.identity.identity_type, t)}
                  </Tag>
                  {status.identity.user_id &&
                  status.identity.user_id !== status.identity.account_id ? (
                    <Typography.Text type="secondary">
                      {status.identity.user_id}
                    </Typography.Text>
                  ) : null}
                </Descriptions.Item>
              </>
            ) : null}
            {status.role_arn ? (
              <Descriptions.Item label={t("tencentAuth.roleArn")}>
                <Typography.Text code>{status.role_arn}</Typography.Text>
              </Descriptions.Item>
            ) : null}
            {status.secret_id_masked ? (
              <Descriptions.Item label={t("tencentAuth.fieldSecretId")}>
                <Typography.Text code>
                  {status.secret_id_masked}
                </Typography.Text>
              </Descriptions.Item>
            ) : null}
          </Descriptions>
          {status.tccli_mirror === "failed" ? (
            <Alert
              type="warning"
              showIcon
              message={t("cloud.tccliMirrorFailed")}
              description={t("cloud.tccliMirrorFailedHint")}
            />
          ) : null}
          <Space wrap>
            <Button
              icon={<RefreshCw size={14} />}
              loading={busy}
              onClick={() => void handleRefresh()}
            >
              {status.can_refresh
                ? t("cloud.renew")
                : t("tencentAuth.reverify")}
            </Button>
            <Button onClick={() => setSwitching(true)}>
              {t("tencentAuth.switchMethod")}
            </Button>
            <Button
              danger
              loading={busy}
              onClick={() => void handleDisconnect(false)}
            >
              {t("cloud.logout")}
            </Button>
            {status.sso_linked && status.can_unbind_sso ? (
              <Popconfirm
                title={t("tencentAuth.unlinkConfirm")}
                onConfirm={() => void handleDisconnect(true)}
              >
                <Button danger type="text" loading={busy}>
                  {t("tencentAuth.unlinkLogin")}
                </Button>
              </Popconfirm>
            ) : null}
          </Space>
        </Space>
      ) : tabItems.length > 1 ? (
        <Tabs
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key as "oauth" | "cam")}
          items={tabItems}
        />
      ) : (
        (tabItems[0]?.children ?? oauthBody)
      )}
    </Modal>
  );
}
