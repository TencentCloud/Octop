import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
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
import { copyText } from "@/utils/copyText";
import { saveFormDraft } from "@/utils/formDraft";
import {
  type ConnectorAuthInfo,
  type ConnectorCatalogEntry,
  type ConnectorCliInstallResult,
  type ConnectorInstance,
  type ConnectorInstanceDetail,
  type FeishuUserAuthStartResult,
} from "@/api/modules/connectors";
import { caldavProviderById, caldavProviderIdForUrl } from "./caldavProviders";
import { mailProviderById } from "@/components/connectorDefs";
import { openExternalBrowserUrl } from "./openAuthWindow";
import {
  BrowserLoginPhase,
  nextAvailableDisplayName,
} from "./connectorConfigModel";
import {
  deriveConnectorAuthMeta,
  loadConnectorDrawerData,
  readSanitizedConnectorDraft,
} from "./connectorConfigLoad";
import {
  applyCaldavProviderChoice,
  runConnectorProbe,
  runConnectorSubmit,
  syncCaldavDraftText,
} from "./connectorConfigActions";
import {
  installConnectorCli,
  openConnectorAuthorizePage,
} from "./connectorConfigCli";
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
  const resolveInitialDisplayName = useEffectEvent((name: string) =>
    nextAvailableDisplayName(name, existingDisplayNames),
  );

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
    const draft = readSanitizedConnectorDraft(draftScope, entry);
    if (!draft) return;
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
        : resolveInitialDisplayName(entry.name),
      description: entry.description,
      default_open: false,
    });
    setConnectorVisibility("owner");
    setConnectorGroupIds([]);

    loadConnectorDrawerData({
      entry,
      instance,
      form,
      applyConnectorDraft,
      setAuthInfo,
      setCliInfo,
      setLoadingDetail,
      setInstanceDetail,
      setConnectorVisibility,
      setConnectorGroupIds,
      setShowManual,
      setFeishuAuthNeedsReauth,
      setFeishuUserReady,
      setFeishuRefreshExpiresAt,
    });
  }, [open, entry, instance, form, applyConnectorDraft]);

  const openUrl = (url: string | null | undefined) => {
    if (!url) return;
    openExternalBrowserUrl(url);
  };

  const handleOpenAuthorize = () =>
    openConnectorAuthorizePage({
      entry,
      setOpeningAuthorize,
      openUrl,
      t,
    });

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

  const syncCaldavText = (id: string) =>
    syncCaldavDraftText({
      entry,
      instance,
      form,
      id,
      existingDisplayNames,
      t,
    });

  const applyCaldavProvider = (id: string) =>
    applyCaldavProviderChoice({
      id,
      entry,
      instance,
      form,
      existingDisplayNames,
      draftScope,
      caldavProviderIdForUrl,
      t,
    });

  const handleInstallCli = () =>
    installConnectorCli({
      entry,
      cliInfo,
      installingCli,
      setCliInfo,
      setCliRefreshTick,
      setInstallingCli,
      t,
    });

  const handleProbe = () => {
    if (!entry) return;
    return runConnectorProbe({
      entry,
      instance,
      instanceDetail,
      hasStoredCredentials,
      form,
      browserLoginExtra: browserLoginExtraRef.current,
      setProbing,
      setProbeResult,
      t,
    });
  };

  const handleSubmit = () => {
    if (!entry) return;
    return runConnectorSubmit({
      entry,
      instance,
      hasStoredCredentials,
      connectorVisibility,
      connectorGroupIds,
      draftScope,
      form,
      browserLoginExtra: browserLoginExtraRef.current,
      setSaving,
      onSaved,
      onClose,
      t,
    });
  };

  if (!entry) return null;

  const {
    hasOAuthPopup,
    isBrowserLoginKind,
    hasAuthorizeUrl,
    hasLoginUrl,
    guideUrl,
    manualUrl,
    authHint,
    guidedKind,
    secretRequired,
    hideTopAuth,
    hideFieldGuide,
    hideGuideLink,
  } = deriveConnectorAuthMeta(entry, authInfo, hasStoredCredentials, t);
  const preview = instanceDetail?.credentials_preview;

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
          <SheetTitle className="min-w-0 truncate text-base leading-6">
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
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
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
