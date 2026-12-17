import { type Dispatch, type SetStateAction } from "react";
import { Alert } from "@/ui";
import { Check, CheckCircle2, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import {
  SSO_ALERT_CLASS,
  SSO_ASIDE_CARD_CLASS,
  SSO_ASIDE_CLASS,
  SSO_ASIDE_TITLE_CLASS,
  SSO_GUIDE_CLASS,
  SSO_GUIDE_CURRENT_CLASS,
  SSO_GUIDE_DONE_CLASS,
  SSO_GUIDE_INDEX_CLASS,
  SSO_GUIDE_ITEM_CLASS,
  SSO_GUIDE_LIST_CLASS,
  SSO_PREVIEW_BTN_CLASS,
  SSO_PREVIEW_BTN_MUTED_CLASS,
  SSO_PREVIEW_HINT_CLASS,
} from "./userStyles";

export type LdapTestResult = { ok: boolean; detail: string } | null;

const GUIDE_STEPS = [
  "adminSso.ldap.guideStep1",
  "adminSso.ldap.guideStep2",
  "adminSso.ldap.guideStep3",
  "adminSso.ldap.guideStep4",
  "adminSso.ldap.guideStep5",
] as const;

export function LdapPanelAside({
  guideStep,
  enabled,
  previewName,
  warnings,
  testResult,
  setTestResult,
}: {
  guideStep: number;
  enabled: boolean;
  previewName: string;
  warnings: string[];
  testResult: LdapTestResult;
  setTestResult: Dispatch<SetStateAction<LdapTestResult>>;
}) {
  const { t } = useTranslation();
  return (
    <aside className={SSO_ASIDE_CLASS}>
      <div className={SSO_GUIDE_CLASS}>
        <div className={SSO_ASIDE_TITLE_CLASS}>{t("adminSso.guideTitle")}</div>
        <ol className={SSO_GUIDE_LIST_CLASS}>
          {GUIDE_STEPS.map((key, index) => {
            const done = guideStep > index;
            const current = guideStep === index;
            return (
              <li
                key={key}
                data-guide-state={
                  done ? "done" : current ? "current" : undefined
                }
                className={cn(
                  SSO_GUIDE_ITEM_CLASS,
                  done && SSO_GUIDE_DONE_CLASS,
                  current && SSO_GUIDE_CURRENT_CLASS,
                )}
              >
                <span className={SSO_GUIDE_INDEX_CLASS} aria-hidden>
                  {done ? <Check size={12} /> : index + 1}
                </span>
                <span>{t(key)}</span>
              </li>
            );
          })}
        </ol>
      </div>

      <div className={SSO_ASIDE_CARD_CLASS}>
        <div className={SSO_ASIDE_TITLE_CLASS}>
          {t("adminSso.loginPreview")}
        </div>
        <div
          className={cn(
            SSO_PREVIEW_BTN_CLASS,
            !enabled && SSO_PREVIEW_BTN_MUTED_CLASS,
          )}
        >
          {t("login.ldapHint", { name: previewName })}
        </div>
        {!enabled && (
          <p className={SSO_PREVIEW_HINT_CLASS}>
            {t("adminSso.loginPreviewDisabled")}
          </p>
        )}
      </div>

      {warnings.length > 0 && (
        <Alert
          className={SSO_ALERT_CLASS}
          type="warning"
          showIcon
          message={t("adminSso.ldap.warningsTitle")}
          description={
            <ul className={SSO_GUIDE_LIST_CLASS}>
              {warnings.map((code) => (
                <li key={code}>
                  {t(`adminSso.ldap.warning.${code}`, {
                    defaultValue: code,
                  })}
                </li>
              ))}
            </ul>
          }
        />
      )}

      {testResult && (
        <Alert
          className={SSO_ALERT_CLASS}
          type={testResult.ok ? "success" : "error"}
          showIcon
          icon={
            testResult.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />
          }
          message={
            testResult.ok
              ? t("adminSso.ldap.testSuccess")
              : t("adminSso.ldap.testFailed")
          }
          description={testResult.detail}
          closable
          onClose={() => setTestResult(null)}
        />
      )}
    </aside>
  );
}
