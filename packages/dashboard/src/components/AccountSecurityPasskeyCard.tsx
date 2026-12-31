import { Alert, Button, cn } from "@octop/ui";
import { Fingerprint, KeyRound } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { MfaStatus } from "../api/modules/auth";
import { isWebAuthnAvailable } from "../utils/webauthn";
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
import {
  UsageTips,
  formatPasskeyLastUsed,
  type ReauthAction,
} from "./AccountSecurityModals";

export function AccountSecurityPasskeyAndRecovery({
  status,
  timeZone,
  busy,
  canEnroll,
  hasFactor,
  passkeyIpHost,
  passkeyBlock,
  passkeyReady,
  canConfigurePasskeys,
  onRequestReauth,
  onRequestRemoveFactor,
}: {
  status: MfaStatus | null;
  timeZone: string;
  busy: boolean;
  canEnroll: boolean;
  hasFactor: boolean;
  passkeyIpHost: boolean;
  passkeyBlock: string | null;
  passkeyReady: boolean;
  canConfigurePasskeys: boolean;
  onRequestReauth: (action: ReauthAction) => void;
  onRequestRemoveFactor: (action: ReauthAction) => void;
}) {
  const { t } = useTranslation();
  const passkeyCount = status?.passkeys?.length ?? 0;

  return (
    <>
      <section className={CARD_CLASS}>
        <div className="flex flex-col gap-3">
          <div className={CARD_LEAD_CLASS}>
            <span
              className={cn(
                ICON_WRAP_CLASS,
                passkeyCount > 0 && ICON_WRAP_ON_CLASS,
              )}
              aria-hidden
            >
              <Fingerprint size={18} strokeWidth={1.75} />
            </span>
            <div className={CARD_IDENTITY_CLASS}>
              <h3 className={CARD_TITLE_CLASS}>
                {t("account.securityPasskeys")}
              </h3>
              {passkeyCount > 0 ? (
                <span className={cn(STATUS_PILL_CLASS, STATUS_PILL_ON_CLASS)}>
                  {t("account.securityPasskeyCount", {
                    count: passkeyCount,
                  })}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex min-w-0 flex-col items-stretch gap-3">
            <p className={CARD_DESC_CLASS}>
              {t("account.securityPasskeyDesc")}
            </p>
            {passkeyReady ? (
              <UsageTips
                label={t("account.securityHowTo")}
                items={[
                  t("account.securityPasskeyTip1"),
                  t("account.securityPasskeyTip2"),
                ]}
              />
            ) : null}
            {canEnroll && passkeyReady ? (
              <div className={CARD_ACTIONS_CLASS}>
                <Button
                  type="primary"
                  disabled={busy}
                  onClick={() =>
                    onRequestReauth({ kind: "passkey_add", name: "" })
                  }
                >
                  {t("account.securityPasskeyAdd")}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        {!passkeyReady || passkeyCount > 0 ? (
          <div className="flex min-w-0 flex-col gap-2.5 border-t border-border/60 pt-3">
            {!passkeyReady ? (
              <Alert
                type="info"
                showIcon
                message={
                  passkeyIpHost || passkeyBlock === "ip" ? (
                    t("account.securityPasskeyIpHost", {
                      host: window.location.hostname,
                      port: window.location.port || "80",
                    })
                  ) : !isWebAuthnAvailable() ? (
                    t("account.securityPasskeyHttps")
                  ) : (
                    <>
                      {t(
                        passkeyBlock === "origin"
                          ? "account.securityPasskeyOrigin"
                          : canConfigurePasskeys
                            ? "account.securityPasskeyUnconfiguredAdmin"
                            : "account.securityPasskeyUnconfigured",
                      )}
                      {canConfigurePasskeys ? (
                        <>
                          {" "}
                          <Link
                            className="whitespace-nowrap text-primary"
                            to="/admin/advanced?tab=webauthn"
                          >
                            {t("account.securityPasskeyOpenSettings")}
                          </Link>
                        </>
                      ) : null}
                    </>
                  )
                }
              />
            ) : null}
            {passkeyCount > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {(status?.passkeys ?? []).map((item) => (
                  <li
                    key={item.credential_id}
                    className="flex items-center gap-2 rounded-[10px] bg-muted/60 py-2 pr-2 pl-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] leading-[1.35] font-semibold text-foreground">
                        {item.name.trim() ||
                          t("account.securityPasskeyDefaultName")}
                      </span>
                      <span className="text-xs leading-[1.4] text-muted-foreground">
                        {formatPasskeyLastUsed(item.last_used_at, timeZone, t)}
                      </span>
                    </div>
                    {canEnroll ? (
                      <Button
                        type="text"
                        danger
                        size="small"
                        disabled={busy}
                        onClick={() =>
                          onRequestRemoveFactor({
                            kind: "passkey_remove",
                            credentialId: item.credential_id,
                          })
                        }
                      >
                        {t("account.securityPasskeyRemove")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className={CARD_CLASS}>
        <div className="flex flex-col gap-3">
          <div className={CARD_LEAD_CLASS}>
            <span
              className={cn(ICON_WRAP_CLASS, hasFactor && ICON_WRAP_ON_CLASS)}
              aria-hidden
            >
              <KeyRound size={18} strokeWidth={1.75} />
            </span>
            <div className={CARD_IDENTITY_CLASS}>
              <h3 className={CARD_TITLE_CLASS}>
                {t("account.securityRecovery")}
              </h3>
              {hasFactor ? (
                <span className={STATUS_PILL_CLASS}>
                  {t("account.securityRecoveryCount", {
                    count: status?.recovery_remaining ?? 0,
                  })}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex min-w-0 flex-col items-stretch gap-3">
            <p className={CARD_DESC_CLASS}>
              {hasFactor
                ? t("account.securityRecoveryDesc")
                : t("account.securityRecoveryNeedFactor")}
            </p>
            <UsageTips
              label={t("account.securityHowTo")}
              items={[
                t("account.securityRecoveryTip1"),
                t("account.securityRecoveryTip2"),
              ]}
            />
            {canEnroll && hasFactor ? (
              <div className={CARD_ACTIONS_CLASS}>
                <Button
                  disabled={busy}
                  onClick={() => onRequestReauth({ kind: "recovery_regen" })}
                >
                  {t("account.securityRecoveryRegenerate")}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </>
  );
}
