import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerClock } from "@/utils/formatMessageTime";

import { ALERT_MIN, WARN_MIN, levelTone } from "../theme";
import styles from "./NodeDetailDrawer.module.less";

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

  useEffect(() => {
    if (!node) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [node, onClose]);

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
    <div className={styles.backdrop} role="presentation" onClick={onClose}>
      <section
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-label={t("cloud.nodeDrawer.ariaTitle", { name: node.name })}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.titlebar}>
          <div>
            <div className={styles.eyebrow}>
              {t("cloud.nodeDrawer.eyebrow")}
            </div>
            <h2 className={styles.title}>{node.name}</h2>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t("cloud.nodeDrawer.closeAria")}
          >
            <X size={16} />
          </button>
        </div>

        <span className={styles.badge}>
          <i className={styles.badgeDot} />
          {t("cloud.nodeDrawer.liveReadOnly")}
        </span>

        <div className={styles.statusRow}>
          <span className={styles.statusBadge} data-status={node.status}>
            <i className={styles.statusDot} />
            {t(STATUS_LABEL_KEY[node.status])}
          </span>
          <span className={styles.statusRegion}>{node.regionName}</span>
        </div>

        <dl className={styles.metaGrid}>
          {meta.map(([label, value]) => (
            <div key={label}>
              <dt className={styles.metaLabel}>{label}</dt>
              <dd className={styles.metaValue}>{value}</dd>
            </div>
          ))}
        </dl>

        <div className={styles.resource}>
          <h3 className={styles.resourceTitle}>
            {t("cloud.nodeDrawer.resourceTitle")}
          </h3>
          {METRIC_ROWS.map((row) => {
            const value = node[row.key];
            const tone = levelTone(value);
            return (
              <div key={row.key} className={styles.metric}>
                <div className={styles.metricLabel}>
                  <span>{t(row.labelKey)}</span>
                  <strong style={{ color: tone.ink }}>
                    {value === null ? "—" : `${value.toFixed(1)}%`}
                  </strong>
                </div>
                <div
                  className={styles.track}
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

          <div className={styles.networkRow}>
            <span>{t("cloud.nodeDrawer.networkLabel")}</span>
            <strong>
              {node.netIn === null || node.netOut === null
                ? "—"
                : `${node.netIn.toFixed(1)} / ${node.netOut.toFixed(1)} Mbps`}
            </strong>
          </div>
        </div>

        <div className={styles.note} data-status={node.status}>
          <strong>{node.reason}</strong>
          {t(noteBodyKey(node))}
        </div>

        <p className={styles.help}>{t("cloud.nodeDrawer.helpText")}</p>

        <div className={styles.footer}>
          <span>{t("cloud.nodeDrawer.dismissHint")}</span>
          {onOpenFull ? (
            <button
              type="button"
              className={styles.fullBtn}
              onClick={onOpenFull}
            >
              {t("cloud.nodeDrawer.openFullMonitor")}
            </button>
          ) : (
            <span>{formatServerClock(new Date(), timeZone, true)}</span>
          )}
        </div>
      </section>
    </div>
  );
}
