import { App } from "@octop/ui";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  GitHubStarInvite,
  type InviteAction,
} from "../components/GitHubStarInvite";
import styles from "../components/GitHubStarInvite/index.module.css";
import {
  getFocusedChatSession,
  getSnapshot,
  onStreamEvent,
} from "../pages/Chat/hooks/chatStore";
import { onCompletedLocalTurn } from "../pages/Chat/hooks/completedLocalTurn";
import { hasPendingHitl } from "../pages/Chat/utils/pendingHitl";
import { getDesktopBridge, type StarProbe } from "../utils/desktopBridge";
import { eligible, inviteKey, updateInvite } from "../utils/githubStarInvite";
import { useCurrentUser } from "./useCurrentUser";

const QUIET_MS = 2000;
const WINDOW_MS = 60_000;
const enabled = import.meta.env.VITE_GITHUB_STAR_INVITE !== "0";

function spaceAboveComposer() {
  const top = document
    .getElementById("octop-chat-file-drop")
    ?.getBoundingClientRect().top;
  if (
    !top ||
    top < 320 ||
    (window.visualViewport?.height ?? innerHeight) < innerHeight - 100
  )
    return null;
  return Math.max(112, Math.ceil(innerHeight - top + 12));
}

function busy(session: string) {
  const snapshot = getSnapshot(session);
  return (
    !document.hasFocus() ||
    snapshot.isStreaming ||
    snapshot.liveSpeakers.length > 0 ||
    hasPendingHitl(snapshot.messages) ||
    spaceAboveComposer() === null ||
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"],.octop-tour,.octop-notification-notice,.octop-drawer-open,.octop-dropdown:not(.octop-dropdown-hidden)',
      ),
    ).some((el) => el.getClientRects().length > 0)
  );
}

export function useGitHubStarInvite(
  path: string,
  guideReadyFor: number | null,
  canShow: boolean,
) {
  const id = useCurrentUser()?.id;
  const { notification, message } = App.useApp();
  const { t } = useTranslation();

  useEffect(() => {
    if (enabled && id && id > 0) void updateInvite(id, "init");
  }, [id]);

  useEffect(() => {
    if (!enabled || !id || id <= 0) return;
    const userId = id;
    const key = inviteKey(userId);
    let active = true;
    let ticket = 0;
    let timer: number | undefined;
    let showing = false;
    let quietSince = 0;
    let composing = false;
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(key);
    } catch {
      /* IDB still serializes claims. */
    }

    function close() {
      if (!showing) return;
      showing = false;
      notification.destroy(key);
      document.documentElement.style.removeProperty("--star-invite-inset");
      window.removeEventListener("resize", adjust);
      window.visualViewport?.removeEventListener("resize", adjust);
      observer?.disconnect();
    }
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(adjust);
    function adjust() {
      const inset = spaceAboveComposer();
      if (inset === null) return close();
      document.documentElement.style.setProperty(
        "--star-invite-inset",
        inset + "px",
      );
    }
    function cancel() {
      ticket++;
      window.clearTimeout(timer);
      close();
    }
    function action(value: InviteAction) {
      if (!active || !showing) return;
      void updateInvite(userId, value);
      if (value === "write_unknown" || value === "link_clicked") return;
      if (value !== "later") channel?.postMessage("stop");
      if (value === "verified") message.success(t("starInvite.success"));
      cancel();
    }
    function display(probe: StarProbe) {
      showing = true;
      adjust();
      if (!showing) return;
      window.addEventListener("resize", adjust);
      window.visualViewport?.addEventListener("resize", adjust);
      const composer = document.getElementById("octop-chat-file-drop");
      if (composer) observer?.observe(composer);
      notification.open({
        key,
        role: "status",
        placement: "bottomRight",
        duration: null,
        closable: false,
        icon: null,
        className: styles.notice,
        onClose: close,
        message: <GitHubStarInvite probe={probe} onAction={action} />,
      });
    }

    function activity(e: Event) {
      if (e.type === "compositionstart") composing = true;
      if (e.type === "compositionend") composing = false;
      quietSince = Date.now();
    }
    function visibility() {
      if (document.hidden) {
        // Keep the return actions when the user opens GitHub in another tab.
        ticket++;
        window.clearTimeout(timer);
      } else if (showing) {
        void updateInvite(userId, "init").then((record) => {
          if (!record) cancel();
        });
      }
    }
    if (channel) channel.onmessage = cancel;
    const events = ["keydown", "input", "compositionstart", "compositionend"];
    for (const name of events) document.addEventListener(name, activity, true);
    document.addEventListener("visibilitychange", visibility);
    const offStart = onStreamEvent(({ kind, sessionId }) => {
      if (kind === "streamStart" && sessionId === getFocusedChatSession())
        cancel();
    });
    const offTurn = onCompletedLocalTurn((session, owner) => {
      if (owner !== userId) return;
      const updated = updateInvite(userId, "turn");
      if (
        !canShow ||
        guideReadyFor !== userId ||
        session !== getFocusedChatSession() ||
        document.hidden
      )
        return;
      cancel();
      const current = ticket;
      const start = (quietSince = Date.now());
      const valid = () =>
        active &&
        current === ticket &&
        !document.hidden &&
        session === getFocusedChatSession() &&
        Date.now() - start < WINDOW_MS;
      const ready = () =>
        !composing && Date.now() - quietSince >= QUIET_MS && !busy(session);

      let probe: StarProbe | undefined;
      async function check() {
        if (!valid()) return;
        if (!ready()) {
          timer = window.setTimeout(check, 500);
          return;
        }
        const claim = Math.random().toString(36).slice(2);
        if (!(await updateInvite(userId, { type: "claim", id: claim }))) return;
        if (!probe && valid() && ready()) {
          try {
            probe = (await getDesktopBridge()?.githubStar?.check()) ?? {
              kind: "web",
            };
          } catch {
            probe = { kind: "web" };
          }
        }
        if (!probe || !valid() || !ready()) {
          await updateInvite(userId, { type: "release", id: claim });
          // Input may resume during the CLI check. Reuse the result after
          // another quiet interval, without holding up another tab.
          if (valid()) timer = window.setTimeout(check, 500);
          return;
        }
        if (probe.kind === "already_starred") {
          if (
            (await updateInvite(userId, { type: "verified", id: claim })) &&
            active
          )
            channel?.postMessage("stop");
          return;
        }
        const committed = await updateInvite(userId, {
          type: "show",
          id: claim,
        });
        if (committed && valid() && ready()) display(probe);
      }
      void updated.then((record) => {
        if (record && eligible(record, Date.now()) && valid())
          timer = window.setTimeout(check, QUIET_MS);
      });
    });
    return () => {
      active = false;
      cancel();
      offStart();
      offTurn();
      channel?.close();
      for (const name of events)
        document.removeEventListener(name, activity, true);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [path, id, canShow, guideReadyFor, notification, message, t]);
}
