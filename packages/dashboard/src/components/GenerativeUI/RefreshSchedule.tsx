import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { Button } from "@octop/ui";
import { octopCronApi } from "@/api/modules/cronjob";
import { queryKeys } from "@/query/queryKeys";
import type { SavedArtifact } from "@/api/modules/uiArtifacts";
import type { Surface } from "./surface";

export function RefreshSchedule({
  item,
  surface,
}: {
  item: SavedArtifact;
  surface: Surface;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [source, describe] = useState("");
  const [trigger, schedule] = useState("cron:0 9 * * 1");
  const target = "artifact:" + item.artifact_id + ":" + item.thread_id;
  const paths = Array.from(surface.nodes.values()).flatMap((n) => {
    if (!("rows" in n) || Array.isArray(n.rows)) return [];
    return [
      {
        path: n.rows.path,
        columns:
          n.component === "Table"
            ? n.columns
            : n.component === "Chart"
              ? [n.x, n.y]
              : undefined,
      },
    ];
  });
  const prompt =
    t("genui.refreshPrompt", {
      id: JSON.stringify(surface.id),
      paths: JSON.stringify(paths),
    }) +
    "\n" +
    source.trim();
  const mutation = useMutation({
    mutationFn: async () => {
      const jobs = await octopCronApi.list(item.agent_id);
      if (jobs.some((j) => j.session_key === target)) return false;
      await octopCronApi.create(item.agent_id, {
        name: item.title.slice(0, 60),
        prompt,
        trigger,
        task_type: "agent",
        session_key: target,
        fresh_thread: false,
        enabled: true,
        allow_all: false,
      });
      return true;
    },
    onSuccess: () =>
      void client.invalidateQueries({
        queryKey: queryKeys.control.cronJobs(item.agent_id),
      }),
  });
  return (
    <details className="rounded-lg border text-xs">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 font-medium">
        <CalendarClock size={14} />
        {t("genui.refresh")}
      </summary>
      {mutation.isSuccess ? (
        <p className="px-3 pb-3" role="status">
          {t(mutation.data ? "genui.scheduled" : "genui.alreadyScheduled")}
        </p>
      ) : (
        <div className="space-y-2 px-3 pb-3">
          <p className="text-muted-foreground">
            {t("genui.refreshHint")} {t("genui.refreshConsent")}
          </p>
          <textarea
            className="min-h-16 w-full rounded border bg-background p-2 text-sm"
            maxLength={1000}
            disabled={mutation.isPending}
            placeholder={t("genui.refreshSource")}
            aria-label={t("genui.refreshSource")}
            value={source}
            onChange={(e) => describe(e.target.value)}
          />
          <details>
            <summary className="cursor-pointer">
              {t("genui.requestDetails")}
            </summary>
            <p className="max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">
              {prompt}
            </p>
          </details>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              className="rounded border bg-background p-1"
              aria-label={t("genui.refresh")}
              value={trigger}
              disabled={mutation.isPending}
              onChange={(e) => schedule(e.target.value)}
            >
              <option value="cron:0 9 * * 1">{t("genui.weekly")}</option>
              <option value="cron:0 9 * * *">{t("genui.daily")}</option>
            </select>
            <Button
              size="sm"
              disabled={!source.trim() || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {t("genui.schedule")}
            </Button>
          </div>
          {mutation.error && (
            <p role="alert" className="text-destructive">
              {mutation.error.message}
            </p>
          )}
        </div>
      )}
    </details>
  );
}
