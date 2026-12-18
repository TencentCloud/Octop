import { Button } from "@/ui";
import { ArrowUpRight, Star, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getDesktopBridge, type StarProbe } from "../../utils/desktopBridge";
import { GITHUB_URL } from "../../utils/projectUrl";
import styles from "./index.module.css";

export type InviteAction =
  | "self_reported"
  | "opted_out"
  | "later"
  | "link_clicked"
  | "write_unknown"
  | "verified";

export function GitHubStarInvite({
  probe,
  onAction,
}: {
  probe: StarProbe;
  onAction: (action: InviteAction) => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<
    "offer" | "busy" | "opened" | "unknown" | "changed"
  >("offer");
  const submitting = useRef(false);
  const busy = state === "busy";
  const opened = state === "opened";
  const direct = probe.kind === "can_star" && (state === "offer" || busy);
  function dismiss() {
    if (!submitting.current) onAction("later");
  }
  async function submit() {
    if (submitting.current || !direct) return;
    submitting.current = true;
    setState("busy");
    let result;
    try {
      result = await getDesktopBridge()?.githubStar?.star(probe.ticket);
    } catch {
      result = "unknown";
    }
    if (result === "starred") {
      onAction("verified");
      return;
    }
    submitting.current = false;
    setState(result === "account_changed" ? "changed" : "unknown");
    onAction("write_unknown");
  }

  const link = (label: string, primary = false) => (
    <Button
      className={primary ? styles.primary : styles.textAction}
      type={primary ? "primary" : "link"}
      size={primary ? "middle" : "small"}
      href={GITHUB_URL}
      target="_blank"
      rel="noopener noreferrer"
      disabled={busy}
      onClick={() => {
        setState("opened");
        onAction("link_clicked");
      }}
    >
      {label}
      {primary ? (
        <ArrowUpRight className={styles.arrow} size={15} aria-hidden />
      ) : null}
    </Button>
  );

  return (
    <section
      className={styles.content}
      aria-label={t("starInvite.title")}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing
        ) {
          e.stopPropagation();
          dismiss();
        }
      }}
    >
      <div className={styles.heading}>
        <span className={styles.icon}>
          <Star size={16} aria-hidden />
        </span>
        <strong>{t(opened ? "starInvite.return" : "starInvite.title")}</strong>
        <Button
          className={styles.close}
          type="text"
          size="small"
          icon={<X size={16} />}
          aria-label={t("starInvite.close")}
          disabled={busy}
          onClick={dismiss}
        />
      </div>
      {!opened && (
        <p>
          {t(
            state === "unknown"
              ? "starInvite.unknown"
              : state === "changed"
              ? "starInvite.changed"
              : "starInvite.body",
          )}
        </p>
      )}
      {direct && (
        <div className={styles.account}>
          {t("starInvite.account", { login: probe.login })}
        </div>
      )}
      <div className={styles.buttons}>
        {opened ? (
          <>
            <Button
              className={styles.primary}
              type="primary"
              onClick={() => onAction("self_reported")}
            >
              {t("starInvite.already")}
            </Button>
            {link(t("starInvite.reopen"))}
          </>
        ) : (
          <>
            {direct ? (
              <Button
                className={styles.primary}
                type="primary"
                data-octop-star-action="submit"
                loading={busy}
                onClick={submit}
              >
                {t(busy ? "starInvite.busy" : "starInvite.direct")}
              </Button>
            ) : (
              link(
                t(state === "offer" ? "starInvite.open" : "starInvite.verify"),
                true,
              )
            )}
            <Button
              className={styles.later}
              disabled={busy}
              onClick={dismiss}
            >
              {t("starInvite.later")}
            </Button>
          </>
        )}
      </div>
      <div className={styles.options}>
        {!opened && (
          <Button
            className={styles.textAction}
            type="text"
            size="small"
            disabled={busy}
            onClick={() => onAction("self_reported")}
          >
            {t("starInvite.already")}
          </Button>
        )}
        {direct && link(t("starInvite.web"))}
        <Button
          className={styles.textAction}
          type="text"
          size="small"
          disabled={busy}
          onClick={() => onAction("opted_out")}
        >
          {t("starInvite.stop")}
        </Button>
      </div>
    </section>
  );
}
