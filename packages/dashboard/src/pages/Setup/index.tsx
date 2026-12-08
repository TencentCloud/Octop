import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Segmented, Steps, Typography } from "@/ui";
import { Lock, UserCog, Cpu, CheckCircle, Wand2, Database } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { ensureLocaleBundle } from "../../i18n";
import { storeUiLocale, type UiLocale } from "../../utils/locale";

import { authApi } from "../../api/modules/auth";
import { preferencesApi } from "../../api/modules/preferences";
import BootOfflinePanel from "../../components/BootOfflinePanel";
import { useTheme } from "../../context/ThemeContext";
import { isNetworkFetchError } from "../../utils/networkError";
import { publicUrl } from "../../utils/publicUrl";
import { isDesktopShell } from "../../utils/desktopBridge";
import DatabaseStep from "./steps/DatabaseStep";
import PasswordStep from "./steps/PasswordStep";
import AdminStep from "./steps/AdminStep";
import type { AdminCreds } from "./steps/AdminStep";
import ModelStep from "./steps/ModelStep";
import FinishStep from "./steps/FinishStep";
import type { ProviderDraft } from "./wizardClient";
import {
  wizardApi,
  wizardSession,
  STEP_DATABASE,
  STEP_PASSWORD,
  STEP_ADMIN,
  STEP_MODEL,
  STEP_FINISH,
} from "./wizardClient";

const { Text } = Typography;

export default function SetupPage() {
  const { t, i18n } = useTranslation();
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const localAccount =
    searchParams.get("localAccount") === "1" && isDesktopShell();
  const [checking, setChecking] = useState(true);
  const [offline, setOffline] = useState(false);
  const [statusRetryKey, setStatusRetryKey] = useState(0);
  const [passwordRequired, setPasswordRequired] = useState(true);
  const [current, setCurrentRaw] = useState<number>(STEP_PASSWORD);
  const [adminCreds, setAdminCreds] = useState<AdminCreds | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(
    null,
  );

  const goToStep = useCallback((step: number) => {
    setCurrentRaw(step);
    wizardSession.saveStep(step);
  }, []);

  const ensureWizardToken = useCallback(async () => {
    const token = wizardSession.loadToken();
    if (token) {
      try {
        const { valid } = await wizardApi.validateToken(token);
        if (valid) return token;
      } catch {
        /* fall through */
      }
    }
    const r = await wizardApi.begin();
    wizardSession.saveToken(r.wizard_token);
    return r.wizard_token;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setOffline(false);
    setChecking(true);
    authApi
      .getAuthStatus()
      .then(async (status) => {
        if (cancelled) return;
        if (!status.setup_required && !localAccount) {
          wizardSession.clearAll();
          navigate("/login", { replace: true });
          return;
        }

        const passwordGate = localAccount
          ? false
          : status.wizard_password_required;
        setPasswordRequired(passwordGate);

        const savedStep = wizardSession.loadStep();
        const draft = wizardSession.loadDraft();
        if (draft.provider) {
          setProviderDraft(draft.provider);
        }

        const token = wizardSession.loadToken();
        if (token) {
          try {
            const { valid } = await wizardApi.validateToken(token);
            if (cancelled) return;
            if (valid) {
              if (
                savedStep !== null &&
                savedStep >= STEP_DATABASE &&
                savedStep <= STEP_MODEL
              ) {
                if (savedStep === STEP_DATABASE && status.database_bound) {
                  goToStep(STEP_ADMIN);
                } else {
                  goToStep(savedStep);
                }
              } else if (savedStep === STEP_PASSWORD && passwordGate) {
                goToStep(STEP_PASSWORD);
              } else {
                goToStep(status.database_bound ? STEP_ADMIN : STEP_DATABASE);
              }
              setChecking(false);
              return;
            }
          } catch (err) {
            if (isNetworkFetchError(err)) {
              if (!cancelled) {
                setOffline(true);
                setChecking(false);
              }
              return;
            }
            /* fall through */
          }
        }

        // No valid wizard token yet.
        if (passwordGate) {
          goToStep(STEP_PASSWORD);
        } else {
          try {
            await ensureWizardToken();
          } catch {
            /* continue into database step; begin can be retried */
          }
          if (!cancelled) goToStep(STEP_DATABASE);
        }
        if (!cancelled) setChecking(false);
      })
      .catch((err) => {
        if (cancelled) return;
        void err;
        setOffline(true);
        setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [navigate, goToStep, ensureWizardToken, statusRetryKey, localAccount]);

  const handlePasswordVerified = () => {
    goToStep(STEP_DATABASE);
  };

  const handleDatabaseAdopted = () => {
    wizardSession.clearAll();
    navigate("/login", { replace: true });
  };

  const handleDatabaseContinue = async () => {
    try {
      await ensureWizardToken();
    } catch {
      /* token may already exist after password step */
    }
    goToStep(STEP_ADMIN);
  };

  const handleBackFromAdmin = () => {
    setAdminCreds(null);
    setProviderDraft(null);
    wizardSession.saveDraft({});
    goToStep(STEP_DATABASE);
  };

  const handleBackFromDatabase = () => {
    if (!passwordRequired) return;
    wizardSession.clearToken();
    goToStep(STEP_PASSWORD);
  };

  if (offline) {
    return (
      <BootOfflinePanel
        onRetry={() => {
          setStatusRetryKey((k) => k + 1);
        }}
      />
    );
  }

  if (checking) {
    return (
      <div className="box-border flex h-dvh items-center justify-center bg-muted/40 pt-[env(safe-area-inset-top,0px)] pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)]">
        <Text type="secondary">Checking setup status…</Text>
      </div>
    );
  }

  const isModelStep = current === STEP_MODEL;
  const currentLang = i18n.language?.startsWith("zh") ? "zh" : "en";

  const handleLanguageChange = (lang: string) => {
    const locale: UiLocale = lang.startsWith("zh") ? "zh" : "en";
    storeUiLocale(locale);
    void ensureLocaleBundle(locale).then(() => i18n.changeLanguage(locale));
    const setupJwt = wizardSession.loadSetupJwt();
    if (setupJwt) {
      void preferencesApi.setLocale(locale).catch(() => {
        /* best-effort */
      });
    }
  };

  const stepItems = passwordRequired
    ? [
        { title: t("wizard.steps.password"), icon: <Lock size={22} /> },
        { title: t("wizard.steps.database"), icon: <Database size={22} /> },
        { title: t("wizard.steps.admin"), icon: <UserCog size={22} /> },
        { title: t("wizard.steps.model"), icon: <Cpu size={22} /> },
        { title: t("common.done"), icon: <CheckCircle size={22} /> },
      ]
    : [
        { title: t("wizard.steps.database"), icon: <Database size={22} /> },
        { title: t("wizard.steps.admin"), icon: <UserCog size={22} /> },
        { title: t("wizard.steps.model"), icon: <Cpu size={22} /> },
        { title: t("common.done"), icon: <CheckCircle size={22} /> },
      ];

  const stepIndex = (() => {
    if (passwordRequired) return current;
    // Password step omitted visually: map DATABASE..FINISH → 0..3
    if (current <= STEP_DATABASE) return 0;
    if (current === STEP_ADMIN) return 1;
    if (current === STEP_MODEL) return 2;
    return 3;
  })();

  return (
    <div className="box-border flex min-h-dvh items-center justify-center bg-muted pt-[max(24px,env(safe-area-inset-top,0px))] pr-[max(16px,env(safe-area-inset-right,0px))] pb-[max(24px,env(safe-area-inset-bottom,0px))] pl-[max(16px,env(safe-area-inset-left,0px))] dark:bg-background">
      <div
        className={cn(
          "flex max-h-[calc(100dvh-48px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] w-full flex-col rounded-xl border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)]",
          isModelStep ? "max-w-[840px]" : "max-w-[640px]",
        )}
      >
        <div className="flex shrink-0 flex-col gap-3.5 border-b border-border px-6 pt-5 pb-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={
                  isDark
                    ? publicUrl("logo_horizontal_white.png")
                    : publicUrl("logo_horizontal_dark.png")
                }
                alt="Octop"
                className="block h-8 w-auto max-w-[180px] shrink-0 object-contain"
              />
              <div className="min-w-0">
                <Text
                  type="secondary"
                  className="mt-0.5 inline-flex items-center gap-1 text-xs"
                >
                  <Wand2 size={11} /> {t("wizard.title")}
                </Text>
              </div>
            </div>
            <Segmented
              className="shrink-0"
              size="small"
              value={currentLang}
              options={[
                { label: t("account.langZh"), value: "zh" },
                { label: t("account.langEn"), value: "en" },
              ]}
              onChange={handleLanguageChange}
            />
          </div>
          <Steps
            className="w-full"
            current={stepIndex}
            labelPlacement="vertical"
            responsive={false}
            items={stepItems}
          />
        </div>

        <div
          className={cn(
            "min-h-0 flex-1",
            isModelStep
              ? "flex flex-col overflow-hidden p-0"
              : "overflow-y-auto px-7 pt-6 pb-7",
          )}
        >
          {current === STEP_PASSWORD && passwordRequired && (
            <PasswordStep onVerified={handlePasswordVerified} />
          )}
          {current === STEP_DATABASE && (
            <DatabaseStep
              onContinue={() => void handleDatabaseContinue()}
              onAdopted={handleDatabaseAdopted}
              onBack={passwordRequired ? handleBackFromDatabase : undefined}
            />
          )}
          {current === STEP_ADMIN && (
            <AdminStep
              createdCreds={adminCreds}
              passwordRequired={passwordRequired}
              lockUsername={localAccount}
              onBack={handleBackFromAdmin}
              onCreated={(creds) => {
                setAdminCreds(creds);
                wizardSession.saveDraft({ adminUsername: creds.username });
                goToStep(STEP_MODEL);
              }}
            />
          )}
          {current === STEP_MODEL && (
            <ModelStep
              onBack={() => goToStep(STEP_ADMIN)}
              onSkip={() => {
                setProviderDraft(null);
                wizardSession.saveDraft({});
                goToStep(STEP_FINISH);
              }}
              onContinue={(draft) => {
                setProviderDraft(draft);
                goToStep(STEP_FINISH);
              }}
            />
          )}
          {current === STEP_FINISH && adminCreds && (
            <FinishStep adminCreds={adminCreds} providerDraft={providerDraft} />
          )}
        </div>
      </div>
    </div>
  );
}
