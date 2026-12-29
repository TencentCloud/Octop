import { lazy, Suspense, type ReactNode } from "react";
import {
  Form,
  Input,
  Button,
  Tag,
  Divider,
  Segmented,
  Badge as UiBadge,
  Button as UiButton,
  type FormInstance,
} from "@octop/ui";
import { KeyRound, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { authApi, type OctopUser } from "../api/modules/auth";
import type { TencentCloudAccountStatus } from "../api/modules/tencentCloudAuth";
import { authModeLabel } from "./TencentCloudAuthModal";
import { apiErrorMessage } from "../utils/apiError";
import { message } from "@/utils/message";
import type { LayoutMode } from "../layouts/layoutModeStorage";
import feishuIcon from "../assets/channels/feishu.svg";
import dingtalkIcon from "../assets/channels/dingtalk.svg";
import wecomIcon from "../assets/channels/wecom.svg";
import tencentCloudIcon from "../assets/providers/tencent-cloud.svg";
import { ProfileAvatarPicker } from "../pages/Admin/Users/ProfileAvatar";

const PaletteSwitcher = lazy(() => import("./PaletteSwitcher"));

const SECTION_TITLE_CLASS =
  "m-0 text-sm leading-[1.3] font-semibold text-foreground";

const SECTION_DESC_CLASS =
  "mt-1 mb-0 text-xs leading-[1.45] text-muted-foreground";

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

export function AvatarDropdownSettings({
  displayName,
  user,
  role,
  roleLabel,
  onUserChange,
  profileForm,
  handleSaveProfile,
  layoutMode,
  setLayoutMode,
  minimalNewUiPreview,
  setMinimalNewUiPreview,
  currentLang,
  handleLocaleChange,
  settingsOpen,
  ssoRows,
  providerDisplayName,
  linkedKinds,
  ssoBindingKind,
  canUnbindKind,
  handleUnbindOauth,
  handleBindOauth,
  tencentAccount,
  onOpenTencentModal,
}: {
  displayName: string;
  user: OctopUser | null;
  role: string | null;
  roleLabel: string;
  onUserChange?: (user: OctopUser) => void;
  profileForm: FormInstance<{ display_name: string }>;
  handleSaveProfile: (values: { display_name: string }) => void | Promise<void>;
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
  minimalNewUiPreview: boolean;
  setMinimalNewUiPreview: (next: boolean) => void;
  currentLang: string;
  handleLocaleChange: (val: string) => void;
  settingsOpen: boolean;
  ssoRows: { kind: string; display_name: string }[];
  providerDisplayName: (kind: string, displayName?: string) => string;
  linkedKinds: Set<string>;
  ssoBindingKind: string | null;
  canUnbindKind: (kind: string) => boolean;
  handleUnbindOauth: (kind: string) => void | Promise<void>;
  handleBindOauth: (kind: string) => void | Promise<void>;
  tencentAccount?: TencentCloudAccountStatus | null;
  onOpenTencentModal?: () => void;
}) {
  const { t } = useTranslation();
  return (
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

      {onOpenTencentModal ? (
        <>
          <Divider className="my-4!" />
          <section className="py-1">
            <div className="mb-3">
              <h3 className={SECTION_TITLE_CLASS}>
                {t("tencentAuth.accountSectionTitle")}
              </h3>
              <p className={SECTION_DESC_CLASS}>
                {t("tencentAuth.accountSectionDesc")}
              </p>
            </div>
            <ul className="m-0 list-none overflow-hidden rounded-[10px] border border-border bg-card p-0">
              <li className="flex items-center gap-3 px-3.5 py-3">
                <span
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted [&_img]:block"
                  aria-hidden
                >
                  <img
                    src={tencentCloudIcon}
                    alt=""
                    width={18}
                    height={18}
                    draggable={false}
                  />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[13px] leading-[1.3] font-semibold text-foreground">
                    {t("adminSso.tencent.kind")}
                  </span>
                  <span className="text-xs leading-[1.35] text-muted-foreground">
                    {tencentAccount?.authorized
                      ? `${authModeLabel(tencentAccount.auth_mode, t)}${
                          tencentAccount.identity?.account_id
                            ? ` · UIN ${tencentAccount.identity.account_id}`
                            : ""
                        }`
                      : t("account.ssoStatusUnlinked")}
                  </span>
                </div>
                <Button
                  size="small"
                  type={tencentAccount?.authorized ? "default" : "primary"}
                  onClick={onOpenTencentModal}
                >
                  {tencentAccount?.authorized
                    ? t("tencentAuth.manage")
                    : t("account.ssoConnect")}
                </Button>
              </li>
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}
