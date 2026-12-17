import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Button, CardContent, Input, Spinner, Tray, TrayCard } from "@octop/ui";
import { Fingerprint, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MfaChallengeResponse, MfaMethod } from "../../api/modules/auth";

type MfaStepMode = "totp" | "recovery" | "passkey";

function mfaHintKey(methods: MfaMethod[], mode: MfaStepMode): string {
  if (mode === "passkey") return "login.mfaHintPasskey";
  if (mode === "recovery") return "login.mfaHintRecovery";
  if (methods.includes("webauthn") || methods.includes("recovery")) {
    return "login.mfaHint";
  }
  return "login.mfaHintTotp";
}

export function LoginMfaStep({
  logo,
  mfaChallenge,
  mfaMode,
  setMfaMode,
  mfaCode,
  setMfaCode,
  loading,
  passkeyAvailable,
  handleMfaVerify,
  handleMfaPasskey,
  clearMfaStep,
}: {
  logo: ReactNode;
  mfaChallenge: MfaChallengeResponse;
  mfaMode: MfaStepMode;
  setMfaMode: Dispatch<SetStateAction<MfaStepMode>>;
  mfaCode: string;
  setMfaCode: Dispatch<SetStateAction<string>>;
  loading: boolean;
  passkeyAvailable: boolean;
  handleMfaVerify: () => void | Promise<void>;
  handleMfaPasskey: () => void | Promise<void>;
  clearMfaStep: () => void;
}) {
  const { t } = useTranslation();
  const methods = mfaChallenge.methods;
  const showTotp = methods.includes("totp");
  const showRecovery = methods.includes("recovery");
  const showPasskey = methods.includes("webauthn");
  const showCodeField =
    (mfaMode === "totp" && showTotp) ||
    (mfaMode === "recovery" && showRecovery);
  const codeLabel =
    mfaMode === "recovery" ? t("login.mfaRecovery") : t("login.mfaTotp");
  const codePlaceholder =
    mfaMode === "recovery"
      ? t("login.mfaRecoveryPlaceholder")
      : t("login.mfaTotpPlaceholder");

  return (
    <div className="login-screen box-border flex min-h-dvh items-center justify-center bg-sidebar p-6 pt-[max(24px,env(safe-area-inset-top,0px))] pr-[max(16px,env(safe-area-inset-right,0px))] pb-[max(24px,env(safe-area-inset-bottom,0px))] pl-[max(16px,env(safe-area-inset-left,0px))]">
      <Tray className="octop-blur-in w-full max-w-sm rounded-3xl">
        <TrayCard className="w-full gap-0 rounded-[18px] py-0 shadow-(--shadow-surface)">
          <CardContent className="flex flex-col items-center gap-5 px-8 pt-10 pb-8">
            {logo}
            <h2 className="m-0 text-center text-xl font-semibold tracking-tight text-foreground">
              {t("login.mfaTitle")}
            </h2>
            {mfaChallenge.user_hint ? (
              <p className="m-0 text-center text-sm text-muted-foreground">
                {mfaChallenge.user_hint}
              </p>
            ) : null}
            <p className="m-0 text-center text-sm leading-relaxed text-muted-foreground">
              {t(mfaHintKey(methods, mfaMode))}
            </p>

            {showCodeField ? (
              <>
                <div className="relative w-full">
                  <Lock className="login-field-icon pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                  <Input
                    placeholder={codePlaceholder}
                    aria-label={codeLabel}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleMfaVerify();
                    }}
                    autoFocus
                    autoComplete="one-time-code"
                    className="h-10 rounded-lg pl-9"
                  />
                </div>
                <Button
                  type="button"
                  size="lg"
                  className="h-11 w-full rounded-lg font-medium"
                  onClick={() => void handleMfaVerify()}
                  disabled={loading || !mfaCode.trim()}
                >
                  {loading ? <Spinner className="size-4" /> : null}
                  {t("login.mfaVerify")}
                </Button>
              </>
            ) : null}

            {mfaMode === "passkey" && showPasskey ? (
              <Button
                type="button"
                size="lg"
                className="h-11 w-full rounded-lg font-medium"
                disabled={loading}
                onClick={() => void handleMfaPasskey()}
              >
                {loading ? (
                  <Spinner className="size-4" />
                ) : (
                  <Fingerprint className="size-4" />
                )}
                {t("login.mfaUsePasskey")}
              </Button>
            ) : null}

            <div className="flex w-full flex-col gap-1.5">
              {showTotp && mfaMode !== "totp" ? (
                <Button
                  type="button"
                  variant="link"
                  onClick={() => setMfaMode("totp")}
                >
                  {t("login.mfaUseTotp")}
                </Button>
              ) : null}
              {showRecovery && mfaMode !== "recovery" ? (
                <Button
                  type="button"
                  variant="link"
                  onClick={() => setMfaMode("recovery")}
                >
                  {t("login.mfaUseRecovery")}
                </Button>
              ) : null}
              {showPasskey && mfaMode !== "passkey" ? (
                <Button
                  type="button"
                  variant="link"
                  onClick={() => setMfaMode("passkey")}
                >
                  <Fingerprint className="size-4" />
                  {t("login.mfaUsePasskey")}
                </Button>
              ) : null}
              {showPasskey && !passkeyAvailable ? (
                <p className="m-0 text-center text-xs leading-normal text-muted-foreground">
                  {t("login.mfaPasskeyUnavailable")}
                </p>
              ) : null}
              <Button type="button" variant="link" onClick={clearMfaStep}>
                {t("login.mfaBack")}
              </Button>
            </div>
          </CardContent>
        </TrayCard>
      </Tray>
    </div>
  );
}
