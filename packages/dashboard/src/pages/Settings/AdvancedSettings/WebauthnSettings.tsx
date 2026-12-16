import { useCallback, useEffect, useState } from "react";
import { Button, Form, Input, Switch } from "@/ui";
import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  octopSettingsApi,
  type WebauthnSettings,
} from "../../../api/modules/settings";
import { apiErrorMessage } from "../../../utils/apiError";
import { TabPanelHeader } from "./TabPanelHeader";
import {
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
} from "../../../layouts/tabPanelLayout";

const CARD_CLASS =
  "rounded-xl border border-border bg-card px-[18px] pt-4 pb-[18px]";

function originsToText(origins: string[]): string {
  return origins.join("\n");
}

function textToOrigins(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function WebauthnSettingsPanel() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingLogin, setSavingLogin] = useState(false);
  const [rpId, setRpId] = useState("");
  const [originsText, setOriginsText] = useState("");
  const [passwordlessLogin, setPasswordlessLogin] = useState(false);
  const pageOrigin =
    typeof window !== "undefined" ? window.location.origin : "";

  const applyView = useCallback((next: WebauthnSettings) => {
    setRpId(next.rp_id ?? "");
    setOriginsText(originsToText(next.origins ?? []));
    setPasswordlessLogin(next.passwordless_login === true);
  }, []);

  const load = useCallback(async () => {
    try {
      applyView(await octopSettingsApi.webauthn());
    } catch (err) {
      message.error(
        apiErrorMessage(err, t("advancedSettings.webauthn.loadFailed"), t),
      );
    } finally {
      setLoading(false);
    }
  }, [applyView, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const onPasswordlessChange = async (checked: boolean) => {
    setPasswordlessLogin(checked);
    setSavingLogin(true);
    try {
      const saved = await octopSettingsApi.putWebauthn({
        passwordless_login: checked,
      });
      setPasswordlessLogin(saved.passwordless_login === true);
      message.success(t("advancedSettings.webauthn.saved"));
    } catch (err) {
      setPasswordlessLogin(!checked);
      message.error(
        apiErrorMessage(err, t("advancedSettings.webauthn.saveFailed"), t),
      );
    } finally {
      setSavingLogin(false);
    }
  };

  const onSave = async () => {
    setSaving(true);
    try {
      const saved = await octopSettingsApi.putWebauthn({
        rp_id: rpId.trim() || null,
        origins: textToOrigins(originsText),
        passwordless_login: passwordlessLogin,
      });
      applyView(saved);
      message.success(t("advancedSettings.webauthn.saved"));
    } catch (err) {
      message.error(
        apiErrorMessage(err, t("advancedSettings.webauthn.saveFailed"), t),
      );
    } finally {
      setSaving(false);
    }
  };

  const onUseCurrentOrigin = () => {
    if (!pageOrigin) return;
    try {
      const host = new URL(pageOrigin).hostname;
      if (host && host !== "127.0.0.1" && host !== "::1") {
        setRpId(host);
      }
    } catch {
      /* ignore */
    }
    const lines = textToOrigins(originsText);
    if (!lines.includes(pageOrigin)) {
      setOriginsText(originsToText([...lines, pageOrigin]));
    }
  };

  const currentListed =
    pageOrigin !== "" && textToOrigins(originsText).includes(pageOrigin);
  const busy = loading || saving || savingLogin;

  return (
    <div className={PANEL_SHELL_CLASS}>
      <TabPanelHeader
        icon={<KeyRound size={20} />}
        title={t("advancedSettings.webauthn.title")}
        description={t("advancedSettings.webauthn.description")}
      />

      <div className={PANEL_BODY_CLASS}>
        <div className="flex max-w-[880px] flex-col gap-4">
          <section className={CARD_CLASS}>
            <div className="flex items-start gap-3">
              <Switch
                checked={passwordlessLogin}
                loading={savingLogin}
                disabled={busy}
                onChange={(checked) => void onPasswordlessChange(checked)}
              />
              <div className="min-w-0 pt-px">
                <p className="m-0 text-sm leading-[1.4] font-semibold text-foreground">
                  {t("advancedSettings.webauthn.passwordlessLogin")}
                </p>
                <p className="mt-1 mb-0 text-[13px] leading-[1.55] text-muted-foreground">
                  {t("advancedSettings.webauthn.passwordlessLoginHint")}
                </p>
              </div>
            </div>
          </section>

          <section className={CARD_CLASS}>
            <h3 className="mt-0 mb-1 text-sm leading-[1.4] font-semibold text-foreground">
              {t("advancedSettings.webauthn.siteTitle")}
            </h3>
            <p className="mt-0 mb-3.5 text-[13px] leading-[1.55] text-muted-foreground">
              {t("advancedSettings.webauthn.localhostHint")}
            </p>
            {pageOrigin ? (
              <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-muted px-3 py-2.5 max-[560px]:flex-col max-[560px]:items-stretch">
                <div className="min-w-0">
                  <span className="mb-0.5 block text-xs leading-[1.4] text-muted-foreground">
                    {t("advancedSettings.webauthn.currentOrigin")}
                  </span>
                  <span className="block font-mono text-[13px] leading-[1.45] break-all text-foreground">
                    {pageOrigin}
                  </span>
                </div>
                {currentListed ? (
                  <span className="shrink-0 text-xs leading-[1.4] text-muted-foreground">
                    {t("advancedSettings.webauthn.originListed")}
                  </span>
                ) : (
                  <Button disabled={busy} onClick={onUseCurrentOrigin}>
                    {t("advancedSettings.webauthn.useCurrentOrigin")}
                  </Button>
                )}
              </div>
            ) : null}
            <Form
              className="[&_.octop-form-item]:mb-3.5 [&_.octop-form-item-extra]:mt-1 [&_.octop-form-item-extra]:text-xs [&_.octop-form-item-extra]:leading-[1.5]"
              layout="vertical"
              disabled={busy}
            >
              <Form.Item
                label={t("advancedSettings.webauthn.rpId")}
                extra={t("advancedSettings.webauthn.rpIdHint")}
              >
                <Input
                  value={rpId}
                  onChange={(e) => setRpId(e.target.value)}
                  placeholder={t("advancedSettings.webauthn.rpIdPlaceholder")}
                  autoComplete="off"
                />
              </Form.Item>
              <Form.Item
                label={t("advancedSettings.webauthn.origins")}
                extra={t("advancedSettings.webauthn.originsHint")}
              >
                <Input.TextArea
                  value={originsText}
                  onChange={(e) => setOriginsText(e.target.value)}
                  placeholder={t(
                    "advancedSettings.webauthn.originsPlaceholder",
                  )}
                  rows={4}
                  autoComplete="off"
                />
              </Form.Item>
            </Form>
            <Button
              type="primary"
              loading={saving}
              disabled={loading || savingLogin}
              onClick={() => void onSave()}
            >
              {t("advancedSettings.webauthn.save")}
            </Button>
          </section>
        </div>
      </div>
    </div>
  );
}
