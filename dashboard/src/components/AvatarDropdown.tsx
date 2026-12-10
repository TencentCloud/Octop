import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import {
  Drawer,
  Form,
  Input,
  Button,
  Tag,
  Divider,
  Segmented,
  Tooltip,
  Popover,
} from "antd";
import { message } from "@/utils/antdMessage";

import {
  LogOut,
  ChevronDown,
  ChevronUp,
  Settings,
  Palette,
  CircleHelp,
  Github,
  RefreshCw,
  KeyRound,
  ShieldCheck,
  SlidersHorizontal,
  Compass,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { authApi } from "../api/modules/auth";
import { preferencesApi } from "../api/modules/preferences";
import { holdDesktopLocalAutoLogin } from "../api/desktopSession";
import { clearAuthToken } from "../api/request";
import { isDesktopShell } from "../utils/desktopBridge";
import { applyGuestLocale, applyUserLocale } from "../utils/locale";
import { apiErrorMessage } from "../utils/apiError";
import { isSsoPopupMessage, openSsoPopup } from "../utils/ssoPopup";
import { useUserRole } from "../hooks/useUserRole";
import { useIsMobile } from "../hooks/useIsMobile";
import AppVersionBadge from "./AppVersionBadge";
import ThemeSwitcher from "./ThemeSwitcher";
import { useSendKeyMode, saveSendKeyMode } from "../hooks/useSendKeyMode";
import type { SendKeyMode } from "../api/modules/preferences";

const PaletteSwitcher = lazy(() => import("./PaletteSwitcher"));
import type { OctopUser } from "../api/modules/auth";
import { useLayoutMode } from "../context/LayoutModeContext";
import type { LayoutMode } from "../layouts/layoutModeStorage";
import { userCan } from "../utils/permissions";
import feishuIcon from "../assets/channels/feishu.svg";
import dingtalkIcon from "../assets/channels/dingtalk.svg";
import wecomIcon from "../assets/channels/wecom.svg";
import {
  ProfileAvatar,
  ProfileAvatarPicker,
} from "../pages/Admin/Users/ProfileAvatar";
import styles from "./AvatarDropdown.module.less";

const AccountSecurityDrawer = lazy(() => import("./AccountSecurityDrawer"));

const GITHUB_URL = "https://github.com/TencentCloud/Octop";
const HELP_FEEDBACK_URL = "https://octop.cloud";
const APP_OAUTH_KINDS = new Set(["feishu", "dingtalk", "wecom"]);

function oauthProviderIcon(kind: string): ReactNode {
  const src =
    kind === "feishu"
      ? feishuIcon
      : kind === "dingtalk"
      ? dingtalkIcon
      : kind === "wecom"
      ? wecomIcon
      : null;
  if (!src) return <KeyRound size={18} />;
  return <img src={src} alt="" width={20} height={20} draggable={false} />;
}

interface AvatarDropdownProps {
  user: OctopUser | null;
  onUserChange?: (u: OctopUser) => void;
  /**
   * ``sidebar`` — brand-rail footer trigger (avatar [+ name when expanded]).
   * Default keeps a plain avatar button (legacy header style).
   */
  placement?: "default" | "sidebar";
  /** When placement is sidebar and true, show avatar only (collapsed rail). */
  compact?: boolean;
  /** Called before opening settings or account security (e.g. close mobile nav drawer). */
  onBeforeOpenSettings?: () => void;
  /** Opens the sidebar layout editor. Omitted when that editor is unavailable. */
  onCustomizeNav?: () => void;
  /** Reopens the welcome guide. Omitted when the guide is not mounted. */
  onOpenOnboarding?: () => void;
}

export default function AvatarDropdown({
  user,
  onUserChange,
  placement = "default",
  compact = false,
  onBeforeOpenSettings,
  onCustomizeNav,
  onOpenOnboarding,
}: AvatarDropdownProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const role = useUserRole();
  const isMobile = useIsMobile();
  const { layoutMode, setLayoutMode } = useLayoutMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [securityMounted, setSecurityMounted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ssoProviders, setSsoProviders] = useState<
    { kind: string; display_name: string; enabled: boolean }[]
  >([]);
  const [ssoBindingKind, setSsoBindingKind] = useState<string | null>(null);
  const [profileForm] = Form.useForm<{ display_name: string }>();

  const handleLogout = useCallback(async () => {
    setMenuOpen(false);
    if (isDesktopShell() && user?.username === "local") {
      holdDesktopLocalAutoLogin();
    }
    await authApi.logout();
    clearAuthToken();
    await applyGuestLocale();
    navigate("/login", { replace: true });
  }, [navigate, user?.username]);

  const handleSaveProfile = async (values: { display_name: string }) => {
    setSaving(true);
    try {
      const updated = await authApi.updateProfile(
        values.display_name?.trim() || null,
      );
      onUserChange?.(updated);
      message.success(t("account.savedSuccess"));
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSendKeyChange = (val: string) => {
    void saveSendKeyMode(val as SendKeyMode).catch((e) => {
      message.error(e instanceof Error ? e.message : String(e));
    });
  };

  const handleLocaleChange = (val: string) => {
    void preferencesApi
      .setLocale(val)
      .then(async (prefs) => {
        await applyUserLocale(prefs.locale);
        if (user) onUserChange?.({ ...user, locale: prefs.locale });
      })
      .catch((e) => {
        message.error(e instanceof Error ? e.message : String(e));
      });
  };

  const bindableProviders = ssoProviders.filter((item) =>
    APP_OAUTH_KINDS.has(item.kind),
  );
  const linkedKinds = new Set(
    (user?.sso_identities ?? [])
      .map((item) => item.kind)
      .concat(user?.sso_kind ? [user.sso_kind] : []),
  );
  const providerDisplayName = (kind: string, displayName?: string) =>
    displayName?.trim() ||
    t(`login.providerKind.${kind}`, { defaultValue: kind });
  const canUnbindKind = (kind: string) =>
    linkedKinds.has(kind) &&
    (user?.has_password !== false || linkedKinds.size > 1);

  const ssoRows: { kind: string; display_name: string }[] = [];
  const seenSsoKinds = new Set<string>();
  for (const provider of bindableProviders) {
    ssoRows.push({
      kind: provider.kind,
      display_name: provider.display_name,
    });
    seenSsoKinds.add(provider.kind);
  }
  for (const kind of linkedKinds) {
    if (!APP_OAUTH_KINDS.has(kind) || seenSsoKinds.has(kind)) continue;
    ssoRows.push({ kind, display_name: "" });
  }

  const handleBindOauth = async (kind: string) => {
    const popup = openSsoPopup();
    setSsoBindingKind(kind);
    try {
      const { authorization_url } = await authApi.startOauthBind(kind, "/chat");
      if (popup && !popup.closed) {
        popup.location.href = authorization_url;
        const timer = window.setInterval(() => {
          if (!popup || popup.closed) {
            window.clearInterval(timer);
            setSsoBindingKind(null);
          }
        }, 400);
      } else {
        popup?.close();
        message.error(t("account.ssoPopupBlocked"));
        setSsoBindingKind(null);
      }
    } catch (err) {
      popup?.close();
      message.error(apiErrorMessage(err, t("account.ssoBindFailed"), t));
      setSsoBindingKind(null);
    }
  };

  const handleUnbindOauth = async (kind: string) => {
    setSsoBindingKind(kind);
    try {
      const next = await authApi.unbindOauth(kind);
      onUserChange?.(next);
      message.success(t("account.ssoUnbindSuccess"));
    } catch (err) {
      message.error(apiErrorMessage(err, t("account.ssoUnbindFailed"), t));
    } finally {
      setSsoBindingKind(null);
    }
  };

  const currentLang = i18n.language?.startsWith("zh") ? "zh" : "en";
  const sendKeyMode = useSendKeyMode();
  const roleLabel =
    role === "admin" ? t("account.roleAdmin") : t("account.roleUser");

  const displayName = user?.display_name || user?.username || "—";

  /** Defer panel open so the account Popover / mobile sidebar can unmount first. */
  const deferOpen = (open: () => void) => {
    window.setTimeout(open, 0);
  };

  const openSettings = () => {
    setMenuOpen(false);
    onBeforeOpenSettings?.();
    profileForm.setFieldsValue({ display_name: user?.display_name || "" });
    deferOpen(() => setSettingsOpen(true));
  };

  const openSecurity = () => {
    setMenuOpen(false);
    onBeforeOpenSettings?.();
    deferOpen(() => {
      setSecurityMounted(true);
      setSecurityOpen(true);
    });
  };

  const openCustomizeNav = () => {
    setMenuOpen(false);
    onBeforeOpenSettings?.();
    deferOpen(() => onCustomizeNav?.());
  };

  const openOnboarding = () => {
    setMenuOpen(false);
    onBeforeOpenSettings?.();
    deferOpen(() => onOpenOnboarding?.());
  };

  const closeSettings = () => setSettingsOpen(false);

  useEffect(() => {
    if (!settingsOpen) return;
    void authApi
      .me()
      .then((next) => onUserChange?.(next))
      .catch(() => undefined);
    void authApi
      .getOauthStatus()
      .then((status) =>
        setSsoProviders(status.providers.filter((item) => item.enabled)),
      )
      .catch(() => undefined);
  }, [onUserChange, settingsOpen]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isSsoPopupMessage(event, window.location.origin)) return;
      setSsoBindingKind(null);
      if (!event.data.ok) {
        const code = event.data.error || "generic";
        message.error(
          t(`login.oidcError.${code}`, {
            defaultValue: t("login.oidcError.generic"),
          }),
        );
        return;
      }
      void authApi
        .me()
        .then((next) => {
          onUserChange?.(next);
          message.success(t("account.ssoBindSuccess"));
        })
        .catch(() => undefined);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onUserChange, t]);

  const avatar = (
    <ProfileAvatar
      key={`${user?.avatar_icon ?? ""}:${user?.avatar_url ?? ""}`}
      url={user?.avatar_url}
      icon={user?.avatar_icon}
      kind="user"
      className={styles.accountAvatar}
    />
  );

  const menuContent = (
    <div className={styles.menu}>
      <div className={styles.menuHeader}>
        <div className={styles.menuHeaderTop}>
          <span className={styles.menuDisplayName}>{displayName}</span>
          <Tag
            color={role === "admin" ? "blue" : "default"}
            className={styles.roleTag}
          >
            {roleLabel}
          </Tag>
        </div>
        {user?.username && (
          <span className={styles.menuHandle}>@{user.username}</span>
        )}
      </div>

      <Divider className={styles.menuDivider} />

      <div className={styles.menuItemRow}>
        <div className={styles.menuItemLabel}>
          <Palette size={16} strokeWidth={1.8} />
          <span>{t("account.appearance")}</span>
        </div>
        <ThemeSwitcher compact />
      </div>

      <a
        className={styles.menuItem}
        href={HELP_FEEDBACK_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setMenuOpen(false)}
      >
        <CircleHelp size={16} strokeWidth={1.8} />
        <span>{t("account.helpFeedback")}</span>
      </a>

      {onOpenOnboarding ? (
        <button
          type="button"
          className={styles.menuItem}
          onClick={openOnboarding}
        >
          <Compass size={16} strokeWidth={1.8} />
          <span>{t("account.onboarding")}</span>
        </button>
      ) : null}

      <a
        className={styles.menuItem}
        href={GITHUB_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setMenuOpen(false)}
      >
        <Github size={16} strokeWidth={1.8} />
        <span>{t("account.projectUrl")}</span>
      </a>

      {onCustomizeNav ? (
        <button
          type="button"
          className={styles.menuItem}
          onClick={openCustomizeNav}
        >
          <SlidersHorizontal size={16} strokeWidth={1.8} />
          <span>{t("nav.customize")}</span>
        </button>
      ) : null}

      <button type="button" className={styles.menuItem} onClick={openSettings}>
        <Settings size={16} strokeWidth={1.8} />
        <span>{t("account.settings")}</span>
      </button>

      <button type="button" className={styles.menuItem} onClick={openSecurity}>
        <ShieldCheck size={16} strokeWidth={1.8} />
        <span>{t("account.security")}</span>
      </button>

      {userCan(user, "update") && (
        <button
          type="button"
          className={styles.menuItem}
          onClick={() => {
            setMenuOpen(false);
            navigate("/admin/advanced?tab=updates");
          }}
        >
          <RefreshCw size={16} strokeWidth={1.8} />
          <span>{t("account.checkUpdates")}</span>
        </button>
      )}

      <Divider className={styles.menuDivider} />

      <button
        type="button"
        className={cx(styles.menuItem, styles.menuItemDanger)}
        onClick={() => void handleLogout()}
      >
        <LogOut size={16} strokeWidth={1.8} />
        <span>{t("auth.logout")}</span>
      </button>
    </div>
  );

  const triggerButton =
    placement === "sidebar" && !compact ? (
      <button
        type="button"
        className={styles.triggerExpanded}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = "var(--fn-sidebar-item-hover)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = "transparent";
        }}
      >
        {avatar}
        <span className={styles.triggerName}>{displayName}</span>
        {menuOpen ? (
          <ChevronUp
            size={14}
            strokeWidth={1.8}
            className={styles.triggerChevron}
          />
        ) : (
          <ChevronDown
            size={14}
            strokeWidth={1.8}
            className={styles.triggerChevron}
          />
        )}
      </button>
    ) : (
      <Tooltip
        title={placement === "sidebar" ? displayName : undefined}
        placement="right"
        mouseEnterDelay={0.3}
      >
        <span role="button" tabIndex={0} className={styles.triggerCompact}>
          {avatar}
        </span>
      </Tooltip>
    );

  const settingsBody = (
    <div className={styles.settingsBody}>
      <div className={styles.settingsIdentity}>
        <span className={styles.settingsIdentityName}>{displayName}</span>
        {user?.username ? (
          <span className={styles.settingsIdentityHandle}>
            @{user.username}
          </span>
        ) : null}
        <Tag
          color={role === "admin" ? "blue" : "default"}
          className={styles.roleTag}
        >
          {roleLabel}
        </Tag>
      </div>

      <section className={styles.settingsSection}>
        <div className={styles.settingsSectionHead}>
          <h3 className={styles.settingsSectionTitle}>{t("account.avatar")}</h3>
          <p className={styles.settingsSectionDesc}>
            {t("account.avatarHint")}
          </p>
        </div>
        {user ? (
          <div className={styles.settingsAvatarPicker}>
            <ProfileAvatarPicker
              kind="user"
              avatarUrl={user.avatar_url}
              icon={user.avatar_icon}
              onSelectIcon={async (icon) => {
                if (user) {
                  onUserChange?.({
                    ...user,
                    avatar_icon: icon,
                    avatar_url: null,
                  });
                }
                try {
                  onUserChange?.(await authApi.setAvatarIcon(icon));
                } catch (err) {
                  message.error(
                    apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
                  );
                  throw err;
                }
              }}
              onPick={async (file) => {
                try {
                  const result = await authApi.uploadAvatar(file);
                  onUserChange?.({ ...user, avatar_url: result.avatar_url });
                } catch (err) {
                  message.error(
                    apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
                  );
                  throw err;
                }
              }}
              onRemove={async () => {
                try {
                  await authApi.deleteAvatar();
                  onUserChange?.({ ...user, avatar_url: null });
                } catch (err) {
                  message.error(
                    apiErrorMessage(err, t("experts.avatarRemoveFailed"), t),
                  );
                  throw err;
                }
              }}
            />
          </div>
        ) : null}
      </section>

      <Divider className={styles.settingsDivider} />

      <section className={styles.settingsSection}>
        <div className={styles.settingsSectionHead}>
          <h3 className={styles.settingsSectionTitle}>
            {t("account.displayName")}
          </h3>
          <p className={styles.settingsSectionDesc}>
            {t("account.displayNameHint")}
          </p>
        </div>
        <Form
          form={profileForm}
          onFinish={handleSaveProfile}
          layout="vertical"
          requiredMark={false}
          initialValues={{ display_name: user?.display_name || "" }}
          className={styles.settingsForm}
        >
          <Form.Item
            name="display_name"
            style={{ marginBottom: 0 }}
            rules={[
              {
                max: 64,
                message: t("account.displayNameTooLong"),
              },
            ]}
          >
            <Input
              placeholder={t("account.displayNamePlaceholder")}
              maxLength={64}
            />
          </Form.Item>
        </Form>
      </section>

      <Divider className={styles.settingsDivider} />

      <section className={styles.settingsSection}>
        <div className={styles.settingsSectionHead}>
          <h3 className={styles.settingsSectionTitle}>
            {t("account.layoutMode")}
          </h3>
          <p className={styles.settingsSectionDesc}>
            {t("account.layoutModeHint")}
          </p>
        </div>
        <Segmented
          block
          value={layoutMode}
          options={[
            { label: t("account.layoutClassic"), value: "classic" },
            { label: t("account.layoutMinimal"), value: "minimal" },
          ]}
          onChange={(val) => setLayoutMode(val as LayoutMode)}
        />
      </section>

      <Divider className={styles.settingsDivider} />

      <section className={styles.settingsSection}>
        <div className={styles.settingsSectionHead}>
          <h3 className={styles.settingsSectionTitle}>
            {t("account.language")}
          </h3>
          <p className={styles.settingsSectionDesc}>
            {t("account.languageHint")}
          </p>
        </div>
        <Segmented
          block
          value={currentLang}
          options={[
            { label: t("account.langZh"), value: "zh" },
            { label: t("account.langEn"), value: "en" },
          ]}
          onChange={(val) => handleLocaleChange(val as string)}
        />
      </section>

      <Divider className={styles.settingsDivider} />

      <section className={styles.settingsSection}>
        <div className={styles.settingsSectionHead}>
          <h3 className={styles.settingsSectionTitle}>
            {t("account.sendKey")}
          </h3>
          <p className={styles.settingsSectionDesc}>
            {t("account.sendKeyHint")}
          </p>
        </div>
        <Segmented
          block
          value={sendKeyMode}
          options={[
            { label: t("account.sendKeyEnter"), value: "enter" },
            { label: t("account.sendKeyCtrlEnter"), value: "ctrl_enter" },
          ]}
          onChange={(val) => handleSendKeyChange(val as string)}
        />
      </section>

      <Divider className={styles.settingsDivider} />

      <section className={styles.settingsSection}>
        <div className={styles.settingsSectionHead}>
          <h3 className={styles.settingsSectionTitle}>
            {t("account.palette")}
          </h3>
          <p className={styles.settingsSectionDesc}>
            {t("account.paletteHint")}
          </p>
        </div>
        {settingsOpen ? (
          <Suspense fallback={<div style={{ height: 42 }} aria-hidden />}>
            <PaletteSwitcher />
          </Suspense>
        ) : null}
      </section>

      {ssoRows.length > 0 && (
        <>
          <Divider className={styles.settingsDivider} />
          <section className={styles.settingsSection}>
            <div className={styles.settingsSectionHead}>
              <h3 className={styles.settingsSectionTitle}>
                {t("account.ssoTitle")}
              </h3>
              <p className={styles.settingsSectionDesc}>
                {t("account.ssoHint")}
              </p>
            </div>
            <ul className={styles.ssoList}>
              {ssoRows.map((provider) => {
                const name = providerDisplayName(
                  provider.kind,
                  provider.display_name,
                );
                const linked = linkedKinds.has(provider.kind);
                const busy = ssoBindingKind === provider.kind;
                return (
                  <li key={provider.kind} className={styles.ssoRow}>
                    <span className={styles.ssoIcon} aria-hidden>
                      {oauthProviderIcon(provider.kind)}
                    </span>
                    <div className={styles.ssoMeta}>
                      <span className={styles.ssoName}>{name}</span>
                      <span className={styles.ssoStatus}>
                        {linked
                          ? t("account.ssoStatusLinked")
                          : t("account.ssoStatusUnlinked")}
                      </span>
                    </div>
                    {linked ? (
                      canUnbindKind(provider.kind) ? (
                        <Button
                          size="small"
                          danger
                          loading={busy}
                          disabled={ssoBindingKind !== null && !busy}
                          onClick={() => void handleUnbindOauth(provider.kind)}
                        >
                          {t("account.ssoDisconnect")}
                        </Button>
                      ) : null
                    ) : (
                      <Button
                        size="small"
                        type="primary"
                        loading={busy}
                        disabled={ssoBindingKind !== null && !busy}
                        onClick={() => void handleBindOauth(provider.kind)}
                      >
                        {t("account.ssoConnect")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );

  const stopUpgradeEvent = (event: SyntheticEvent) => {
    event.stopPropagation();
  };

  return (
    <>
      <div
        className={cx(
          placement === "sidebar" && styles.accountRow,
          placement === "sidebar" && compact && styles.accountRowCompact,
        )}
      >
        <Popover
          content={menuContent}
          trigger="click"
          open={menuOpen}
          onOpenChange={setMenuOpen}
          placement="topLeft"
          arrow={false}
          overlayClassName={styles.menuPopover}
          destroyOnHidden
          getPopupContainer={() => document.body}
        >
          {triggerButton}
        </Popover>
        {placement === "sidebar" ? (
          <div
            className={cx(
              styles.accountUpgrade,
              compact && styles.accountUpgradeCompact,
            )}
            onClick={stopUpgradeEvent}
            onMouseDown={stopUpgradeEvent}
            onPointerDown={stopUpgradeEvent}
          >
            <AppVersionBadge isMobile={isMobile} />
          </div>
        ) : null}
      </div>

      <Drawer
        title={t("account.settings")}
        open={settingsOpen}
        onClose={closeSettings}
        placement="right"
        width={isMobile ? "100%" : 520}
        destroyOnHidden
        className={styles.settingsDrawer}
        footer={
          <div className={styles.settingsDrawerFooter}>
            <Button onClick={closeSettings}>{t("common.cancel")}</Button>
            <Button
              type="primary"
              loading={saving}
              onClick={() => profileForm.submit()}
            >
              {t("common.save")}
            </Button>
          </div>
        }
      >
        {settingsBody}
      </Drawer>

      {securityMounted ? (
        <Suspense fallback={null}>
          <AccountSecurityDrawer
            open={securityOpen}
            onClose={() => setSecurityOpen(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
