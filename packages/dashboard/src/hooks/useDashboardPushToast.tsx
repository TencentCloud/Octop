import { useCollaborationAlerts } from "./useCollaborationAlerts";
import { cn, notification } from "@octop/ui";
import { Bell } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { buildDashboardNotifyWsUrl } from "../api/modules/wsNotifications";
import { getAuthToken } from "../api/request";
import { useAgent, type OctopAgent } from "../context/AgentContext";
import { useLayoutMode } from "../context/LayoutModeContext";
import { ExpertIcon } from "@/components/iconForName";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "../pages/Experts/components/ManagedAvatarMark";
import {
  incomingShareProps,
  SharedAvatarMark,
} from "../components/SharedResourceBadge";
import {
  emitSessionEvent,
  invalidateHistory,
} from "../pages/Chat/hooks/chatStore";
import {
  claimSystemPush,
  markPushHandled,
  parseDashboardPushFrame,
  parseImThreadChangedFrame,
  parseTurnEndedFrame,
  pushDedupeKey,
  readSystemNotifyPermission,
  resolvePushDelivery,
  systemNotificationTag,
  truncatePushText,
  type DashboardPushEvent,
} from "../utils/dashboardPushToast";
import { peekSystemNotifyRegistration } from "../sw-register";
import { brandMark } from "../context/branding";
import { publicUrl } from "../utils/publicUrl";

const PING_INTERVAL_MS = 25_000;
const MAX_RETRY_MS = 15_000;

function browserStorage(): Storage | null {
  try {
    const storage = window.localStorage;
    const probe = "octop-push-probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

function notificationIcon(): string {
  return new URL(brandMark() ?? publicUrl("pwa-192.png"), window.location.href)
    .href;
}

function pushChatPath(parsed: DashboardPushEvent): string {
  return `/chat/${parsed.agent_id}/${parsed.thread_id}`;
}

function systemNotifyOptions(
  parsed: DashboardPushEvent,
): NotificationOptions & { renotify?: boolean } {
  return {
    body: truncatePushText(parsed.text),
    tag: systemNotificationTag(parsed.thread_id),
    icon: notificationIcon(),
    renotify: true,
    data: { path: pushChatPath(parsed) },
  };
}

function PushToastIcon({ agent }: { agent?: OctopAgent }) {
  const icon =
    agent?.icon_url || agent?.icon_name ? (
      <ExpertIcon
        iconUrl={agent.icon_url}
        iconName={agent.icon_name}
        size={16}
      />
    ) : (
      <Bell size={16} />
    );
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-md text-(--push-accent,var(--primary))">
      <SharedAvatarMark {...incomingShareProps(agent)}>
        <ManagedAvatarMark runner={managedRunnerId(agent)}>
          {icon}
        </ManagedAvatarMark>
      </SharedAvatarMark>
    </span>
  );
}

/** Listen for cron and care pushes and keep a bottom-right toast until dismissed. */
export function useDashboardPushToast(): void {
  useCollaborationAlerts();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { refresh, agents } = useAgent((state) => ({
    refresh: state.refresh,
    agents: state.agents,
  }));
  const layoutMode = useLayoutMode((state) => state.layoutMode);

  const handleNotifyOpen = useEffectEvent((event: MessageEvent) => {
    const data = event.data as { type?: string; path?: string } | null;
    if (!data || data.type !== "octop-notify-open" || !data.path) return;
    window.focus();
    navigate(data.path);
  });

  const handlePushFrame = useEffectEvent(
    (
      parsed:
        | DashboardPushEvent
        | NonNullable<ReturnType<typeof parseImThreadChangedFrame>>,
      tabId: string,
    ) => {
      const pushTitle = (item: DashboardPushEvent) =>
        item.agent_name
          ? t("chat.pushToast.title", { name: item.agent_name })
          : t("chat.pushToast.titleFallback");

      const openToast = (
        item: DashboardPushEvent,
        extra: "enable" | "enabled" | "denied" | "none",
        noticeKey = `dash-push-${item.thread_id}-${Date.now()}`,
      ) => {
        const agent = agents.find((entry) => entry.agent_id === item.agent_id);
        const accent = agent?.color?.trim() || "#6366f1";
        notification.open({
          key: noticeKey,
          placement: "bottomRight",
          className: cn(
            "cursor-pointer rounded-xl! border! border-border/60! border-l-4! border-l-(--push-accent,var(--primary))!",
            "shadow-[0_10px_28px_rgba(15,23,42,0.1),0_2px_8px_rgba(15,23,42,0.04)]! transition-shadow duration-200",
            "hover:shadow-[0_14px_32px_rgba(15,23,42,0.14),0_4px_10px_rgba(15,23,42,0.06)]!",
            "dark:border-border! dark:shadow-[0_4px_16px_rgba(0,0,0,0.3)]! dark:hover:shadow-[0_6px_20px_rgba(0,0,0,0.38)]!",
          ),
          style: {
            ["--push-accent" as string]: accent,
          },
          message: (
            <span className="flex min-w-0 items-center gap-2.5">
              <PushToastIcon agent={agent} />
              <span className="min-w-0 text-[13px] font-medium leading-[1.4] text-foreground">
                {pushTitle(item)}
              </span>
            </span>
          ),
          description: (
            <>
              <span className="mt-0.5 line-clamp-4 overflow-hidden pl-8.5 text-[13px] leading-[1.55] wrap-break-word whitespace-pre-wrap text-foreground/80">
                {truncatePushText(item.text)}
              </span>
              {extra === "enable" ? (
                <button
                  type="button"
                  className="mt-2.5 ml-8.5 inline-flex cursor-pointer items-center rounded-md border border-(--push-accent,var(--primary)) bg-transparent px-2.5 py-1 text-left font-sans text-xs leading-[1.4] text-(--push-accent,var(--primary)) hover:bg-[color-mix(in_srgb,var(--push-accent,var(--primary))_12%,transparent)]"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (typeof Notification === "undefined") return;
                    void Notification.requestPermission().then((result) => {
                      if (result === "granted") {
                        openToast(item, "enabled", noticeKey);
                      } else if (result === "denied") {
                        openToast(item, "denied", noticeKey);
                      }
                    });
                  }}
                >
                  {t("chat.pushToast.enableBackground")}
                </button>
              ) : null}
              {extra === "enabled" ? (
                <span
                  className="mt-2 ml-8.5 block text-xs leading-[1.45] text-(--push-accent,var(--primary))"
                  onClick={(event) => event.stopPropagation()}
                >
                  {t("chat.pushToast.enabled")}
                </span>
              ) : null}
              {extra === "denied" ? (
                <span
                  className="mt-2 ml-8.5 block text-xs leading-[1.45] text-foreground/80"
                  onClick={(event) => event.stopPropagation()}
                >
                  {t("chat.pushToast.denied")}
                </span>
              ) : null}
            </>
          ),
          duration: null,
          closable: true,
          onClick: () => {
            notification.destroy(noticeKey);
            navigate(`/chat/${item.agent_id}/${item.thread_id}`);
          },
        });
      };

      const openConstructor = (item: DashboardPushEvent) => {
        if (typeof Notification === "undefined") return;
        try {
          const notice = new Notification(
            pushTitle(item),
            systemNotifyOptions(item),
          );
          notice.onclick = () => {
            window.focus();
            notice.close();
            navigate(pushChatPath(item));
          };
        } catch {
          // The in-page toast is already on screen.
        }
      };

      const openSystem = (item: DashboardPushEvent) => {
        const title = pushTitle(item);
        const options = systemNotifyOptions(item);
        const ready = peekSystemNotifyRegistration();
        if (ready) {
          void ready.showNotification(title, options).catch(() => {
            openConstructor(item);
          });
          return;
        }
        if ("serviceWorker" in navigator) {
          void navigator.serviceWorker.ready
            .then((registration) =>
              registration.showNotification(title, options),
            )
            .catch(() => {
              openConstructor(item);
            });
          return;
        }
        openConstructor(item);
      };

      const rememberHandled = (key: string) => {
        const storage = browserStorage();
        if (storage) markPushHandled(storage, key);
      };

      void refresh({ silent: true });
      // A proactive or IM turn wrote to this thread outside the chat socket. Stale it
      // here (not in the chat page listener) so the cached page is dropped
      // even when the push lands while another route is open.
      invalidateHistory(parsed.thread_id);
      // Refresh the sidebar and the open thread's history without a reload.
      emitSessionEvent({
        kind: "sessionsChanged",
        sessionId: parsed.thread_id,
        agentId: parsed.agent_id,
      });
      // The IM client owns notifications. Only refresh the conversation here.
      if (parsed.type === "im.thread_changed") return;
      const permission = readSystemNotifyPermission(
        window.isSecureContext,
        typeof Notification === "undefined" ? undefined : Notification,
      );
      const delivery = resolvePushDelivery({
        permission,
        visible: document.visibilityState === "visible",
      });
      const dedupeKey = pushDedupeKey(parsed);
      // The card stays either way, so coming back still has something to open.
      // Only show the in-page push toast in classic layout mode.
      if (layoutMode === "classic") {
        openToast(parsed, delivery.offerEnable ? "enable" : "none");
      }
      if (document.visibilityState === "visible") {
        rememberHandled(dedupeKey);
        return;
      }
      if (!delivery.system) return;
      // Raise the OS notification in this turn. A timer would be deferred
      // until the background tab is focused, and by then we would skip it.
      if (!claimSystemPush(browserStorage(), dedupeKey, tabId)) return;
      openSystem(parsed);
    },
  );

  useEffect(() => {
    const tabId = Math.random().toString(36).slice(2);
    let ws: WebSocket | null = null;

    const onNotifyOpen = (event: MessageEvent) => handleNotifyOpen(event);
    navigator.serviceWorker?.addEventListener("message", onNotifyOpen);
    let closed = false;
    let retry = 0;
    let reconnectTimer: number | null = null;

    const clearReconnect = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed) return;
      clearReconnect();
      const delay = Math.min(1000 * 2 ** retry, MAX_RETRY_MS);
      retry += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };

    const connect = () => {
      if (closed) return;
      const token = getAuthToken();
      if (!token) {
        scheduleReconnect();
        return;
      }
      let socket: WebSocket;
      try {
        socket = new WebSocket(buildDashboardNotifyWsUrl());
      } catch {
        scheduleReconnect();
        return;
      }
      if (ws && ws !== socket) {
        const prev = ws;
        ws = null;
        try {
          prev.close();
        } catch {
          // ignore
        }
      }
      ws = socket;
      socket.onopen = () => {
        retry = 0;
      };
      socket.onmessage = (event) => {
        let raw: unknown;
        try {
          raw = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (
          raw &&
          typeof raw === "object" &&
          (raw as { type?: string }).type === "pong"
        ) {
          return;
        }
        const turnEnded = parseTurnEndedFrame(raw);
        if (turnEnded) {
          emitSessionEvent({
            kind: "turnSettled",
            sessionId: turnEnded.thread_id,
            ...(turnEnded.agent_id ? { agentId: turnEnded.agent_id } : {}),
            ...(turnEnded.last_turn && turnEnded.last_turn.status !== "running"
              ? { lastTurn: turnEnded.last_turn }
              : {}),
          });
          return;
        }
        const parsed =
          parseImThreadChangedFrame(raw) ?? parseDashboardPushFrame(raw);
        if (!parsed) return;
        handlePushFrame(parsed, tabId);
      };
      socket.onclose = () => {
        if (ws !== socket) return;
        ws = null;
        if (!closed) scheduleReconnect();
      };
    };

    connect();
    const pingTimer = window.setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "ping" }));
        } catch {
          // ignore
        }
      }
    }, PING_INTERVAL_MS);

    return () => {
      closed = true;
      navigator.serviceWorker?.removeEventListener("message", onNotifyOpen);
      clearReconnect();
      window.clearInterval(pingTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);
}
