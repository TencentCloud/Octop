import { useEffect, useState } from "react";
import { Button, Progress, Spin } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { MemoryMaintenanceStatus } from "../hooks/useMemoryMaintenance";

const META_CLASS = "text-xs text-muted-foreground";
const HINT_CLASS = "mt-1 mb-2 text-xs leading-[1.45] text-muted-foreground";

function formatBytes(n?: number | null): string {
  if (!n || n <= 0) return "";
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;
  if (n >= gb) return `${(n / gb).toFixed(1)} GB`;
  if (n >= mb) return `${Math.round(n / mb)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

interface MemoryMaintenanceBannerProps {
  status: MemoryMaintenanceStatus;
  blocking: boolean;
  connectionLost?: boolean;
}

export default function MemoryMaintenanceBanner({
  status,
  blocking,
  connectionLost = false,
}: MemoryMaintenanceBannerProps) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<string | null>(null);
  const terminal = ["done", "failed", "skipped"].includes(status.phase);
  const resultKey = `${status.started_at ?? status.updated_at ?? ""}:${status.phase}`;

  useEffect(() => {
    if (terminal) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [terminal]);

  const end = terminal
    ? (status.updated_at ?? status.started_at ?? now / 1000)
    : now / 1000;
  const elapsed = status.started_at
    ? Math.max(0, Math.floor(end - status.started_at))
    : 0;
  const size = formatBytes(status.file_bytes);
  const title = t(`chat.memoryMaintenance.${status.phase}`, {
    defaultValue: t("chat.memoryMaintenance.compacting"),
  });
  const hint = terminal
    ? status.scope === "agent"
      ? t("chat.memoryMaintenance.hintPageResult")
      : t(`chat.memoryMaintenance.hint_${status.phase}`)
    : status.phase === "waiting"
      ? t("chat.memoryMaintenance.hintWaiting")
      : blocking
        ? t(
            status.backend === "postgres"
              ? "chat.memoryMaintenance.hintPostgresBlocking"
              : "chat.memoryMaintenance.hintBlocking",
          )
        : t("chat.memoryMaintenance.hintQueued");

  if (terminal && dismissed === resultKey) return null;

  return (
    <div
      className="mx-(--chat-column-pad-x,24px) mt-2 mb-0 flex-none rounded-[10px] border border-border bg-muted px-3.5 pt-2.5 pb-2 max-md:mx-(--chat-column-pad-x-narrow,12px)"
      role="status"
    >
      <div className="flex flex-wrap items-baseline gap-2.5">
        <span className="text-[13px] font-semibold text-foreground">
          {title}
        </span>
        {size ? <span className={META_CLASS}>{size}</span> : null}
        {elapsed > 0 ? (
          <span className={META_CLASS}>
            {t("chat.memoryMaintenance.elapsed", { seconds: elapsed })}
          </span>
        ) : null}
        {terminal ? (
          <Button
            type="text"
            size="small"
            onClick={() => setDismissed(resultKey)}
          >
            {t("chat.memoryMaintenance.dismiss")}
          </Button>
        ) : null}
      </div>
      <div className={HINT_CLASS}>{hint}</div>
      {connectionLost && !terminal ? (
        <div className={HINT_CLASS} role="alert">
          {t("chat.memoryMaintenance.connectionLost")}
        </div>
      ) : blocking && elapsed >= 60 ? (
        <div className={HINT_CLASS}>
          {t("chat.memoryMaintenance.longRunning")}
        </div>
      ) : null}
      {!terminal && status.scanned != null && status.total != null ? (
        <div>
          {t(
            status.backend === "postgres"
              ? "chat.memoryMaintenance.cleaned"
              : "chat.memoryMaintenance.scanned",
            {
              count: status.scanned,
              total: status.total,
            },
          )}
        </div>
      ) : null}
      {terminal ? null : status.percent != null ? (
        <Progress
          percent={status.percent}
          status="active"
          showInfo={false}
          size="small"
        />
      ) : (
        <Spin size="small" />
      )}
    </div>
  );
}
