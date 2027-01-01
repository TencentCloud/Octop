import { useState } from "react";
import { Alert, Button, Input } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { ArrowRight, Globe2 } from "lucide-react";
import { useBranding, wordmark } from "@/context/branding";
import { useTheme } from "@/context/ThemeContext";
import { CopyValue } from "./shared";
import { invitation } from "./invite";

function inviteDestination(target: string, link: string) {
  try {
    const url = new URL(target);
    if (
      (url.protocol === "https:" ||
        url.origin === window.location.origin ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    )
      return (
        url.origin +
        "/experts?tab=a2a&view=peers&action=add#invite=" +
        encodeURIComponent(link)
      );
  } catch {
    /* A partially typed server address remains disabled. */
  }
  return "";
}

export default function InviteLanding() {
  const { t } = useTranslation();
  const branding = useBranding();
  const { isDark } = useTheme();
  const link = window.location.href;
  const data = invitation(link);
  const [target, setTarget] = useState(window.location.origin);
  const destination = inviteDestination(target, link);
  return (
    <main className="h-dvh overflow-auto bg-muted/50 px-4 py-8 text-sm text-foreground sm:py-16">
      <img
        src={wordmark(branding, isDark)}
        alt="Octop"
        className="mx-auto mb-6 h-9 max-w-52 object-contain"
      />
      <div className="mx-auto max-w-md space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-xl bg-(--fn-color-brand-bg) text-(--fn-text-brand)">
            <Globe2 size={22} />
          </span>
          <h1 className="text-lg font-semibold">{t("a2a.invitation")}</h1>
        </div>
        {!data ? (
          <Alert type="warning" showIcon description={t("a2a.invalidInvite")} />
        ) : (
          <>
            <p className="wrap-break-word">
              {t("a2a.invitedBy", { host: new URL(data.url).host })}
            </p>
            <label className="block space-y-2">
              <span>{t("a2a.yourOctop")}</span>
              <Input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
            <p className="text-muted-foreground">{t("a2a.destinationHint")}</p>
            <Button
              type="primary"
              className="w-full"
              icon={<ArrowRight size={16} />}
              disabled={!destination}
              onClick={() => window.location.replace(destination)}
            >
              {t("a2a.previewInvite")}
            </Button>
            <CopyValue title={t("a2a.inviteLink")} value={link} />
          </>
        )}
      </div>
    </main>
  );
}
