import type { ReactNode } from "react";
import { Button, Separator, Spinner } from "@octop/ui";
import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OauthProviderStatus } from "@/api/modules/auth";
import type { TencentPublicLoginStatus } from "@/api/modules/tencentCloudAuth";
import feishuIcon from "@/assets/channels/feishu.svg";
import dingtalkIcon from "@/assets/channels/dingtalk.svg";
import wecomIcon from "@/assets/channels/wecom.svg";
import googleIcon from "@/assets/providers/google.svg";
import tencentCloudIcon from "@/assets/providers/tencent-cloud.svg";

function providerLabel(
  provider: OauthProviderStatus,
  t: (key: string, opts?: Record<string, string>) => string,
): string {
  const name = provider.display_name.trim();
  if (name) return name;
  return t(`login.providerKind.${provider.kind}`, {
    defaultValue: provider.kind,
  });
}

function providerIcon(provider: OauthProviderStatus): ReactNode {
  if (provider.kind === "feishu") {
    return (
      <img src={feishuIcon} alt="" width={18} height={18} draggable={false} />
    );
  }
  if (provider.kind === "dingtalk") {
    return (
      <img src={dingtalkIcon} alt="" width={18} height={18} draggable={false} />
    );
  }
  if (provider.kind === "wecom") {
    return (
      <img src={wecomIcon} alt="" width={18} height={18} draggable={false} />
    );
  }
  const name = provider.display_name.trim().toLowerCase();
  if (
    provider.kind === "oidc" &&
    (name === "google" || name.includes("google"))
  ) {
    return (
      <img src={googleIcon} alt="" width={18} height={18} draggable={false} />
    );
  }
  return <KeyRound size={18} />;
}

interface LoginExternalButtonsProps {
  showDivider: boolean;
  tencentLogin: TencentPublicLoginStatus | null;
  showCreateLocal: boolean;
  localAccountExists: boolean;
  localLoading: boolean;
  providers: OauthProviderStatus[];
  ssoLoadingKind: string | null;
  onTencentClick: () => void;
  onLocalAccountClick: () => void;
  onSsoClick: (kind: string) => void;
}

export function LoginExternalButtons({
  showDivider,
  tencentLogin,
  showCreateLocal,
  localAccountExists,
  localLoading,
  providers,
  ssoLoadingKind,
  onTencentClick,
  onLocalAccountClick,
  onSsoClick,
}: LoginExternalButtonsProps) {
  const { t } = useTranslation();
  const hasAny =
    showCreateLocal || providers.length > 0 || Boolean(tencentLogin?.enabled);

  if (!hasAny) return null;

  return (
    <>
      {showDivider ? (
        <div className="flex w-full items-center gap-3 text-xs text-muted-foreground">
          <Separator className="flex-1" />
          <span>{t("login.or")}</span>
          <Separator className="flex-1" />
        </div>
      ) : null}

      {tencentLogin?.enabled ? (
        <Button
          type="button"
          variant="outline"
          size="lg"
          data-testid="login-tencent-cloud"
          className="h-11 w-full rounded-lg font-medium"
          disabled={ssoLoadingKind === "tencent_cloud"}
          onClick={onTencentClick}
        >
          {ssoLoadingKind === "tencent_cloud" ? (
            <Spinner className="size-4" />
          ) : (
            <img
              src={tencentCloudIcon}
              alt=""
              width={18}
              height={18}
              draggable={false}
            />
          )}
          {t("login.oidcWith", {
            name:
              tencentLogin.display_name.trim() || t("adminSso.tencent.kind"),
          })}
        </Button>
      ) : null}

      {showCreateLocal ? (
        <Button
          type="button"
          variant="outline"
          size="lg"
          data-testid="login-create-local"
          className="h-11 w-full rounded-lg font-medium"
          disabled={localLoading}
          onClick={onLocalAccountClick}
        >
          {localLoading ? <Spinner className="size-4" /> : null}
          {t(
            localAccountExists
              ? "login.signInLocalAccount"
              : "login.createLocalAccount",
          )}
        </Button>
      ) : null}

      {providers.map((provider) => (
        <Button
          key={provider.kind}
          type="button"
          variant="outline"
          size="lg"
          className="h-11 w-full rounded-lg font-medium"
          disabled={ssoLoadingKind === provider.kind}
          onClick={() => onSsoClick(provider.kind)}
        >
          {ssoLoadingKind === provider.kind ? (
            <Spinner className="size-4" />
          ) : (
            providerIcon(provider)
          )}
          {t("login.oidcWith", { name: providerLabel(provider, t) })}
        </Button>
      ))}
    </>
  );
}
