import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Button,
  CardContent,
  Checkbox,
  Input,
  Label,
  Spinner,
  Tray,
  TrayCard,
} from "@octop/ui";
import { message } from "@/utils/message";

import { Eye, EyeOff, Fingerprint, Lock, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  clearAuthToken,
  setAuthToken,
  setRememberLoginPreference,
} from "@/api";
import {
  authApi,
  isMfaChallenge,
  type LdapStatus,
  type MfaChallengeResponse,
  type MfaMethod,
  type OauthProviderStatus,
} from "@/api/modules/auth";
import {
  tencentCloudAuthApi,
  type TencentPublicLoginStatus,
} from "@/api/modules/tencentCloudAuth";
import TencentCloudAuthModal from "@/components/TencentCloudAuthModal";
import { apiErrorMessage } from "@/utils/apiError";
import { useBranding, wordmark } from "@/context/branding";
import { refreshServerLabels } from "@/i18n";
import { applyUserLocale, applyGuestLocale } from "@/utils/locale";
import {
  isSsoPopup,
  isSsoPopupMessage,
  notifySsoOpener,
  openSsoPopup,
} from "@/utils/ssoPopup";
import {
  isConditionalMediationAvailable,
  isWebAuthnAbortError,
  isWebAuthnAvailable,
  isWebAuthnIpHost,
  webauthnErrorMessage,
  webauthnGet,
  webauthnGetConditional,
} from "@/utils/webauthn";
import CaptchaField, { type CaptchaFieldHandle } from "./CaptchaField";
import { LoginExternalButtons } from "./LoginExternalButtons";
import { LoginMfaStep } from "./LoginMfaStep";
import ForgotPasswordModal from "./ForgotPasswordModal";
import { type PublicCaptchaConfig } from "./captchaAdapters";
import {
  desktopLocalAutoLoginHeld,
  isLocalDesktopUser,
  releaseDesktopLocalAutoLogin,
  renewDesktopSession,
} from "@/api/desktopSession";
import { isDesktopShell } from "@/utils/desktopBridge";

// Per page load, not per mount: the point is to stop a renew/refuse cycle from
// ping-ponging between /login and /chat.
let desktopAutoLoginTried = false;

type MfaStepMode = "totp" | "recovery" | "passkey";

function spacedTwoHan(label: string): string {
  // Buttons may insert a space between a two-character Chinese label.
  if (/^[\u4e00-\u9fff]{2}$/.test(label)) return `${label[0]} ${label[1]}`;
  return label;
}

function defaultMfaMode(methods: MfaMethod[]): MfaStepMode {
  // Prefer the factor the user actually enrolled; recovery is a fallback only.
  if (methods.includes("totp")) return "totp";
  if (methods.includes("webauthn")) return "passkey";
  if (methods.includes("recovery")) return "recovery";
  return "totp";
}

export default function LoginPage() {
  const { t } = useTranslation();
  const branding = useBranding();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [providers, setProviders] = useState<OauthProviderStatus[]>([]);
  const [ldap, setLdap] = useState<LdapStatus | null>(null);
  const [tencentLogin, setTencentLogin] =
    useState<TencentPublicLoginStatus | null>(null);
  const [tencentModalOpen, setTencentModalOpen] = useState(false);
  const [localLoginEnabled, setLocalLoginEnabled] = useState(true);
  const [authStatusLoaded, setAuthStatusLoaded] = useState(false);
  const [ssoLoadingKind, setSsoLoadingKind] = useState<string | null>(null);
  const [captchaReady, setCaptchaReady] = useState(false);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [showCreateLocal, setShowCreateLocal] = useState(false);
  const [localAccountExists, setLocalAccountExists] = useState(false);
  const [localLoading, setLocalLoading] = useState(false);
  const [captcha, setCaptcha] = useState<PublicCaptchaConfig>({
    provider: "slider",
  });
  const captchaRef = useRef<CaptchaFieldHandle>(null);

  // MFA challenge — mfa_token stays in React state only (never localStorage).
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallengeResponse | null>(
    null,
  );
  const [mfaMode, setMfaMode] = useState<MfaStepMode>("totp");
  const [mfaCode, setMfaCode] = useState("");
  const [passkeyAvailable] = useState(() => isWebAuthnAvailable());
  const [passkeyIpHost] = useState(() => isWebAuthnIpHost());
  const [passwordlessLogin, setPasswordlessLogin] = useState(false);
  const [conditionalOk, setConditionalOk] = useState(false);
  const conditionalAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void applyGuestLocale();
  }, []);

  // Desktop: landing here does not mean a signed-out user. The shell holds a
  // device credential and the wizard minted a password no human ever types, so
  // try a refresh before showing a form nobody can fill in. Runs once per page
  // load, so a server that keeps refusing cannot bounce us in a loop.
  useEffect(() => {
    if (desktopAutoLoginTried) return;
    desktopAutoLoginTried = true;
    // Logout of the local account sets this so the form stays up for other
    // accounts. The flag dies with the window; the next launch can enter again.
    if (desktopLocalAutoLoginHeld()) return;
    let cancelled = false;
    void renewDesktopSession().then((issued) => {
      if (
        cancelled ||
        !issued?.access_token ||
        !isLocalDesktopUser(issued.access_token)
      ) {
        return;
      }
      setAuthToken(issued.access_token, true);
      navigate("/chat", { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;
    void isConditionalMediationAvailable().then((ok) => {
      if (!cancelled) setConditionalOk(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    authApi
      .getAuthStatus()
      .then((status) => {
        if (cancelled) return;
        if (status.setup_required) {
          clearAuthToken();
          navigate("/setup", { replace: true });
          return;
        }
        setLocalLoginEnabled(status.local_login_enabled !== false);
        setAuthStatusLoaded(true);
        if (isDesktopShell()) {
          setShowCreateLocal(true);
          setLocalAccountExists(status.local_account);
        }
        // Only probe OIDC / captcha after setup is done — otherwise lockdown 503s.
        authApi
          .getOauthStatus()
          .then((next) => {
            if (!cancelled) {
              setProviders(next.providers.filter((item) => item.enabled));
            }
          })
          .catch(() => {});
        authApi
          .getLdapStatus()
          .then((next) => {
            if (!cancelled) setLdap(next);
          })
          .catch(() => {});
        tencentCloudAuthApi
          .getLoginStatus()
          .then((next) => {
            if (!cancelled) setTencentLogin(next);
          })
          .catch(() => {});
        authApi
          .getPasskeyLoginStatus()
          .then((next) => {
            if (!cancelled) {
              setPasswordlessLogin(next.passwordless_login === true);
            }
          })
          .catch(() => {});
        authApi
          .getCaptcha()
          .then((next) => {
            if (!cancelled) setCaptcha(next);
          })
          .catch(() => {
            if (!cancelled) setCaptcha({ provider: "slider" });
          });
      })
      .catch(() => {
        // Backend unreachable — let the user attempt login and show a real
        // error from the request itself; redirecting blindly to /setup
        // would mask the actual problem.
      });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  useEffect(() => {
    const code = searchParams.get("oidc_error");
    if (!code) return;
    if (notifySsoOpener({ ok: false, error: code })) return;
    message.error(
      t(`login.oidcError.${code}`, {
        defaultValue: t("login.oidcError.generic"),
      }),
    );
    navigate("/login", { replace: true });
  }, [navigate, searchParams, t]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isSsoPopupMessage(event, window.location.origin) || !event.data.ok) {
        if (
          isSsoPopupMessage(event, window.location.origin) &&
          !event.data.ok
        ) {
          setSsoLoadingKind(null);
          const code = event.data.error || "generic";
          message.error(
            t(`login.oidcError.${code}`, {
              defaultValue: t("login.oidcError.generic"),
            }),
          );
        }
        return;
      }
      if (event.data.access_token) {
        setAuthToken(event.data.access_token, event.data.remember ?? true);
      }
      window.location.replace(event.data.redirect || "/chat");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [t]);

  const resetCaptcha = () => {
    setCaptchaReady(false);
    setCaptchaResetKey((k) => k + 1);
  };

  const finishLogin = useCallback(
    async (accessToken: string, locale: string | null | undefined) => {
      conditionalAbortRef.current?.abort();
      setAuthToken(accessToken, remember);
      setMfaChallenge(null);
      setMfaCode("");
      const applied = await applyUserLocale(locale);
      void refreshServerLabels(applied);
      navigate("/chat", { replace: true });
    },
    [navigate, remember],
  );

  const showPasswordForm = localLoginEnabled || Boolean(ldap?.enabled);

  // Conditional UI: passkeys appear in the username autofill when available.
  useEffect(() => {
    if (
      mfaChallenge ||
      !showPasswordForm ||
      !passwordlessLogin ||
      !passkeyAvailable ||
      passkeyIpHost ||
      !conditionalOk
    ) {
      return;
    }
    let cancelled = false;
    const ac = new AbortController();
    conditionalAbortRef.current = ac;
    void (async () => {
      try {
        const options = await authApi.passkeyLoginOptions();
        if (cancelled || ac.signal.aborted) return;
        const credential = await webauthnGetConditional(options, ac.signal);
        if (cancelled || ac.signal.aborted) return;
        setLoading(true);
        const res = await authApi.passkeyLoginVerify(credential);
        await finishLogin(res.access_token, res.user.locale);
      } catch (err) {
        if (cancelled || ac.signal.aborted || isWebAuthnAbortError(err)) {
          return;
        }
        // User dismissed autofill / no matching passkey — stay silent.
        const name =
          err && typeof err === "object" && "name" in err
            ? String((err as { name?: string }).name || "")
            : "";
        if (name === "NotAllowedError") return;
        message.error(
          webauthnErrorMessage(err, t) ??
            apiErrorMessage(err, t("login.passkeyFailed"), t),
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      ac.abort();
      if (conditionalAbortRef.current === ac) {
        conditionalAbortRef.current = null;
      }
    };
  }, [
    conditionalOk,
    finishLogin,
    mfaChallenge,
    passkeyAvailable,
    passkeyIpHost,
    passwordlessLogin,
    showPasswordForm,
    t,
  ]);

  const clearMfaStep = () => {
    setMfaChallenge(null);
    setMfaCode("");
    setPassword("");
    resetCaptcha();
  };

  const onSso = async (kind: string) => {
    setSsoLoadingKind(kind);
    setRememberLoginPreference(remember);
    let popup: Window | null = null;
    if (kind !== "oidc") {
      popup = openSsoPopup();
    }
    try {
      const { authorization_url } = await authApi.startOauth(kind, "/chat");
      if (kind === "oidc") {
        window.location.href = authorization_url;
        return;
      }
      if (popup && !popup.closed) {
        popup.location.href = authorization_url;
        const timer = window.setInterval(() => {
          if (!popup || popup.closed) {
            window.clearInterval(timer);
            setSsoLoadingKind((current) => (current === kind ? null : current));
          }
        }, 400);
      } else {
        popup?.close();
        message.error(t("account.ssoPopupBlocked"));
        setSsoLoadingKind(null);
      }
    } catch (err) {
      popup?.close();
      message.error(apiErrorMessage(err, t("login.oidcStartFailed"), t));
      setSsoLoadingKind(null);
    }
  };

  const onTencentLoginClick = async () => {
    if (!tencentLogin?.enabled) return;
    setRememberLoginPreference(remember);
    if (
      tencentLogin.allow_oauth &&
      !tencentLogin.allow_cam &&
      tencentLogin.oauth_flow === "callback"
    ) {
      setSsoLoadingKind("tencent_cloud");
      const popup = openSsoPopup();
      try {
        const started = await tencentCloudAuthApi.startOauthLogin("/chat");
        if (popup && !popup.closed) {
          popup.location.href = started.auth_url;
          const timer = window.setInterval(() => {
            if (!popup || popup.closed) {
              window.clearInterval(timer);
              setSsoLoadingKind((current) =>
                current === "tencent_cloud" ? null : current,
              );
            }
          }, 400);
        } else {
          popup?.close();
          message.error(t("account.ssoPopupBlocked"));
          setSsoLoadingKind(null);
        }
      } catch (err) {
        popup?.close();
        message.error(apiErrorMessage(err, t("login.oidcStartFailed"), t));
        setSsoLoadingKind(null);
      }
      return;
    }
    setTencentModalOpen(true);
  };

  const handleLocalAccount = async () => {
    if (!localAccountExists) {
      navigate("/setup?localAccount=1");
      return;
    }
    setLocalLoading(true);
    try {
      releaseDesktopLocalAutoLogin();
      const issued = await renewDesktopSession();
      if (!issued?.access_token || !isLocalDesktopUser(issued.access_token)) {
        message.error(t("login.localSignInFailed"));
        return;
      }
      setAuthToken(issued.access_token, true);
      navigate("/chat", { replace: true });
    } finally {
      setLocalLoading(false);
    }
  };

  const handleLogin = async () => {
    if (!username || !password || !captchaReady) return;
    setLoading(true);
    try {
      const token = await captchaRef.current?.getToken();
      const res = await authApi.login(username, password, token);
      if (isMfaChallenge(res)) {
        setMfaChallenge(res);
        setMfaMode(defaultMfaMode(res.methods));
        setMfaCode("");
        setPassword("");
        return;
      }
      await finishLogin(res.access_token, res.user.locale);
    } catch (err) {
      message.error(apiErrorMessage(err, t("login.failed"), t));
      resetCaptcha();
    } finally {
      setLoading(false);
    }
  };

  const handleMfaVerify = async () => {
    if (!mfaChallenge || !mfaCode.trim()) return;
    setLoading(true);
    try {
      const method: MfaMethod = mfaMode === "recovery" ? "recovery" : "totp";
      const res = await authApi.mfaVerify({
        mfa_token: mfaChallenge.mfa_token,
        method,
        code: mfaCode.trim(),
      });
      await finishLogin(res.access_token, res.user.locale);
    } catch (err) {
      message.error(apiErrorMessage(err, t("login.mfaFailed"), t));
    } finally {
      setLoading(false);
    }
  };

  const handleMfaPasskey = async () => {
    if (!mfaChallenge) return;
    if (!passkeyAvailable) {
      message.warning(t("login.mfaPasskeyUnavailable"));
      return;
    }
    if (passkeyIpHost) {
      message.warning(t("apiErrors.WEBAUTHN_INVALID_DOMAIN"));
      return;
    }
    setLoading(true);
    try {
      const options = await authApi.mfaPasskeyOptions(mfaChallenge.mfa_token);
      const credential = await webauthnGet(options);
      const res = await authApi.mfaVerify({
        mfa_token: mfaChallenge.mfa_token,
        method: "webauthn",
        credential,
      });
      await finishLogin(res.access_token, res.user.locale);
    } catch (err) {
      message.error(
        webauthnErrorMessage(err, t) ??
          apiErrorMessage(err, t("login.mfaFailed"), t),
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeyLogin = async () => {
    if (!passkeyAvailable) {
      message.warning(t("login.passkeyHttpsRequired"));
      return;
    }
    if (passkeyIpHost) {
      message.warning(t("apiErrors.WEBAUTHN_INVALID_DOMAIN"));
      return;
    }
    // Modal ceremony — abort Conditional UI so only one get() runs.
    conditionalAbortRef.current?.abort();
    setLoading(true);
    try {
      const options = await authApi.passkeyLoginOptions();
      const credential = await webauthnGet(options);
      const res = await authApi.passkeyLoginVerify(credential);
      await finishLogin(res.access_token, res.user.locale);
    } catch (err) {
      if (isWebAuthnAbortError(err)) return;
      message.error(
        webauthnErrorMessage(err, t) ??
          apiErrorMessage(err, t("login.passkeyFailed"), t),
      );
    } finally {
      setLoading(false);
    }
  };

  if (isSsoPopup() && searchParams.get("oidc_error")) {
    return null;
  }

  // .login-screen always renders on a dark surface, so always use the white wordmark.
  const logo = (
    <img
      src={wordmark(branding, true)}
      alt="Octop"
      className="mx-auto block h-12 w-auto max-w-65 object-contain"
    />
  );

  if (mfaChallenge) {
    return (
      <LoginMfaStep
        logo={logo}
        mfaChallenge={mfaChallenge}
        mfaMode={mfaMode}
        setMfaMode={setMfaMode}
        mfaCode={mfaCode}
        setMfaCode={setMfaCode}
        loading={loading}
        passkeyAvailable={passkeyAvailable}
        handleMfaVerify={handleMfaVerify}
        handleMfaPasskey={handleMfaPasskey}
        clearMfaStep={clearMfaStep}
      />
    );
  }

  return (
    <div className="login-screen box-border flex min-h-dvh items-center justify-center bg-sidebar p-6 pt-[max(24px,env(safe-area-inset-top,0px))] pr-[max(16px,env(safe-area-inset-right,0px))] pb-[max(24px,env(safe-area-inset-bottom,0px))] pl-[max(16px,env(safe-area-inset-left,0px))]">
      <Tray className="octop-blur-in w-full max-w-sm rounded-3xl">
        <TrayCard className="w-full gap-0 rounded-[18px] py-0 shadow-(--shadow-surface)">
          <CardContent className="flex flex-col items-center gap-5 px-8 pt-10 pb-8">
            {logo}

            <h2 className="m-0 text-center text-xl font-semibold tracking-tight text-foreground">
              {t("login.title")}
            </h2>

            {showPasswordForm ? (
              <>
                <div className="relative w-full">
                  <User className="login-field-icon pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                  <Input
                    placeholder={t("login.username")}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete={
                      passwordlessLogin ? "username webauthn" : "username"
                    }
                    name="username"
                    autoFocus
                    className="h-10 rounded-lg pl-9"
                  />
                </div>

                <div className="relative w-full">
                  <Lock className="login-field-icon pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                  <Input
                    type={passwordVisible ? "text" : "password"}
                    placeholder={t("login.password")}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleLogin();
                    }}
                    autoComplete="current-password"
                    name="password"
                    className="h-10 rounded-lg pr-9 pl-9"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={
                      passwordVisible ? "hide password" : "show password"
                    }
                    onClick={() => setPasswordVisible((prev) => !prev)}
                    className="login-eye absolute top-1/2 right-3 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center transition-colors"
                  >
                    {passwordVisible ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>

                {ldap?.enabled && (
                  <p className="-mt-2 mb-0 w-full text-center text-xs leading-normal text-muted-foreground">
                    {t(
                      localLoginEnabled
                        ? "login.ldapHint"
                        : "login.ldapOnlyHint",
                      {
                        name:
                          ldap.display_name.trim() || t("adminSso.ldap.kind"),
                      },
                    )}
                  </p>
                )}

                <CaptchaField
                  ref={captchaRef}
                  config={captcha}
                  resetKey={captchaResetKey}
                  slideHint={t("login.slideHint")}
                  slideVerifiedLabel={t("login.slideVerified")}
                  unsupportedLabel={t("login.unsupportedCaptcha")}
                  onReadyChange={setCaptchaReady}
                />

                <div className="flex w-full items-center justify-between gap-3">
                  <Label
                    htmlFor="login-remember"
                    className="cursor-pointer font-normal text-muted-foreground"
                  >
                    <Checkbox
                      id="login-remember"
                      aria-label={t("login.remember")}
                      checked={remember}
                      onCheckedChange={(checked) => setRemember(checked)}
                    />
                    <span>{t("login.remember")}</span>
                  </Label>
                  {localLoginEnabled ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      data-testid="login-forgot-password-toggle"
                      onClick={() => setShowForgotHelp(true)}
                      className="h-auto shrink-0 p-0 text-xs font-normal text-muted-foreground hover:text-foreground"
                    >
                      {t("login.forgotPassword", "Forgot password?")}
                    </Button>
                  ) : null}
                </div>
                <ForgotPasswordModal
                  open={showForgotHelp}
                  onClose={() => setShowForgotHelp(false)}
                />

                <Button
                  type="button"
                  size="lg"
                  className="h-11 w-full rounded-lg font-medium"
                  onClick={() => void handleLogin()}
                  disabled={loading || !username || !password || !captchaReady}
                >
                  {loading ? <Spinner className="size-4" /> : null}
                  {spacedTwoHan(t("login.submit"))}
                </Button>
              </>
            ) : (
              <p
                data-testid="login-external-only-hint"
                className="m-0 w-full text-center text-[13px] leading-relaxed text-muted-foreground"
              >
                {showCreateLocal ||
                providers.length > 0 ||
                tencentLogin?.enabled ||
                passwordlessLogin ||
                !authStatusLoaded
                  ? t("login.externalOnlyHint")
                  : t("login.noMethodsAvailable")}
              </p>
            )}

            {passwordlessLogin ? (
              passkeyAvailable && !passkeyIpHost ? (
                showPasswordForm && conditionalOk ? (
                  <Button
                    type="button"
                    variant="link"
                    className="h-9 w-full font-medium"
                    disabled={loading}
                    onClick={() => void handlePasskeyLogin()}
                  >
                    {loading ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Fingerprint className="size-4" />
                    )}
                    {t("login.passkeySignIn")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    className="h-11 w-full rounded-lg font-medium"
                    disabled={loading}
                    onClick={() => void handlePasskeyLogin()}
                  >
                    {loading ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Fingerprint className="size-4" />
                    )}
                    {t("login.passkeySignIn")}
                  </Button>
                )
              ) : (
                <p className="-mt-2 mb-0 w-full text-center text-xs leading-normal text-muted-foreground">
                  {passkeyIpHost
                    ? t("apiErrors.WEBAUTHN_INVALID_DOMAIN")
                    : t("login.passkeyHttpsRequired")}
                </p>
              )
            ) : null}

            <LoginExternalButtons
              showDivider={showPasswordForm}
              tencentLogin={tencentLogin}
              showCreateLocal={showCreateLocal}
              localAccountExists={localAccountExists}
              localLoading={localLoading}
              providers={providers}
              ssoLoadingKind={ssoLoadingKind}
              onTencentClick={() => void onTencentLoginClick()}
              onLocalAccountClick={() => void handleLocalAccount()}
              onSsoClick={(kind) => void onSso(kind)}
            />
          </CardContent>
        </TrayCard>
      </Tray>
      <TencentCloudAuthModal
        open={tencentModalOpen}
        mode="login"
        allowOauth={tencentLogin?.allow_oauth ?? true}
        allowCam={tencentLogin?.allow_cam ?? true}
        oauthFlow={tencentLogin?.oauth_flow ?? "tccli"}
        showTccliImport={false}
        onClose={() => setTencentModalOpen(false)}
        onLoginSuccess={(res) => finishLogin(res.access_token, res.user.locale)}
      />
    </div>
  );
}
