import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { Form, Input, Button, Tag, Divider, Segmented, Tooltip } from "@/ui";
import {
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
  KeyRound,
  ShieldCheck,
  SlidersHorizontal,
  Compass,
  Sparkles,
} from "lucide-react";
import { Badge as UiBadge, Button as UiButton, cn } from "@octop/ui";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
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
import { GITHUB_URL } from "../utils/projectUrl";
const SECTION_TITLE_CLASS =
  "m-0 text-sm leading-[1.3] font-semibold text-foreground";

const SECTION_DESC_CLASS =
  "mt-1 mb-0 text-xs leading-[1.45] text-muted-foreground";

const AccountSecurityDrawer = lazy(() => import("./AccountSecurityDrawer"));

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
  const {
    layoutMode,
    setLayoutMode,
    minimalNewUiPreview,
    setMinimalNewUiPreview,
  } = useLayoutMode();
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
      className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg [&_img]:block [&_img]:size-full [&_img]:object-contain [&_svg]:block [&_svg]:size-4.5"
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

      <div className="flex min-h-9 items-center justify-between gap-2 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-sm text-foreground [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
          <Palette size={16} strokeWidth={1.8} />
          <span>{t("account.appearance")}</span>
        </div>
        <ThemeSwitcher compact />
      </div>

      <div className="flex flex-col gap-1.5">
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
        className="flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-sidebar-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        {avatar}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium group-has-data-update-badge/account:pr-3.5">
          {displayName}
        </span>
        <ChevronDown
          size={14}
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
    <div className="flex flex-col gap-0">
      <div className="flex min-w-0 items-center gap-2 pb-2">
        <span className="min-w-0 truncate text-[15px] leading-[1.3] font-semibold text-foreground">
          {displayName}
        </span>
        {user?.username ? (
          <span className="shrink-0 text-[13px] text-muted-foreground">
            @{user.username}
          </span>
        ) : null}
        <Tag
          color={role === "admin" ? "blue" : "default"}
          className="m-0 shrink-0 rounded-md text-xs leading-[1.4]"
        >
          {roleLabel}
        </Tag>
      </div>

      <section className="py-1">
        <div className="mb-3">
          <h3 className={SECTION_TITLE_CLASS}>{t("account.avatar")}</h3>
          <p className={SECTION_DESC_CLASS}>{t("account.avatarHint")}</p>
        </div>
        {user ? (
          <div className="*:mb-0!">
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

      <Divider className="my-4!" />

      <section className="py-1">
        <div className="mb-3">
          <h3 className={SECTION_TITLE_CLASS}>{t("account.displayName")}</h3>
          <p className={SECTION_DESC_CLASS}>{t("account.displayNameHint")}</p>
        </div>
        <Form
          form={profileForm}
          onFinish={handleSaveProfile}
          layout="vertical"
          requiredMark={false}
          initialValues={{ display_name: user?.display_name || "" }}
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

      <Divider className="my-4!" />

      <section className="py-1">
        <div className="mb-3">
          <h3 className={SECTION_TITLE_CLASS}>{t("account.layoutMode")}</h3>
          <p className={SECTION_DESC_CLASS}>{t("account.layoutModeHint")}</p>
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
        {layoutMode === "minimal" ? (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/60 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Sparkles className="size-3.5 shrink-0" />
                <span>{t("account.minimalNewUiPreview", "新版项目制 UI")}</span>
                <UiBadge variant="outline" className="px-1.5 py-0 text-[10px]">
                  Preview
                </UiBadge>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t(
                  "account.minimalNewUiPreviewHint",
                  "预览新版项目制工作区 UI",
                )}
              </p>
            </div>
            <UiButton
              type="button"
              size="sm"
              variant={minimalNewUiPreview ? "outline" : "default"}
              onClick={() => setMinimalNewUiPreview(!minimalNewUiPreview)}
              className="h-7 shrink-0 px-2.5 text-xs"
            >
              {minimalNewUiPreview
                ? t("account.minimalNewUiPreviewOff", "退出预览")
                : t("account.minimalNewUiPreviewOn", "开启预览")}
            </UiButton>
          </div>
        ) : null}
      </section>

      <Divider className="my-4!" />

      <section className="py-1">
        <div className="mb-3">
          <h3 className={SECTION_TITLE_CLASS}>{t("account.language")}</h3>
          <p className={SECTION_DESC_CLASS}>{t("account.languageHint")}</p>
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

      <Divider className="my-4!" />

      <section className="py-1">
        <div className="mb-3">
          <h3 className={SECTION_TITLE_CLASS}>{t("account.palette")}</h3>
          <p className={SECTION_DESC_CLASS}>{t("account.paletteHint")}</p>
        </div>
        {settingsOpen ? (
          <Suspense fallback={<div style={{ height: 42 }} aria-hidden />}>
            <PaletteSwitcher />
          </Suspense>
        ) : null}
      </section>

      {ssoRows.length > 0 && (
        <>
          <Divider className="my-4!" />
          <section className="py-1">
            <div className="mb-3">
              <h3 className={SECTION_TITLE_CLASS}>{t("account.ssoTitle")}</h3>
              <p className={SECTION_DESC_CLASS}>{t("account.ssoHint")}</p>
            </div>
            <ul className="m-0 list-none overflow-hidden rounded-[10px] border border-border bg-card p-0">
              {ssoRows.map((provider) => {
                const name = providerDisplayName(
                  provider.kind,
                  provider.display_name,
                );
                const linked = linkedKinds.has(provider.kind);
                const busy = ssoBindingKind === provider.kind;
                return (
                  <li
                    key={provider.kind}
                    className="flex items-center gap-3 border-b border-border px-3.5 py-3 last:border-b-0"
                  >
                    <span
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted [&_img]:block"
                      aria-hidden
                    >
                      {oauthProviderIcon(provider.kind)}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-[13px] leading-[1.3] font-semibold text-foreground">
                        {name}
                      </span>
                      <span className="text-xs leading-[1.35] text-muted-foreground">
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
              "absolute top-1/2 right-7 z-1 flex -translate-y-1/2",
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
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("account.settings")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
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
    </>
  );
}
