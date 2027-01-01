import { useEffect, useEffectEvent } from "react";
import { notification } from "@octop/ui";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { userCan } from "@/utils/permissions";
import { useCurrentUser } from "./useCurrentUser";

interface Alert {
  agent_id: string;
  label: string;
  kind: string;
  task_id: string;
  timestamp: string;
}
export function useCollaborationAlerts() {
  const user = useCurrentUser();
  const allowed = userCan(user, "experts");
  const navigate = useNavigate();
  const { t } = useTranslation();
  const show = useEffectEvent((item: Alert, key: string) => {
    notification.open({
      key,
      placement: "bottomRight",
      message: item.label,
      description: t(
        item.kind === "available"
          ? "a2a.backOnline"
          : item.kind === "access"
            ? "a2a.accessWaiting"
            : "a2a.state." + item.kind,
      ),
      onClick: () => {
        notification.destroy(key);
        const url = new URLSearchParams({
          tab: "a2a",
          view:
            item.kind === "available"
              ? "peers"
              : item.kind === "access"
                ? "publish"
                : "tasks",
        });
        if (item.task_id) url.set("task", item.task_id);
        else url.set("expert", item.agent_id);
        navigate("/experts?" + url.toString());
      },
    });
  });
  useEffect(() => {
    if (!allowed || !user?.id) return;
    let seen = new Set<string>();
    let started = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const items = await request<Alert[]>("/a2a/monitor", {
        method: "POST",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const next = new Set<string>();
      for (const item of items) {
        const key = JSON.stringify([
          user?.id,
          item.agent_id,
          item.task_id,
          item.kind,
          item.timestamp,
        ]);
        next.add(key);
        if (
          !seen.has(key) &&
          (started ||
            ["available", "access", "AUTH_REQUIRED", "INPUT_REQUIRED"].includes(
              item.kind,
            ))
        )
          show(item, key);
      }
      started = true;
      seen = next;
    }
    async function poll() {
      try {
        await check();
      } catch {
        /* The next poll also catches up after a disconnect. */
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 25000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [allowed, user?.id]);
}
