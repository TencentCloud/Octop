import { useTranslation } from "react-i18next";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerClock } from "@/utils/formatMessageTime";
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";

import { ALERT_MIN, WARN_MIN, levelTone } from "../theme";

const STATUS_BADGE_CLASS =
  "inline-flex items-center gap-[5px] rounded-md px-2 py-0.5 text-[11px] font-semibold data-[status=critical]:bg-destructive/12 data-[status=critical]:text-destructive-foreground data-[status=healthy]:bg-success/12 data-[status=healthy]:text-success-foreground data-[status=offline]:bg-muted data-[status=offline]:text-muted-foreground data-[status=warning]:bg-warning/12 data-[status=warning]:text-warning-foreground";
const NOTE_CLASS =
  "mt-[22px] rounded-lg border border-warning/30 bg-warning/10 p-3 text-[11px] leading-[1.7] text-muted-foreground data-[status=critical]:border-destructive/30 data-[status=critical]:bg-destructive/10 data-[status=offline]:border-border data-[status=offline]:bg-muted/60 [&_strong]:mb-[5px] [&_strong]:block [&_strong]:font-semibold [&_strong]:text-warning-foreground data-[status=critical]:[&_strong]:text-destructive-foreground data-[status=offline]:[&_strong]:text-foreground";

export type DrawerNode = {
  name: string;
  ip: string;
  regionName: string;
  regionId: string;
  index: number;
  total: number;
  status: "healthy" | "warning" | "critical" | "offline";
  cpu: number | null;
  mem: number | null;
  disk: number | null;
  netIn: number | null;
  netOut: number | null;
  cores: number;
  memoryGib: number;
  osName: string;
  reason: string;
};

const STATUS_LABEL_KEY: Record<DrawerNode["status"], string> = {
  healthy: "cloud.nodeDrawer.statusHealthy",
  warning: "cloud.nodeDrawer.statusWarning",
  critical: "cloud.nodeDrawer.statusCritical",
  offline: "cloud.nodeDrawer.statusOffline",
};

const METRIC_ROWS: Array<{
  key: "cpu" | "mem" | "disk";
  labelKey: string;
}> = [
  { key: "cpu", labelKey: "cloud.nodeDrawer.metricCpu" },
  { key: "mem", labelKey: "cloud.nodeDrawer.metricMem" },
  { key: "disk", labelKey: "cloud.nodeDrawer.metricDisk" },
];

function noteBodyKey(node: DrawerNode): string {
  if (node.status === "offline") return "cloud.nodeDrawer.noteOffline";
  if ((node.disk ?? 0) >= ALERT_MIN) return "cloud.nodeDrawer.noteDiskAlert";
  if ((node.disk ?? 0) >= WARN_MIN) return "cloud.nodeDrawer.noteDiskWarn";
  if (node.status === "critical") return "cloud.nodeDrawer.noteCritical";
  if (node.status === "warning") return "cloud.nodeDrawer.noteWarning";
  return "cloud.nodeDrawer.noteHealthy";
}

export default function NodeDetailDrawer({
  node,
  onClose,
  onOpenFull,
}: {
  node: DrawerNode | null;
  onClose: () => void;
  onOpenFull?: () => void;
}) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();

  if (!node) return null;

  const meta: Array<[string, string]> = [
    [t("cloud.nodeDrawer.metaPrivateIp"), node.ip],
    [t("cloud.nodeDrawer.metaRegionId"), node.regionId],
    [
      t("cloud.nodeDrawer.metaSpec"),
      `${node.cores} vCPU / ${node.memoryGib} GiB`,
    ],
    [
      t("cloud.nodeDrawer.metaIndex"),
      `${String(node.index).padStart(2, "0")} / ${node.total}`,
    ],
    [t("cloud.nodeDrawer.metaOs"), node.osName || "—"],
    [
      t("cloud.nodeDrawer.metaSampleState"),
      node.status === "offline"
        ? t("cloud.nodeDrawer.sampleOffline")
        : t("cloud.nodeDrawer.sampleLive"),
    ],
  ];

  return (
    <Sheet open={Boolean(node)} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        className="w-[min(405px,100%)] gap-4 overflow-y-auto bg-card p-6 max-[520px]:p-5"
      >
        <SheetHeader className="p-0 text-left">
          <div className="[font-family:var(--sc-mono)] text-[10px] tracking-[0.1em] text-muted-foreground">
            {t("cloud.nodeDrawer.eyebrow")}
          </div>
          <SheetTitle className="mt-1 text-[19px] font-[650] tracking-[-0.5px] [overflow-wrap:anywhere]">
            {node.name}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t("cloud.nodeDrawer.ariaTitle", { name: node.name })}
          </SheetDescription>
        </SheetHeader>

        <span className="inline-flex w-fit items-center gap-[5px] rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning-foreground">
          <i className="h-[5px] w-[5px] rounded-full bg-warning" />
          {t("cloud.nodeDrawer.liveReadOnly")}
        </span>

        <div className="my-2 flex items-center gap-2">
          <span className={STATUS_BADGE_CLASS} data-status={node.status}>
            <i className="h-[5px] w-[5px] rounded-full bg-current" />
            {t(STATUS_LABEL_KEY[node.status])}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {node.regionName}
          </span>
        </div>

        <dl className="m-0 grid grid-cols-2 gap-x-2.5 gap-y-4 border-y border-border py-4 max-[520px]:gap-x-2 max-[520px]:gap-y-[13px]">
          {meta.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="mx-0 mt-1 mb-0 [font-family:var(--sc-mono)] text-[11px] text-foreground/80 [overflow-wrap:anywhere]">
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-2">
          <h3 className="mt-0 mb-3.5 text-xs font-[650] text-foreground">
            {t("cloud.nodeDrawer.resourceTitle")}
          </h3>
          {METRIC_ROWS.map((row) => {
            const value = node[row.key];
            const tone = levelTone(value);
            return (
              <div key={row.key} className="my-[13px]">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground [&_strong]:[font-family:var(--sc-mono)] [&_strong]:text-xs [&_strong]:font-semibold [&_strong]:text-foreground">
                  <span>{t(row.labelKey)}</span>
                  <strong style={{ color: tone.ink }}>
                    {value === null ? "—" : `${value.toFixed(1)}%`}
                  </strong>
                </div>
                <div
                  className="mt-[7px] h-[7px] overflow-hidden rounded-[5px] bg-muted [&>span]:block [&>span]:h-full [&>span]:rounded-[5px] [&>span]:transition-[width] [&>span]:duration-300 [&>span]:ease-in-out"
                  style={{ background: tone.track }}
                >
                  <span
                    style={{
                      width: `${value === null ? 0 : Math.min(100, value)}%`,
                      background: tone.stroke,
                    }}
                  />
                </div>
              </div>
            );
          })}

          <div className="mt-[18px] flex items-center justify-between text-[11px] text-muted-foreground [&_strong]:[font-family:var(--sc-mono)] [&_strong]:text-[11px] [&_strong]:text-foreground">
            <span>{t("cloud.nodeDrawer.networkLabel")}</span>
            <strong>
              {node.netIn === null || node.netOut === null
                ? "—"
                : `${node.netIn.toFixed(1)} / ${node.netOut.toFixed(1)} Mbps`}
            </strong>
          </div>
        </div>

        <div className={NOTE_CLASS} data-status={node.status}>
          <strong>{node.reason}</strong>
          {t(noteBodyKey(node))}
        </div>

        <p className="mt-2 mb-0 text-[11px] leading-[1.8] text-muted-foreground">
          {t("cloud.nodeDrawer.helpText")}
        </p>

        <div className="mt-2 flex items-center justify-between border-t border-border pt-[13px] text-[11px] text-muted-foreground">
          <span>{t("cloud.nodeDrawer.dismissHint")}</span>
          {onOpenFull ? (
            <Button
              size="sm"
              variant="link"
              className="h-auto p-0 text-[11px]"
              onClick={onOpenFull}
            >
              {t("cloud.nodeDrawer.openFullMonitor")}
            </Button>
          ) : (
            <span>{formatServerClock(new Date(), timeZone, true)}</span>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
