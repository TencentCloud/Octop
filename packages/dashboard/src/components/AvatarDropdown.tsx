import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useEffect,
  type SyntheticEvent,
} from "react";
import {
  Form,
  Button,
  Tag,
  Tooltip,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { message } from "@/utils/message";

import {
  LogOut,
  ChevronDown,
  Settings,
  Palette,
  CircleHelp,
  Github,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Compass,
  LayoutPanelLeft,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { authApi } from "../api/modules/auth";
import {
  tencentCloudAuthApi,
  type TencentCloudAccountStatus,
} from "../api/modules/tencentCloudAuth";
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
import { AvatarDropdownSettings } from "./AvatarDropdownSettings";
import TencentCloudAuthModal from "./TencentCloudAuthModal";
import ThemeSwitcher from "./ThemeSwitcher";

import type { OctopUser } from "../api/modules/auth";
import { useLayoutMode } from "../context/LayoutModeContext";
import type { LayoutMode } from "../layouts/layoutModeStorage";
import { isClassicChatPath, isProjectPath } from "../layouts/chatHistoryRail";
import { userCan } from "../utils/permissions";
import { ProfileAvatar } from "../pages/Admin/Users/ProfileAvatar";
import { GITHUB_URL } from "../utils/projectUrl";
const AccountSecurityDrawer = lazy(() => import("./AccountSecurityDrawer"));

const HELP_FEEDBACK_URL = "https://octop.cloud";
const APP_OAUTH_KINDS = new Set(["feishu", "dingtalk", "wecom"]);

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
  /** Compact vertical sizing for the project sidebar footer. */
  dense?: boolean;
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
  dense = false,
  onBeforeOpenSettings,
  onCustomizeNav,
  onOpenOnboarding,
}: AvatarDropdownProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const role = useUserRole();
  const isMobile = useIsMobile();
  const { layoutMode, setLayoutMode } = useLayoutMode();
  const handleLayoutModeChange = useCallback(
    (nextMode: LayoutMode) => {
      setLayoutMode(nextMode);
      if (nextMode === "project" && isClassicChatPath(location.pathname)) {
        navigate("/projects");
      } else if (nextMode === "classic" && isProjectPath(location.pathname)) {
        navigate("/chat");
      }
    },
    [location.pathname, navigate, setLayoutMode],
  );
  const handleMenuLayoutModeChange = useCallback(
    (nextMode: LayoutMode) => {
      if (nextMode === layoutMode) return;
      setMenuOpen(false);
      onBeforeOpenSettings?.();
      handleLayoutModeChange(nextMode);
    },
    [handleLayoutModeChange, layoutMode, onBeforeOpenSettings],
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [securityMounted, setSecurityMounted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ssoProviders, setSsoProviders] = useState<
    { kind: string; display_name: string; enabled: boolean }[]
  >([]);
  const [ssoBindingKind, setSsoBindingKind] = useState<string | null>(null);
  const [tencentAccount, setTencentAccount] =
    useState<TencentCloudAccountStatus | null>(null);
  const [tencentModalOpen, setTencentModalOpen] = useState(false);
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
      const { authorization_url } = await authApi.startOauthBind(
        kind,
        isProjectPath(location.pathname) ? "/projects" : "/chat",
      );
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

  const refreshTencentAccount = useCallback(() => {
    void tencentCloudAuthApi
      .getAccount(false)
      .then((next) => setTencentAccount(next))
      .catch(() => undefined);
  }, []);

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
    refreshTencentAccount();
  }, [onUserChange, refreshTencentAccount, settingsOpen]);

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
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden [&_img]:block [&_img]:size-full [&_img]:object-contain [&_svg]:block",
        dense
          ? "size-6 rounded-md [&_svg]:size-3.5"
          : "size-8 rounded-lg [&_svg]:size-4.5",
      )}
    />
  );

  const menuContent = (
    <MenuContent
      side={placement === "sidebar" ? "top" : "bottom"}
      align={placement === "sidebar" ? "start" : "end"}
      sideOffset={8}
      className="w-62 rounded-lg p-1"
    >
      <div className="px-2.5 pt-1.5 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground">
            {displayName}
          </span>
          <Tag
            color={role === "admin" ? "blue" : "default"}
            className="m-0 shrink-0 rounded-md text-xs leading-[1.4]"
          >
            {roleLabel}
          </Tag>
        </div>
        {user?.username && (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            @{user.username}
          </span>
        )}
      </div>

      <MenuSeparator />

      <div className="flex flex-col py-0.5">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1">
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-foreground [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
            <Palette size={16} strokeWidth={1.8} />
            <span>{t("account.appearance")}</span>
          </div>
          <ThemeSwitcher compact />
        </div>

        <div className="flex items-center justify-between gap-2 px-2.5 py-1">
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-foreground [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
            <LayoutPanelLeft size={16} strokeWidth={1.8} />
            <span>{t("account.layoutMode")}</span>
          </div>
          <div
            role="radiogroup"
            aria-label={t("account.layoutMode")}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-0.5"
          >
            {(
              [
                {
                  value: "classic",
                  shortLabel: t("account.layoutClassicShort", "经典"),
                  fullLabel: t("account.layoutClassic"),
                },
                {
                  value: "project",
                  shortLabel: t("account.layoutProjectShort", "极简"),
                  fullLabel: t("account.layoutProject", "极简模式"),
                },
              ] as const
            ).map((opt) => {
              const active = layoutMode === opt.value;
              return (
                <Tooltip
                  key={opt.value}
                  title={opt.fullLabel}
                  mouseEnterDelay={0.4}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-label={opt.fullLabel}
                    aria-checked={active}
                    onClick={() => handleMenuLayoutModeChange(opt.value)}
                    className={cn(
                      "flex h-6.5 cursor-pointer items-center justify-center rounded-full border-0 px-2.5 text-xs font-medium whitespace-nowrap transition-all duration-150",
                      active
                        ? "bg-popover text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.1)]"
                        : "bg-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {opt.shortLabel}
                  </button>
                </Tooltip>
              );
            })}
          </div>
        </div>
      </div>

      <MenuSeparator />

      <div className="flex flex-col gap-0.5">
        <MenuItem
          onClick={() => {
            setMenuOpen(false);
            window.open(HELP_FEEDBACK_URL, "_blank", "noopener,noreferrer");
          }}
        >
          <CircleHelp
            size={16}
            strokeWidth={1.8}
            className="text-muted-foreground"
          />
          <span>{t("account.helpFeedback")}</span>
        </MenuItem>

        {onOpenOnboarding ? (
          <MenuItem onClick={openOnboarding}>
            <Compass
              size={16}
              strokeWidth={1.8}
              className="text-muted-foreground"
            />
            <span>{t("account.onboarding")}</span>
          </MenuItem>
        ) : null}

        <MenuItem
          onClick={() => {
            setMenuOpen(false);
            window.open(GITHUB_URL, "_blank", "noopener,noreferrer");
          }}
        >
          <Github
            size={16}
            strokeWidth={1.8}
            className="text-muted-foreground"
          />
          <span>{t("account.projectUrl")}</span>
        </MenuItem>

        {onCustomizeNav ? (
          <MenuItem onClick={openCustomizeNav}>
            <SlidersHorizontal
              size={16}
              strokeWidth={1.8}
              className="text-muted-foreground"
            />
            <span>{t("nav.customize")}</span>
          </MenuItem>
        ) : null}

        <MenuItem onClick={openSettings}>
          <Settings
            size={16}
            strokeWidth={1.8}
            className="text-muted-foreground"
          />
          <span>{t("account.settings")}</span>
        </MenuItem>

        <MenuItem onClick={openSecurity}>
          <ShieldCheck
            size={16}
            strokeWidth={1.8}
            className="text-muted-foreground"
          />
          <span>{t("account.security")}</span>
        </MenuItem>

        {userCan(user, "update") && (
          <MenuItem
            onClick={() => {
              setMenuOpen(false);
              navigate("/admin/advanced?tab=updates");
            }}
          >
            <RefreshCw
              size={16}
              strokeWidth={1.8}
              className="text-muted-foreground"
            />
            <span>{t("account.checkUpdates")}</span>
          </MenuItem>
        )}
      </div>

      <MenuSeparator />

      <MenuItem
        className="text-destructive data-highlighted:bg-destructive/10 data-highlighted:text-destructive"
        onClick={() => void handleLogout()}
      >
        <LogOut size={16} strokeWidth={1.8} />
        <span>{t("auth.logout")}</span>
      </MenuItem>
    </MenuContent>
  );

  const triggerButton =
    placement === "sidebar" && !compact ? (
      <button
        type="button"
        className={cn(
          "flex w-full cursor-pointer items-center border-0 bg-transparent text-left text-sidebar-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          dense
            ? "h-8 gap-2 rounded-md px-2 py-1"
            : "h-12 gap-2.5 rounded-lg px-2.5 py-2",
        )}
      >
        {avatar}
        <span
          className={cn(
            "min-w-0 flex-1 truncate font-medium group-has-data-update-badge/account:pr-3.5",
            dense ? "text-xs" : "text-[13px]",
          )}
        >
          {displayName}
        </span>
        <ChevronDown
          size={dense ? 13 : 14}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground opacity-50"
        />
      </button>
    ) : (
      <Tooltip
        title={placement === "sidebar" ? displayName : undefined}
        placement="right"
        mouseEnterDelay={0.3}
      >
        <span role="button" tabIndex={0} className="inline-flex cursor-pointer">
          {avatar}
        </span>
      </Tooltip>
    );

  const settingsBody = (
    <AvatarDropdownSettings
      displayName={displayName}
      user={user}
      role={role}
      roleLabel={roleLabel}
      onUserChange={onUserChange}
      profileForm={profileForm}
      handleSaveProfile={handleSaveProfile}
      layoutMode={layoutMode}
      setLayoutMode={handleLayoutModeChange}
      currentLang={currentLang}
      handleLocaleChange={handleLocaleChange}
      settingsOpen={settingsOpen}
      ssoRows={ssoRows}
      providerDisplayName={providerDisplayName}
      linkedKinds={linkedKinds}
      ssoBindingKind={ssoBindingKind}
      canUnbindKind={canUnbindKind}
      handleUnbindOauth={handleUnbindOauth}
      handleBindOauth={handleBindOauth}
      tencentAccount={tencentAccount}
      onOpenTencentModal={() => setTencentModalOpen(true)}
    />
  );

  const stopUpgradeEvent = (event: SyntheticEvent) => {
    event.stopPropagation();
  };

  return (
    <>
      <div
        className={cn(
          placement === "sidebar" && "group/account relative w-full min-w-0",
          placement === "sidebar" && compact && "inline-flex w-auto",
        )}
      >
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger
            render={triggerButton}
            className={
              placement === "sidebar" && !compact ? "flex w-full" : undefined
            }
          />
          {menuContent}
        </Menu>
        {placement === "sidebar" ? (
          <div
            className={cn(
              "absolute top-1/2 z-1 flex -translate-y-1/2",
              dense ? "right-6" : "right-7",
              compact && "top-auto -right-0.5 -bottom-0.5 translate-y-0",
            )}
            onClick={stopUpgradeEvent}
            onMouseDown={stopUpgradeEvent}
            onPointerDown={stopUpgradeEvent}
          >
            <AppVersionBadge isMobile={isMobile} />
          </div>
        ) : null}
      </div>

      <Sheet
        open={settingsOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeSettings();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-6">
              {t("account.settings")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
            {settingsBody}
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={closeSettings}>{t("common.cancel")}</Button>
            <Button
              type="primary"
              loading={saving}
              onClick={() => profileForm.submit()}
            >
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {securityMounted ? (
        <Suspense fallback={null}>
          <AccountSecurityDrawer
            open={securityOpen}
            onClose={() => setSecurityOpen(false)}
          />
        </Suspense>
      ) : null}

      <TencentCloudAuthModal
        open={tencentModalOpen}
        mode="bind"
        status={tencentAccount}
        oauthFlow={tencentAccount?.oauth_flow ?? "tccli"}
        onClose={() => setTencentModalOpen(false)}
        onBindSuccess={(next) => {
          setTencentAccount(next);
          void authApi
            .me()
            .then((u) => onUserChange?.(u))
            .catch(() => undefined);
        }}
        onUnbindSuccess={() => {
          refreshTencentAccount();
          void authApi
            .me()
            .then((u) => onUserChange?.(u))
            .catch(() => undefined);
        }}
      />
    </>
  );
}
