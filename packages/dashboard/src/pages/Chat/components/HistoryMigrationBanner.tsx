import { Button } from "@/ui";
import { useTranslation } from "react-i18next";
import type { HistoryMigrationStatus } from "../../../api/modules/octopThreads";
import "./chatStandalone.css";

interface HistoryMigrationBannerProps {
  status: HistoryMigrationStatus;
  starting: boolean;
  startFailed: boolean;
  onStart: () => void;
}

export default function HistoryMigrationBanner({
  status,
  starting,
  startFailed,
  onStart,
}: HistoryMigrationBannerProps) {
  const { t } = useTranslation();
  const active = status.processing;
  const canQueueMore = status.can_start && status.pending + status.failed > 0;
  const failedHint = startFailed || (status.failed > 0 && !active);

  const hintClass = failedHint
    ? "mt-0.75 text-xs leading-[1.45] text-destructive"
    : "mt-0.75 text-xs leading-[1.45] text-muted-foreground";

  return (
    <div
      className="relative flex flex-none items-center gap-3.5 mx-(--chat-column-pad-x,24px) mt-2 mb-0 rounded-[10px] border border-border bg-muted px-3.5 py-2.5 max-md:mx-(--chat-column-pad-x-narrow,12px) max-md:items-start"
      role="status"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-foreground">
          {t("chat.historyMigration.title", { count: status.remaining })}
        </div>
        <div className={hintClass}>
          {startFailed
            ? t("chat.historyMigration.startFailed")
            : active
              ? t("chat.historyMigration.runningHint")
              : status.agent_busy
                ? t("chat.historyMigration.agentBusyHint")
                : !status.can_start
                  ? t("chat.historyMigration.queueBusyHint")
                  : status.failed > 0
                    ? t("chat.historyMigration.retryHint", {
                        count: status.failed,
                      })
                    : t("chat.historyMigration.readyHint")}
        </div>
        {active && (
          <div
            className="mt-2 h-0.75 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--primary)_16%,transparent)]"
            role="progressbar"
            aria-label={t("chat.historyMigration.running")}
          >
            <span className="block h-full w-[40%] rounded-[inherit] bg-primary animate-[historyMigrationProgress_1.3s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:animate-none" />
          </div>
        )}
      </div>
      <Button
        size="small"
        type={active ? "default" : "primary"}
        loading={starting}
        disabled={!status.can_start || (active && !canQueueMore)}
        onClick={onStart}
      >
        {active
          ? canQueueMore
            ? t("chat.historyMigration.queueRest")
            : t("chat.historyMigration.running")
          : !status.can_start
            ? t("chat.historyMigration.waiting")
            : status.failed > 0
              ? t("chat.historyMigration.retry")
              : t("chat.historyMigration.start")}
      </Button>
    </div>
  );
}
