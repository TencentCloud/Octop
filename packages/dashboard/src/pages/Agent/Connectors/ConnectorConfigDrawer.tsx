import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Form,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { message } from "@/utils/message";
import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useIsMobile } from "@/hooks/useIsMobile";
import { userCanAny, PERM } from "@/utils/permissions";
import { apiErrorMessage, probeErrorMessage } from "@/utils/apiError";
import { copyText } from "@/utils/copyText";
import {
  clearFormDraft,
  loadFormDraft,
  saveFormDraft,
} from "@/utils/formDraft";
import {
  connectorsApi,
  type ConnectorAuthInfo,
  type ConnectorCatalogEntry,
  type ConnectorCliInstallResult,
  type ConnectorInstance,
  type ConnectorInstanceDetail,
  type FeishuUserAuthStartResult,
} from "@/api/modules/connectors";
import {
  CALDAV_PROVIDERS,
  caldavProviderById,
  caldavProviderIdForUrl,
} from "./caldavProviders";
import {
  INLINE_CREDENTIAL_GUIDE_KINDS,
  HIDE_INLINE_FIELD_GUIDE_KINDS,
  mailProviderById,
} from "@/components/connectorDefs";
import { isGuidedConnector } from "./guidedConnectorUtils";
import { oauthCallbackSupported } from "./oauthCallback";
import { openExternalBrowserUrl } from "./openAuthWindow";
import {
  BROWSER_LOGIN_KINDS,
  BrowserLoginPhase,
  buildCredentials,
  customCredentialConfigChanged,
  hasFreshCredentialInput,
  isHostCliConnector,
  nextAvailableDisplayName,
  previewToFormValues,
  visibilityFields,
  visibilityFromDetail,
} from "./connectorConfigModel";
import { bindConnectorAuthFlows } from "./bindConnectorAuthFlows";
import { ConnectorConfigFields } from "./ConnectorConfigFields";
import { ConnectorConfigPreamble } from "./ConnectorConfigPreamble";
import { ConnectorConfigProbe } from "./ConnectorConfigProbe";

export function ConnectorConfigDrawer({
  open,
  entry,
  instance,
  existingDisplayNames,
  onClose,
  onSaved,
}: {
  open: boolean;
  entry: ConnectorCatalogEntry | null;
  instance: ConnectorInstance | null;
  existingDisplayNames?: Set<string>;
  onClose: () => void;
  onSaved: (created?: ConnectorInstance) => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const user = useCurrentUser();
  const canInstallCli = userCanAny(user, PERM.connectors);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [openingAuthorize, setOpeningAuthorize] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [authInfo, setAuthInfo] = useState<ConnectorAuthInfo | null>(null);
  const [instanceDetail, setInstanceDetail] =
    useState<ConnectorInstanceDetail | null>(null);
  const [probeResult, setProbeResult] = useState<
    { name: string; description: string }[] | null
  >(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [cliInfo, setCliInfo] = useState<ConnectorCliInstallResult | null>(
    null,
  );
  const [cliRefreshTick, setCliRefreshTick] = useState(0);
  const [installingCli, setInstallingCli] = useState(false);
  const [detectingLocalWeKnora, setDetectingLocalWeKnora] = useState(false);
  const [feishuUserAuth, setFeishuUserAuth] =
    useState<FeishuUserAuthStartResult | null>(null);
  const [feishuUserAuthBusy, setFeishuUserAuthBusy] = useState(false);
  const [feishuUserReady, setFeishuUserReady] = useState(false);
  const [feishuAuthNeedsReauth, setFeishuAuthNeedsReauth] = useState(false);
  const [feishuRefreshExpiresAt, setFeishuRefreshExpiresAt] = useState<
    string | null
  >(null);
  const [connectorVisibility, setConnectorVisibility] =
    useState<ResourceVisibilityMode>("owner");
  const [connectorGroupIds, setConnectorGroupIds] = useState<string[]>([]);
  const [browserLoginPhase, setBrowserLoginPhase] =
    useState<BrowserLoginPhase>("idle");
  const [browserLoginUrl, setBrowserLoginUrl] = useState<string | null>(null);
  const [browserLoginUserCode, setBrowserLoginUserCode] = useState<
    string | null
  >(null);
  const [browserLoginError, setBrowserLoginError] = useState<string | null>(
    null,
  );
  const browserLoginTokenRef = useRef(0);
  const browserLoginExtraRef = useRef<{
    token: string;
    refresh_token?: string;
    expires_in?: number;
    oauth_client_id?: string;
  } | null>(null);
  const existingDisplayNamesRef = useRef(existingDisplayNames);
  existingDisplayNamesRef.current = existingDisplayNames;

  useEffect(() => {
    return () => {
      browserLoginTokenRef.current += 1;
    };
  }, []);

  const hasStoredCredentials = Boolean(
    instanceDetail?.has_credentials ?? instance?.has_credentials,
  );
  const mailProvider = Form.useWatch("mail_provider", form) ?? "qq";
  const defaultOpen = Form.useWatch("default_open", form) === true;
  const selectedMailProvider = mailProviderById(String(mailProvider));
  const caldavProvider = caldavProviderById(
    String(Form.useWatch("caldav_provider", form) ?? "custom"),
  );
  const draftScope = entry
    ? instance
      ? `connector:${instance.instance_id}`
      : `connector:new:${entry.kind}`
    : "";
  const restoringDraftRef = useRef(false);

  const applyConnectorDraft = useCallback(() => {
    if (!draftScope) return;
    const rawDraft = loadFormDraft(draftScope);
    if (!rawDraft) return;
    const draft = { ...rawDraft };
    if (entry?.auth_kind === "custom_fields") {
      for (const field of entry.credential_fields ?? []) {
        if (field.field_type !== "url") continue;
        const val = String(draft[field.key] ?? "").trim();
        if (val && !/^https?:\/\//i.test(val)) {
          delete draft[field.key];
        }
      }
    }
    restoringDraftRef.current = true;
    form.setFieldsValue(draft);
    restoringDraftRef.current = false;
  }, [draftScope, entry, form]);

  useEffect(() => {
    browserLoginTokenRef.current += 1;
    browserLoginExtraRef.current = null;
    setBrowserLoginPhase("idle");
    setBrowserLoginUrl(null);
    setBrowserLoginUserCode(null);
    setBrowserLoginError(null);
    if (!open || !entry) return;
    setShowManual(false);
    setAuthInfo(null);
    setInstanceDetail(null);
    setProbeResult(null);
    setCliInfo(null);
    setFeishuUserAuth(null);
    setFeishuUserReady(false);
    setFeishuAuthNeedsReauth(false);
    setFeishuRefreshExpiresAt(null);
    form.resetFields();
    form.setFieldsValue({
      display_name: instance
        ? instance.display_name
        : nextAvailableDisplayName(entry.name, existingDisplayNamesRef.current),
      description: entry.description,
      default_open: false,
    });
    setConnectorVisibility("owner");
    setConnectorGroupIds([]);

    void connectorsApi
      .authInfo(entry.kind)
      .then(setAuthInfo)
      .catch(() => {
        setAuthInfo({
          authorize_url: entry.quick_auth_url ?? null,
          login_url: entry.login_url ?? null,
          guide_url: entry.guide_url ?? entry.doc_url ?? null,
          manual_url:
            entry.manual_url ?? entry.guide_url ?? entry.doc_url ?? null,
          auth_hint: entry.auth_hint ?? null,
        });
      });

    if (isHostCliConnector(entry.kind)) {
      void connectorsApi
        .cliStatus(entry.kind)
        .then(setCliInfo)
        .catch(() => {
          setCliInfo(null);
        });
    }

    if (instance) {
      setLoadingDetail(true);
      void connectorsApi
        .getInstance(instance.instance_id)
        .then((detail) => {
          setInstanceDetail(detail);
          form.setFieldsValue(previewToFormValues(entry, detail));
          const next = visibilityFromDetail(detail);
          setConnectorVisibility(next.visibility);
          setConnectorGroupIds(next.groupIds);
          if (detail.credentials_preview?.oauth_configured) {
            setShowManual(false);
          }
          if (detail.credentials_preview?.user_auth_configured) {
            const needs =
              detail.credentials_preview.user_auth_needs_reauth === true ||
              detail.credentials_preview.user_auth_valid === false;
            setFeishuAuthNeedsReauth(needs);
            setFeishuUserReady(!needs);
            setFeishuRefreshExpiresAt(
              detail.credentials_preview.user_refresh_expires_at ?? null,
            );
          }
          applyConnectorDraft();
        })
        .catch(() => {
          form.setFieldsValue({
            display_name: instance.display_name || entry.name,
            description: instance.description || entry.description,
            default_open: instance.default_open === true,
          });
          const next = visibilityFromDetail(instance);
          setConnectorVisibility(next.visibility);
          setConnectorGroupIds(next.groupIds);
          applyConnectorDraft();
        })
        .finally(() => setLoadingDetail(false));
    } else {
      applyConnectorDraft();
    }
  }, [open, entry, instance, form, applyConnectorDraft]);

  const openUrl = (url: string | null | undefined) => {
    if (!url) return;
    openExternalBrowserUrl(url);
  };

  const handleOpenAuthorize = async () => {
    if (!entry) return;
    setOpeningAuthorize(true);
    try {
      const { authorize_url } = await connectorsApi.authorizeUrl(entry.kind);
      if (!authorize_url) {
        message.error(t("connectors.authUrlMissing", "无法获取授权页地址"));
        return;
      }
      openUrl(authorize_url);
    } catch (e) {
      console.error(e);
      message.error(
        apiErrorMessage(e, t("connectors.authUrlFailed", "打开授权页失败"), t),
      );
    } finally {
      setOpeningAuthorize(false);
    }
  };

  const handleOpenLogin = () => {
    openUrl(authInfo?.login_url);
  };

  const handleCopyInstallCommand = async (command: string) => {
    const ok = await copyText(command);
    if (ok) {
      message.success(t("connectors.cliInstallCopied", "安装命令已复制"));
    } else {
      message.error(
        t("connectors.clipboardDenied", "无法读取剪贴板，请手动粘贴"),
      );
    }
  };

  const syncCaldavText = (id: string) => {
    if (!entry || instance) return;
    const textFor = (providerId: string) =>
      providerId === "custom"
        ? { name: entry.name, description: entry.description }
        : {
            name: t(`connectors.caldavProviderNames.${providerId}`),
            description: t(
              `connectors.caldavProviderDescriptions.${providerId}`,
            ),
          };
    const unique = (name: string) =>
      nextAvailableDisplayName(name, existingDisplayNamesRef.current);
    const generated = CALDAV_PROVIDERS.map((item) => textFor(item.id));
    const next = textFor(id);
    const name = String(form.getFieldValue("display_name") ?? "");
    const description = String(form.getFieldValue("description") ?? "");
    if (!name || generated.some((item) => unique(item.name) === name)) {
      form.setFieldsValue({ display_name: unique(next.name) });
    }
    if (
      !description ||
      generated.some((item) => item.description === description)
    ) {
      form.setFieldsValue({ description: next.description });
    }
  };

  const applyCaldavProvider = (id: string) => {
    const { url } = caldavProviderById(id);
    const current = String(form.getFieldValue("url") ?? "");
    const typed = caldavProviderIdForUrl(current) === "custom";
    // Keep a hand-typed address when switching to a provider without a fixed one.
    if (url || !typed) form.setFieldsValue({ url });
    syncCaldavText(id);
    if (draftScope) saveFormDraft(draftScope, form.getFieldsValue(true));
  };

  const handleRefreshCliStatus = async () => {
    if (!entry || !isHostCliConnector(entry.kind)) return;
    try {
      const status = await connectorsApi.cliStatus(entry.kind);
      setCliInfo(status);
      setCliRefreshTick((tick) => tick + 1);
      if (status.installed) {
        message.success(
          t("connectors.cliAlreadyInstalled", {
            binary: status.binary,
            defaultValue: `${status.binary} 已安装`,
          }),
        );
      }
    } catch (e) {
      console.error(e);
      message.error(
        apiErrorMessage(
          e,
          t("connectors.cliInstallFailed", "主机 CLI 安装失败"),
          t,
        ),
      );
    }
  };

  const handleInstallCli = async () => {
    if (!entry || !isHostCliConnector(entry.kind) || installingCli) return;
    const canUpgradeNpm = Boolean(cliInfo?.installed && cliInfo.npm_package);
    if (cliInfo?.installed && !canUpgradeNpm) {
      await handleRefreshCliStatus();
      return;
    }
    setInstallingCli(true);
    try {
      const result = await connectorsApi.installCli(
        entry.kind,
        canUpgradeNpm ? { upgrade: true } : undefined,
      );
      setCliInfo(result);
      setCliRefreshTick((tick) => tick + 1);
      if (result.ok) {
        const key = canUpgradeNpm
          ? "connectors.cliUpgradeSuccess"
          : result.already_installed
            ? "connectors.cliAlreadyInstalled"
            : "connectors.cliInstallSuccess";
        message.success(
          t(key, { binary: result.binary, version: result.version ?? "" }),
        );
      } else {
        message.error(
          result.error ?? t("connectors.cliInstallFailed", "主机 CLI 安装失败"),
        );
      }
    } catch (e) {
      console.error(e);
      message.error(
        apiErrorMessage(
          e,
          t("connectors.cliInstallFailed", "主机 CLI 安装失败"),
          t,
        ),
      );
    } finally {
      setInstallingCli(false);
    }
  };

  const buildCredentialsWithBrowserLogin = (
    targetEntry: ConnectorCatalogEntry,
    values: Record<string, unknown>,
  ): Record<string, unknown> => {
    const credentials = buildCredentials(targetEntry, values);
    const extra = browserLoginExtraRef.current;
    if (
      targetEntry.kind === "cnb" &&
      extra &&
      extra.refresh_token &&
      credentials.token === extra.token
    ) {
      credentials.refresh_token = extra.refresh_token;
      if (extra.expires_in) credentials.expires_in = extra.expires_in;
      if (extra.oauth_client_id) {
        credentials.oauth_client_id = extra.oauth_client_id;
      }
    }
    return credentials;
  };

  const handleProbe = async () => {
    if (!entry) return;
    const values = form.getFieldsValue();
    const preview = instanceDetail?.credentials_preview ?? {};
    const freshSecret = hasFreshCredentialInput(entry, values);
    const feishuAppIdChanged =
      entry.kind === "feishu-cli" &&
      Boolean(preview.app_id) &&
      String(values.app_id ?? "").trim() !==
        String(preview.app_id ?? "").trim();
    const wecomBotIdChanged =
      entry.kind === "wecom-cli" &&
      Boolean(preview.bot_id) &&
      String(values.bot_id ?? "").trim() !==
        String(preview.bot_id ?? "").trim();
    const customConfigChanged = customCredentialConfigChanged(
      entry,
      values,
      preview,
    );
    const customHasStoredSecret = (entry.credential_fields ?? []).some(
      (field) => field.secret && preview[`${field.key}_configured`] === true,
    );
    const identityChanged =
      feishuAppIdChanged || wecomBotIdChanged || customConfigChanged;
    if (
      identityChanged &&
      !freshSecret &&
      (entry.auth_kind !== "custom_fields" || customHasStoredSecret)
    ) {
      message.warning(
        entry.kind === "feishu-cli"
          ? t(
              "connectors.probeNeedSecretAfterAppIdChange",
              "App ID 已修改，请填写 App Secret 后再探测",
            )
          : entry.kind === "wecom-cli"
            ? t(
                "connectors.probeNeedSecretAfterBotIdChange",
                "Bot ID 已修改，请填写 Secret 后再探测",
              )
            : t(
                "connectors.probeNeedSecretAfterConfigChange",
                "连接配置已修改，请重新填写密钥后再探测",
              ),
      );
      return;
    }
    const freshInput = freshSecret || identityChanged;
    // Only reuse saved creds when the form still matches the stored identity.
    const canUseStored = hasStoredCredentials && instance && !freshInput;

    if (!canUseStored) {
      try {
        await form.validateFields();
      } catch {
        message.warning(
          t("connectors.probeNeedConfig", "请先填写连接配置后再探测"),
        );
        return;
      }
    }

    setProbing(true);
    setProbeResult(null);
    try {
      const r = canUseStored
        ? await connectorsApi.testInstance(instance.instance_id)
        : await connectorsApi.testCredentials({
            kind: entry.kind,
            credentials: buildCredentialsWithBrowserLogin(entry, values),
          });
      if (r.ok) {
        const tools = r.tools ?? [];
        setProbeResult(tools);
        if (canUseStored) {
          message.success(
            t(
              "connectors.probeUsedStoredCredentials",
              "探测通过（使用已保存的凭证）",
            ),
          );
        }
      } else {
        setProbeResult(null);
        message.error(
          probeErrorMessage(r, t("connectors.probeFailed", "探测失败"), t),
        );
      }
    } catch (e) {
      console.error(e);
      message.error(
        apiErrorMessage(e, t("connectors.probeFailed", "探测失败"), t),
      );
    } finally {
      setProbing(false);
    }
  };

  const handleSubmit = async () => {
    if (!entry) return;
    try {
      await form.validateFields();
    } catch {
      return;
    }
    const values = form.getFieldsValue();
    if (entry.auth_kind === "oauth2") {
      const token = String(values.access_token ?? "").trim();
      const apiKey =
        entry.kind === "qcc" ? String(values.api_key ?? "").trim() : "";
      if (!hasStoredCredentials && !token && !apiKey) {
        message.warning(
          entry.kind === "qcc"
            ? t(
                "connectors.qccNeedAuthOrKey",
                "请先完成一键授权，或填写 API Key",
              )
            : t("connectors.oauthNeedToken", "请先完成授权或手动填写 Token"),
        );
        return;
      }
    }
    if (connectorVisibility === "groups" && connectorGroupIds.length === 0) {
      message.error(t("resourceVisibility.needGroup"));
      return;
    }
    setSaving(true);
    try {
      const payload = buildCredentialsWithBrowserLogin(entry, values);
      const share = visibilityFields(connectorVisibility, connectorGroupIds);
      if (instance) {
        await connectorsApi.patchInstance(instance.instance_id, {
          display_name: values.display_name as string,
          description: values.description as string,
          credentials: payload,
          default_open: values.default_open === true,
          ...share,
        });
      } else {
        const created = await connectorsApi.createInstance({
          kind: entry.kind,
          display_name: values.display_name as string,
          description: values.description as string,
          credentials: payload,
          default_open: values.default_open === true,
          ...share,
        });
        if (entry.kind === "agently-cli" || entry.kind === "dingtalk-cli") {
          clearFormDraft(draftScope);
          message.success(t("connectors.createSuccess", "连接器已创建"));
          onSaved(created);
          return;
        }
      }
      message.success(
        instance
          ? t("connectors.saveSuccess", "连接器已保存")
          : t("connectors.createSuccess", "连接器已创建"),
      );
      clearFormDraft(draftScope);
      onSaved();
      onClose();
    } catch (e) {
      console.error(e);
      message.error(
        apiErrorMessage(e, t("connectors.createFailed", "创建失败"), t),
      );
    } finally {
      setSaving(false);
    }
  };

  if (!entry) return null;

  const hasOAuthPopup =
    entry.auth_kind === "oauth2" &&
    entry.oauth_ready &&
    oauthCallbackSupported();
  const isBrowserLoginKind = BROWSER_LOGIN_KINDS.has(entry.kind);
  const hasAuthorizeUrl = Boolean(authInfo?.authorize_url);
  const hasLoginUrl = Boolean(authInfo?.login_url);
  const guideUrl = authInfo?.guide_url ?? entry.guide_url ?? entry.doc_url;
  const manualUrl = authInfo?.manual_url ?? entry.manual_url ?? guideUrl;
  const catalogAuthHint = authInfo?.auth_hint ?? entry.auth_hint;
  const authHint =
    entry.kind === "qcc" && !hasOAuthPopup
      ? t(
          "connectors.qccApiKeyOnlyHint",
          "当前环境无法完成 OAuth 回调。请打开授权页获取 API Key，粘贴后探测并保存。",
        )
      : catalogAuthHint;
  const guidedKind = isGuidedConnector(entry.kind) ? entry.kind : null;

  const preview = instanceDetail?.credentials_preview;
  const secretRequired = !hasStoredCredentials;
  const hideTopAuth = entry
    ? INLINE_CREDENTIAL_GUIDE_KINDS.has(entry.kind)
    : false;
  const hideFieldGuide = entry
    ? HIDE_INLINE_FIELD_GUIDE_KINDS.has(entry.kind)
    : false;
  const hideGuideLink =
    hideTopAuth ||
    Boolean(entry?.quick_auth_url && guideUrl === entry.quick_auth_url);

  const {
    handleFeishuUserAuthStart,
    handleFeishuUserAuthComplete,
    cancelBrowserLogin,
    handleStartBrowserLogin,
    handlePasteToken,
    handleGuidedPaste,
    handleDetectLocalWeKnora,
    handleOAuth,
  } = bindConnectorAuthFlows({
    entry,
    form,
    instance,
    onClose,
    onSaved,
    t,
    authorizing,
    setAuthorizing,
    detectingLocalWeKnora,
    setDetectingLocalWeKnora,
    feishuUserAuth,
    setFeishuUserAuth,
    feishuUserAuthBusy,
    setFeishuUserAuthBusy,
    setFeishuUserReady,
    setFeishuAuthNeedsReauth,
    connectorVisibility,
    connectorGroupIds,
    browserLoginPhase,
    setBrowserLoginPhase,
    setBrowserLoginUrl,
    setBrowserLoginUserCode,
    setBrowserLoginError,
    browserLoginTokenRef,
    browserLoginExtraRef,
    hasStoredCredentials,
    draftScope,
    openUrl,
  });
  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {instance
              ? t("connectors.editConnection", {
                  name: entry.name,
                  defaultValue: `编辑 ${entry.name} 连接器`,
                })
              : t("connectors.createConnection", {
                  name: entry.name,
                  defaultValue: `创建 ${entry.name} 连接器`,
                })}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          <div className="flex flex-col gap-0">
            <ConnectorConfigPreamble
              model={{
                open,
                entry,
                instance,
                onSaved,
                canInstallCli,
                authorizing,
                openingAuthorize,
                setInstanceDetail,
                loadingDetail,
                cliInfo,
                cliRefreshTick,
                installingCli,
                detectingLocalWeKnora,
                browserLoginPhase,
                browserLoginUrl,
                browserLoginUserCode,
                browserLoginError,
                openUrl,
                handleOpenAuthorize,
                handleOpenLogin,
                handleCopyInstallCommand,
                handleInstallCli,
                hasOAuthPopup,
                isBrowserLoginKind,
                hasAuthorizeUrl,
                hasLoginUrl,
                guideUrl,
                authHint,
                guidedKind,
                hideTopAuth,
                hideGuideLink,
                cancelBrowserLogin,
                handleStartBrowserLogin,
                handlePasteToken,
                handleGuidedPaste,
                handleDetectLocalWeKnora,
                handleOAuth,
              }}
            />
            <Form
              form={form}
              layout="vertical"
              autoComplete="off"
              onValuesChange={(changed, all) => {
                if (entry.kind === "caldav" && changed.url !== undefined) {
                  const id = caldavProviderIdForUrl(String(changed.url));
                  form.setFieldValue("caldav_provider", id);
                  syncCaldavText(id);
                }
                if (!restoringDraftRef.current && draftScope) {
                  saveFormDraft(
                    draftScope,
                    all as unknown as Record<string, unknown>,
                  );
                }
              }}
            >
              <ConnectorConfigFields
                model={{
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
                }}
              />
            </Form>

            <ConnectorConfigProbe probeResult={probeResult} />
          </div>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            icon={<Activity size={14} />}
            loading={probing}
            disabled={entry.kind === "agently-cli" && !hasStoredCredentials}
            onClick={() => void handleProbe()}
          >
            {t("connectors.probe", "探测")}
          </Button>
          <Button
            type="primary"
            loading={saving}
            onClick={() => void handleSubmit()}
          >
            {t("common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
