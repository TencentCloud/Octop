import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Form,
  Input,
  Spin,
  cn,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";
import { authApi, type MfaStatus, type OctopUser } from "../api/modules/auth";
import { apiErrorMessage, isNotFoundApiError } from "../utils/apiError";
import { useServerTimezone } from "../hooks/useServerTimezone";
import { useIsMobile } from "../hooks/useIsMobile";
import { userCan } from "../utils/permissions";
import {
  isWebAuthnAvailable,
  isWebAuthnIpHost,
  webauthnCreate,
  webauthnErrorMessage,
} from "../utils/webauthn";

import {
  CARD_ACTIONS_CLASS,
  CARD_CLASS,
  CARD_DESC_CLASS,
  CARD_IDENTITY_CLASS,
  CARD_LEAD_CLASS,
  CARD_TITLE_CLASS,
  ICON_WRAP_CLASS,
  ICON_WRAP_ON_CLASS,
  STATUS_PILL_CLASS,
  STATUS_PILL_ON_CLASS,
} from "./accountSecurityStyles";
import { ChangePasswordCard } from "./ChangePasswordCard";
import {
  AccountSecurityModals,
  AuthenticatorDownload,
  UsageTips,
  type ReauthAction,
} from "./AccountSecurityModals";
import { AccountSecurityPasskeyAndRecovery } from "./AccountSecurityPasskeyCard";

interface AccountSecurityDrawerProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Account MFA / passkey management. Uses SPEC routes under ``/api/auth/mfa/*``.
 * If routes are missing (404), show a clear unavailable message.
 */
export default function AccountSecurityDrawer({
  open,
  onClose,
}: AccountSecurityDrawerProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const timeZone = useServerTimezone();
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [profile, setProfile] = useState<OctopUser | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);

  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthAction, setReauthAction] = useState<ReauthAction | null>(null);
  const [reauthForm] = Form.useForm<{
    password: string;
    passkeyName?: string;
  }>();

  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [totpReauth, setTotpReauth] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");

  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const passkeyIpHost = isWebAuthnIpHost();
  const passkeyOk = isWebAuthnAvailable() && !passkeyIpHost;
  const canConfigurePasskeys = userCan(profile, "captcha");
  const passkeyBlock = status?.passkey_block ?? null;
  const passkeyReady = passkeyOk && passkeyBlock == null;

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setUnavailable(false);
    const mePromise = authApi.me().catch(() => null);
    try {
      setStatus(await authApi.mfaStatus());
    } catch (err) {
      if (isNotFoundApiError(err)) {
        setUnavailable(true);
        setStatus(null);
      } else {
        message.error(apiErrorMessage(err, t("account.securityLoadFailed"), t));
      }
    } finally {
      const me = await mePromise;
      if (me) setProfile(me);
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    void loadStatus();
    setTotpUri(null);
    setTotpReauth(null);
    setTotpCode("");
    setRecoveryCodes(null);
  }, [open, loadStatus]);

  const requestReauth = (action: ReauthAction) => {
    setReauthAction(action);
    reauthForm.resetFields();
    setReauthOpen(true);
  };

  /** Removing the last factor turns off MFA — confirm before password reauth. */
  const requestRemoveFactor = (action: ReauthAction) => {
    if (!status?.is_last_factor) {
      requestReauth(action);
      return;
    }
    showConfirmModal({
      title: t("account.securityDisableMfaTitle"),
      content: t("account.securityDisableMfaHint"),
      okText: t("common.confirm"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: () => {
        requestReauth(action);
      },
    });
  };

  const runWithReauth = async (password: string, action: ReauthAction) => {
    setBusy(true);
    try {
      const { reauth_token } = await authApi.mfaReauth(password);
      setReauthOpen(false);

      switch (action.kind) {
        case "totp_begin": {
          const begin = await authApi.mfaTotpBegin(reauth_token);
          setTotpUri(begin.otpauth_uri);
          setTotpReauth(reauth_token);
          setTotpCode("");
          break;
        }
        case "totp_disable": {
          await authApi.mfaTotpDisable(reauth_token);
          message.success(t("account.securityDisableSuccess"));
          setTotpUri(null);
          setTotpReauth(null);
          await loadStatus();
          break;
        }
        case "passkey_add": {
          const options = await authApi.mfaPasskeyRegisterOptions(reauth_token);
          const credential = await webauthnCreate(options);
          const label = action.name.trim();
          await authApi.mfaPasskeyRegisterVerify(
            reauth_token,
            credential,
            label || undefined,
          );
          message.success(t("account.securityPasskeyAdded"));
          await loadStatus();
          break;
        }
        case "passkey_remove": {
          await authApi.mfaPasskeyRemove(reauth_token, action.credentialId);
          message.success(t("account.securityPasskeyRemoved"));
          await loadStatus();
          break;
        }
        case "recovery_regen": {
          const result = await authApi.mfaRecoveryRegenerate(reauth_token);
          setRecoveryCodes(result.recovery_codes ?? []);
          message.success(t("account.securityRecoveryRegenSuccess"));
          await loadStatus();
          break;
        }
      }
    } catch (err) {
      message.error(
        webauthnErrorMessage(err, t) ??
          apiErrorMessage(err, t("account.securityReauthFailed"), t),
      );
    } finally {
      setBusy(false);
    }
  };

  const confirmTotp = async () => {
    if (!totpReauth || !totpCode.trim()) return;
    setBusy(true);
    try {
      const result = await authApi.mfaTotpConfirm(totpReauth, totpCode.trim());
      setTotpUri(null);
      setTotpReauth(null);
      setTotpCode("");
      if (result.recovery_codes?.length) {
        setRecoveryCodes(result.recovery_codes);
      }
      message.success(t("account.securityEnrollSuccess"));
      await loadStatus();
    } catch (err) {
      message.error(apiErrorMessage(err, t("login.mfaFailed"), t));
    } finally {
      setBusy(false);
    }
  };

  const hasPassword = profile?.has_password !== false;
  const ssoLinked = Boolean(
    profile?.sso_linked || (profile?.sso_identities?.length ?? 0) > 0,
  );
  const ssoOnly = profile != null && !hasPassword && ssoLinked;
  const canEnroll = !unavailable && !ssoOnly;
  const hasFactor =
    Boolean(status?.totp_verified) || (status?.passkeys.length ?? 0) > 0;

  const body = (
    <div className="flex flex-col gap-3.5">
      {loading ? (
        <div className="flex justify-center py-12">
          <Spin />
        </div>
      ) : (
        <>
          {hasPassword ? <ChangePasswordCard /> : null}
          {unavailable ? (
            <Alert
              type="info"
              showIcon
              message={t("account.securityUnavailable")}
            />
          ) : (
            <>
              <div className="flex flex-col gap-1 px-1 pt-0.5">
                <p className="m-0 text-[13px] leading-[1.6] text-pretty text-foreground/80">
                  {t("account.securityHint")}
                </p>
                <p className="m-0 text-xs leading-normal text-pretty text-muted-foreground">
                  {t("account.securityCliNote")}
                </p>
              </div>
              {(ssoLinked || ssoOnly) && (
                <Alert
                  type="warning"
                  showIcon
                  message={
                    ssoOnly
                      ? t("account.securitySsoOnly")
                      : t("account.securitySsoBypass")
                  }
                />
              )}

              <div className="flex flex-col gap-2.5">
                <section className={CARD_CLASS}>
                  <div className="flex flex-col gap-3">
                    <div className={CARD_LEAD_CLASS}>
                      <span
                        className={cn(
                          ICON_WRAP_CLASS,
                          status?.totp_verified && ICON_WRAP_ON_CLASS,
                        )}
                        aria-hidden
                      >
                        <ShieldCheck size={18} strokeWidth={1.75} />
                      </span>
                      <div className={CARD_IDENTITY_CLASS}>
                        <h3 className={CARD_TITLE_CLASS}>
                          {t("account.securityTotp")}
                        </h3>
                        <span
                          className={cn(
                            STATUS_PILL_CLASS,
                            status?.totp_verified && STATUS_PILL_ON_CLASS,
                          )}
                        >
                          {status?.totp_verified
                            ? t("account.securityTotpEnabled")
                            : t("account.securityTotpDisabled")}
                        </span>
                      </div>
                    </div>
                    {!totpUri ? (
                      <div className="flex min-w-0 flex-col items-stretch gap-3">
                        <p className={CARD_DESC_CLASS}>
                          {t("account.securityTotpDesc")}
                        </p>
                        <UsageTips
                          label={t("account.securityHowTo")}
                          items={[
                            t("account.securityTotpTip1"),
                            t("account.securityTotpTip2"),
                          ]}
                          extra={
                            <AuthenticatorDownload
                              label={t("account.securityTotpDownload")}
                            />
                          }
                        />
                        {canEnroll ? (
                          <div className={CARD_ACTIONS_CLASS}>
                            {!status?.totp_verified ? (
                              <Button
                                type="primary"
                                disabled={busy}
                                onClick={() =>
                                  requestReauth({ kind: "totp_begin" })
                                }
                              >
                                {t("account.securityTotpEnroll")}
                              </Button>
                            ) : (
                              <Button
                                danger
                                disabled={busy}
                                onClick={() =>
                                  requestRemoveFactor({ kind: "totp_disable" })
                                }
                              >
                                {t("account.securityTotpDisable")}
                              </Button>
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {totpUri ? (
                    <div className="flex flex-col items-stretch gap-3 rounded-[10px] bg-muted/60 p-3">
                      <p className={CARD_DESC_CLASS}>
                        {t("account.securityTotpScan")}
                      </p>
                      <AuthenticatorDownload
                        label={t("account.securityTotpDownload")}
                      />
                      <div className="self-center rounded-xl bg-white p-2.5 shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
                        <QRCodeSVG value={totpUri} size={168} />
                      </div>
                      <Input
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder={t("account.securityTotpCode")}
                        maxLength={8}
                        autoComplete="one-time-code"
                      />
                      <div className={CARD_ACTIONS_CLASS}>
                        <Button
                          onClick={() => {
                            setTotpUri(null);
                            setTotpReauth(null);
                            setTotpCode("");
                          }}
                        >
                          {t("common.cancel")}
                        </Button>
                        <Button
                          type="primary"
                          loading={busy}
                          disabled={!totpCode.trim()}
                          onClick={() => void confirmTotp()}
                        >
                          {t("account.securityTotpConfirm")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </section>

                <AccountSecurityPasskeyAndRecovery
                  status={status}
                  timeZone={timeZone}
                  busy={busy}
                  canEnroll={canEnroll}
                  hasFactor={hasFactor}
                  passkeyIpHost={passkeyIpHost}
                  passkeyBlock={passkeyBlock}
                  passkeyReady={passkeyReady}
                  canConfigurePasskeys={canConfigurePasskeys}
                  onRequestReauth={requestReauth}
                  onRequestRemoveFactor={requestRemoveFactor}
                />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );

  return (
    <>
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
              {t("account.security")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
            {body}
          </div>
        </SheetContent>
      </Sheet>

      <AccountSecurityModals
        reauthOpen={reauthOpen}
        setReauthOpen={setReauthOpen}
        busy={busy}
        reauthForm={reauthForm}
        reauthAction={reauthAction}
        onRunWithReauth={(password, action) =>
          void runWithReauth(password, action)
        }
        recoveryCodes={recoveryCodes}
        setRecoveryCodes={setRecoveryCodes}
      />
    </>
  );
}
