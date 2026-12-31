import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Alert,
  Button,
  Drawer,
  Modal,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  cn,
  useCommittedRef,
} from "@octop/ui";
import { KeyRound, Network, Settings2, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  authApi,
  type AlternativeLoginMethod,
  type LoginMethodKind,
  type LoginMethodOverview,
  type LoginSettingsResponse,
} from "@/api/modules/auth";
import { ssoApi } from "@/api/modules/sso";
import { tencentCloudAuthApi } from "@/api/modules/tencentCloudAuth";
import { apiErrorMessage } from "@/utils/apiError";
import { PANEL_BODY_CLASS, PANEL_SHELL_CLASS } from "@/layouts/tabPanelLayout";
import { TabPanelHeader } from "../../Settings/AdvancedSettings/TabPanelHeader";
import OauthProviderCard from "./OauthProviderCard";
import SsoPanel from "./SsoPanel";
import LdapPanel from "./LdapPanel";
import TencentCloudConfigContent from "./TencentCloudConfigContent";
import { OAUTH_APP_PROVIDERS, type OauthAppKind } from "./oauthProviders";
import feishuIcon from "@/assets/channels/feishu.svg";
import wecomIcon from "@/assets/channels/wecom.svg";
import dingtalkIcon from "@/assets/channels/dingtalk.svg";
import openidIcon from "@/assets/providers/openid.svg";
import tencentCloudIcon from "@/assets/providers/tencent-cloud.svg";

const { Text } = Typography;

export type DrawerProviderKind =
  | "tencent_cloud"
  | OauthAppKind
  | "oidc"
  | "ldap";

interface LoginMethodsPanelProps {
  /** Optional provider drawer to auto-open (used by legacy ?tab=... deep links). */
  initialProvider?: DrawerProviderKind | null;
  onInitialProviderHandled?: () => void;
}

interface MethodMeta {
  kind: DrawerProviderKind;
  titleKey: string;
  descKey: string;
  categoryKey: string;
  icon: ReactNode;
  drawerKind: DrawerProviderKind;
}

function BrandIcon({ src }: { src: string }) {
  return <img src={src} alt="" width={20} height={20} draggable={false} />;
}

const EXTERNAL_METHODS: readonly MethodMeta[] = [
  {
    kind: "tencent_cloud",
    titleKey: "adminSso.tencentTitle",
    descKey: "adminUsers.loginMethods.descTencent",
    categoryKey: "adminUsers.loginMethods.catCloud",
    icon: <BrandIcon src={tencentCloudIcon} />,
    drawerKind: "tencent_cloud",
  },
  {
    kind: "feishu",
    titleKey: "adminSso.feishuTitle",
    descKey: "adminUsers.loginMethods.descFeishu",
    categoryKey: "adminUsers.loginMethods.catSso",
    icon: <BrandIcon src={feishuIcon} />,
    drawerKind: "feishu",
  },
  {
    kind: "wecom",
    titleKey: "adminSso.wecomTitle",
    descKey: "adminUsers.loginMethods.descWecom",
    categoryKey: "adminUsers.loginMethods.catSso",
    icon: <BrandIcon src={wecomIcon} />,
    drawerKind: "wecom",
  },
  {
    kind: "dingtalk",
    titleKey: "adminSso.dingtalkTitle",
    descKey: "adminUsers.loginMethods.descDingtalk",
    categoryKey: "adminUsers.loginMethods.catSso",
    icon: <BrandIcon src={dingtalkIcon} />,
    drawerKind: "dingtalk",
  },
  {
    kind: "oidc",
    titleKey: "adminSso.oidcTitle",
    descKey: "adminUsers.loginMethods.descOidc",
    categoryKey: "adminUsers.loginMethods.catSso",
    icon: <BrandIcon src={openidIcon} />,
    drawerKind: "oidc",
  },
  {
    kind: "ldap",
    titleKey: "adminSso.ldapTitle",
    descKey: "adminUsers.loginMethods.descLdap",
    categoryKey: "adminUsers.loginMethods.catDirectory",
    icon: <Network size={20} />,
    drawerKind: "ldap",
  },
];

function alternativeLabel(
  method: AlternativeLoginMethod,
  t: (key: string, opts?: Record<string, string>) => string,
): string {
  const custom = method.display_name.trim();
  if (custom) return custom;
  return t(`login.providerKind.${method.kind}`, { defaultValue: method.kind });
}

export default function LoginMethodsPanel({
  initialProvider = null,
  onInitialProviderHandled,
}: LoginMethodsPanelProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<LoginSettingsResponse | null>(null);
  const [togglingKind, setTogglingKind] = useState<LoginMethodKind | null>(
    null,
  );
  const [activeDrawer, setActiveDrawer] = useState<DrawerProviderKind | null>(
    initialProvider,
  );

  const tRef = useCommittedRef(t);

  const loadSettings = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      try {
        setSettings(await authApi.getLoginSettings());
      } catch (error) {
        message.error(
          apiErrorMessage(
            error,
            tRef.current("adminUsers.loginSettings.loadFailed"),
            tRef.current,
          ),
        );
      }
      if (showSpinner) setLoading(false);
    },
    [tRef],
  );

  useEffect(() => {
    void loadSettings(true);
  }, [loadSettings]);

  useEffect(() => {
    if (initialProvider) {
      setActiveDrawer(initialProvider);
      onInitialProviderHandled?.();
    }
  }, [initialProvider, onInitialProviderHandled]);

  const methodMap = useMemo(() => {
    const map = new Map<LoginMethodKind, LoginMethodOverview>();
    for (const item of settings?.methods ?? []) {
      map.set(item.kind, item);
    }
    return map;
  }, [settings]);

  const localEnabled = settings?.local_login_enabled ?? true;
  const enabledAlternatives = useMemo(
    () => settings?.enabled_alternatives ?? [],
    [settings?.enabled_alternatives],
  );
  const canManageLocal =
    methodMap.get("local")?.can_manage ??
    settings?.can_manage_local_login ??
    false;
  const canDisableLocal = enabledAlternatives.length > 0;

  const isLastActiveAlternative = useCallback(
    (kind: string) =>
      !localEnabled &&
      enabledAlternatives.length > 0 &&
      enabledAlternatives.every((item) => item.kind === kind),
    [enabledAlternatives, localEnabled],
  );

  const applyLocalToggle = async (next: boolean) => {
    setTogglingKind("local");
    const toast = next
      ? t("adminUsers.loginSettings.localEnabledToast")
      : t("adminUsers.loginSettings.localDisabledToast");
    try {
      setSettings(await authApi.putLoginSettings(next));
      message.success(toast);
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("adminUsers.loginSettings.saveFailed"), t),
      );
    }
    setTogglingKind(null);
  };

  const handleLocalSwitchChange = (next: boolean) => {
    if (next) {
      void applyLocalToggle(true);
      return;
    }
    if (!canDisableLocal) {
      message.warning(t("adminUsers.loginSettings.localNeedAlternative"));
      return;
    }
    Modal.confirm({
      title: t("adminUsers.loginSettings.localDisableConfirmTitle"),
      content: (
        <div className="flex flex-col gap-2">
          <span>{t("adminUsers.loginSettings.localDisableConfirmBody")}</span>
          <Text type="secondary" className="text-xs">
            {t("adminUsers.loginSettings.recoveryHintPrefix")}{" "}
            <Text code>octop admin enable-local-login</Text>
          </Text>
        </div>
      ),
      okText: t("adminUsers.loginSettings.localDisableConfirmOk"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: () => applyLocalToggle(false),
    });
  };

  const handleExternalSwitchChange = async (
    meta: MethodMeta,
    overview: LoginMethodOverview | undefined,
    next: boolean,
  ) => {
    if (next && overview && !overview.configured) {
      message.info(t("adminUsers.loginMethods.configureBeforeEnable"));
      setActiveDrawer(meta.drawerKind);
      return;
    }
    setTogglingKind(meta.kind);
    const name = overview?.display_name?.trim() || t(meta.titleKey);
    const toast = next
      ? t("adminSso.statusEnabled", { name })
      : t("adminSso.statusDisabled");
    const isOauthApp =
      meta.kind === "feishu" ||
      meta.kind === "wecom" ||
      meta.kind === "dingtalk";
    try {
      if (meta.kind === "tencent_cloud") {
        await tencentCloudAuthApi.putAdminConfig({ enabled: next });
      } else if (isOauthApp) {
        await ssoApi.putOauthProvider(meta.kind, { enabled: next });
      } else if (meta.kind === "oidc") {
        await ssoApi.putOidcConfig({ enabled: next });
      } else if (meta.kind === "ldap") {
        await ssoApi.putLdapConfig({ enabled: next });
      }
      await loadSettings(false);
      message.success(toast);
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminSso.saveFailed"), t));
      if (next) {
        setActiveDrawer(meta.drawerKind);
      }
    }
    setTogglingKind(null);
  };

  const drawerMeta = useMemo(
    () =>
      activeDrawer
        ? (EXTERNAL_METHODS.find((item) => item.drawerKind === activeDrawer) ??
          null)
        : null,
    [activeDrawer],
  );

  const oauthDef = useMemo(() => {
    if (
      activeDrawer === "feishu" ||
      activeDrawer === "wecom" ||
      activeDrawer === "dingtalk"
    ) {
      return (
        OAUTH_APP_PROVIDERS.find((item) => item.kind === activeDrawer) ?? null
      );
    }
    return null;
  }, [activeDrawer]);

  const closeDrawer = () => {
    setActiveDrawer(null);
    void loadSettings(false);
  };

  const isContainedDrawer = activeDrawer === "oidc" || activeDrawer === "ldap";

  return (
    <div className={cn(PANEL_SHELL_CLASS, "w-full pb-6")}>
      <TabPanelHeader
        icon={<ShieldCheck size={22} />}
        title={t("adminUsers.loginMethods.title")}
        description={t("adminUsers.loginMethods.subtitle")}
      />

      <div className={PANEL_BODY_CLASS}>
        <Spin spinning={loading}>
          <div className="flex flex-col gap-5">
            {/* Built-in username/password login featured card */}
            <section
              className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4.5"
              data-testid="login-method-card-local"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="inline-flex size-9.5 shrink-0 items-center justify-center rounded-[10px] border border-border bg-muted/50 text-foreground">
                    <KeyRound size={20} />
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Space size={8} wrap>
                      <Text strong className="text-[15px]">
                        {t("adminUsers.loginSettings.localTitle")}
                      </Text>
                      <Tag className="m-0">
                        {t("adminUsers.loginMethods.catBuiltin")}
                      </Tag>
                      <Tag
                        color={localEnabled ? "green" : "default"}
                        className="m-0"
                      >
                        {localEnabled
                          ? t("adminUsers.loginSettings.stateEnabled")
                          : t("adminUsers.loginSettings.stateDisabled")}
                      </Tag>
                    </Space>
                    <Text
                      type="secondary"
                      className="text-[13px] leading-[1.55]"
                    >
                      {t("adminUsers.loginSettings.localDesc")}
                    </Text>
                  </div>
                </div>

                {canManageLocal ? (
                  <Tooltip
                    title={
                      localEnabled && !canDisableLocal
                        ? t("adminUsers.loginSettings.localNeedAlternative")
                        : undefined
                    }
                  >
                    <span className="inline-flex shrink-0">
                      <Switch
                        data-testid="toggle-local-login"
                        aria-label={t("adminUsers.loginSettings.localTitle")}
                        checked={localEnabled}
                        loading={togglingKind === "local"}
                        disabled={
                          loading ||
                          togglingKind !== null ||
                          (localEnabled && !canDisableLocal)
                        }
                        onChange={handleLocalSwitchChange}
                      />
                    </span>
                  </Tooltip>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Text type="secondary" className="text-xs">
                  {t("adminUsers.loginSettings.activeAlternativesLabel")}
                </Text>
                {enabledAlternatives.length > 0 ? (
                  enabledAlternatives.map((item) => (
                    <Tag key={item.kind} color="blue" className="m-0">
                      {alternativeLabel(item, t)}
                    </Tag>
                  ))
                ) : (
                  <Text type="secondary" className="text-xs">
                    {t("adminUsers.loginSettings.activeAlternativesNone")}
                  </Text>
                )}
              </div>

              {localEnabled && !canDisableLocal && canManageLocal ? (
                <Alert
                  type="info"
                  showIcon
                  message={t("adminUsers.loginSettings.localNeedAlternative")}
                />
              ) : null}

              {!localEnabled ? (
                <Alert
                  type="warning"
                  showIcon
                  message={t("adminUsers.loginSettings.localDisabledBanner")}
                  description={
                    <span>
                      {t("adminUsers.loginSettings.recoveryHintPrefix")}{" "}
                      <Text code>octop admin enable-local-login</Text>
                    </span>
                  }
                />
              ) : null}
            </section>

            {/* All external / cloud / enterprise login methods side-by-side */}
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
                <Text strong className="text-sm">
                  {t("adminUsers.loginMethods.externalSectionTitle")}
                </Text>
                <Text type="secondary" className="text-xs">
                  {t("adminUsers.loginMethods.externalSectionHint")}
                </Text>
              </div>

              <div className="grid grid-cols-[repeat(auto-fill,minmax(310px,1fr))] gap-3.5">
                {EXTERNAL_METHODS.map((meta) => {
                  const overview = methodMap.get(meta.kind);
                  const enabled = Boolean(overview?.enabled);
                  const configured = Boolean(overview?.configured);
                  const canManage = overview?.can_manage ?? false;
                  const lastActive =
                    enabled && isLastActiveAlternative(meta.kind);

                  const statusTag = enabled ? (
                    <Tag color="green" className="m-0">
                      {t("adminUsers.loginSettings.stateEnabled")}
                    </Tag>
                  ) : configured ? (
                    <Tag color="default" className="m-0">
                      {t("adminUsers.loginMethods.stateConfiguredOff")}
                    </Tag>
                  ) : (
                    <Tag className="m-0">
                      {t("adminUsers.loginMethods.stateUnconfigured")}
                    </Tag>
                  );

                  return (
                    <section
                      key={meta.kind}
                      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4.5 py-4 transition-colors hover:border-foreground/20"
                      data-testid={`login-method-card-${meta.kind}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="inline-flex size-9.5 shrink-0 items-center justify-center rounded-[10px] border border-border bg-muted/50 text-foreground">
                            {meta.icon}
                          </span>
                          <div className="flex min-w-0 flex-col gap-1">
                            <Text strong className="text-sm">
                              {t(meta.titleKey)}
                            </Text>
                            <Space size={6} wrap>
                              <Tag className="m-0 text-[11px]">
                                {t(meta.categoryKey)}
                              </Tag>
                              {statusTag}
                            </Space>
                          </div>
                        </div>

                        {canManage ? (
                          <Tooltip
                            title={
                              lastActive
                                ? t(
                                    "adminUsers.loginSettings.cannotDisableLastMethod",
                                  )
                                : !enabled && !configured
                                  ? t(
                                      "adminUsers.loginMethods.configureBeforeEnable",
                                    )
                                  : undefined
                            }
                          >
                            <span className="inline-flex shrink-0">
                              <Switch
                                size="small"
                                data-testid={`toggle-method-${meta.kind}`}
                                aria-label={t(meta.titleKey)}
                                checked={enabled}
                                loading={togglingKind === meta.kind}
                                disabled={
                                  loading || togglingKind !== null || lastActive
                                }
                                onChange={(checked) =>
                                  void handleExternalSwitchChange(
                                    meta,
                                    overview,
                                    checked,
                                  )
                                }
                              />
                            </span>
                          </Tooltip>
                        ) : null}
                      </div>

                      <Text
                        type="secondary"
                        className="flex-1 text-[12.5px] leading-[1.55]"
                      >
                        {t(meta.descKey)}
                      </Text>

                      <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                        <Text
                          type="secondary"
                          ellipsis
                          className="max-w-[60%] text-xs"
                        >
                          {enabled && overview?.display_name?.trim()
                            ? t("adminUsers.loginMethods.buttonLabelPreview", {
                                name: overview.display_name.trim(),
                              })
                            : meta.kind === "tencent_cloud" && configured
                              ? t("adminUsers.loginMethods.tencentReadyHint")
                              : ""}
                        </Text>

                        {canManage ? (
                          <Button
                            size="small"
                            icon={<Settings2 size={13} />}
                            data-testid={`configure-method-${meta.kind}`}
                            onClick={() => setActiveDrawer(meta.drawerKind)}
                          >
                            {t("adminUsers.loginMethods.configure")}
                          </Button>
                        ) : null}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          </div>
        </Spin>
      </div>

      <Drawer
        title={
          drawerMeta ? (
            <Space size={10}>
              <span className="inline-flex items-center justify-center">
                {drawerMeta.icon}
              </span>
              <span>{t(drawerMeta.titleKey)}</span>
            </Space>
          ) : null
        }
        open={activeDrawer !== null}
        onClose={closeDrawer}
        width={700}
        destroyOnHidden
        classNames={{
          body: isContainedDrawer
            ? "md:flex md:flex-col md:overflow-hidden"
            : undefined,
        }}
        styles={{
          body: {
            padding: isContainedDrawer ? "16px 20px 20px" : "16px 20px 28px",
          },
        }}
      >
        <div
          className={cn(
            "[&_.grid]:grid-cols-1! [&_aside]:static! [&_aside]:order-[-1]! [&_aside]:col-start-auto! [&_aside]:row-start-auto!",
            isContainedDrawer && "md:flex md:min-h-0 md:flex-1 md:flex-col",
          )}
        >
          {activeDrawer === "tencent_cloud" ? (
            <TencentCloudConfigContent
              isLastActiveMethod={isLastActiveAlternative("tencent_cloud")}
              onChanged={() => void loadSettings(false)}
            />
          ) : null}
          {oauthDef ? (
            <OauthProviderCard provider={oauthDef} standalone />
          ) : null}
          {activeDrawer === "oidc" ? <SsoPanel /> : null}
          {activeDrawer === "ldap" ? <LdapPanel /> : null}
        </div>
      </Drawer>
    </div>
  );
}
