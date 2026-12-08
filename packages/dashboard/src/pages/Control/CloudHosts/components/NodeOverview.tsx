import type { ReactNode } from "react";

import { levelTone } from "../theme";

const RATIO_SEG_CLASS =
  "min-w-[3px] flex-1 rounded-full bg-[var(--muted-foreground)] data-[health=alert]:bg-[#df5665] data-[health=offline]:bg-[color-mix(in_srgb,var(--muted-foreground)_55%,transparent)] data-[health=online]:bg-[#10b981] data-[health=unknown]:bg-[color-mix(in_srgb,var(--muted-foreground)_30%,transparent)] data-[health=warn]:bg-[#e6862a]";
const CARD_CLASS =
  "flex cursor-pointer flex-col gap-2.5 rounded-[10px] border border-border bg-card px-3.5 py-3 text-left font-[inherit] text-inherit transition-[border-color,background] duration-120 ease-in-out hover:border-border hover:bg-muted data-[health=alert]:border-[color-mix(in_srgb,#df5665_32%,transparent)] data-[health=alert]:bg-[color-mix(in_srgb,#df5665_6%,var(--muted))] data-[health=warn]:border-[color-mix(in_srgb,#e6862a_34%,transparent)] data-[health=warn]:bg-[color-mix(in_srgb,#e6862a_7%,var(--muted))]";
const DOT_CLASS =
  "h-1.5 w-1.5 flex-none rounded-full bg-[var(--muted-foreground)] data-[health=alert]:bg-[#df5665] data-[health=alert]:shadow-[0_0_0_3px_rgba(223,86,101,0.16)] data-[health=online]:bg-[#10b981] data-[health=online]:shadow-[0_0_0_3px_rgba(16,185,129,0.15)] data-[health=warn]:bg-[#e6862a] data-[health=warn]:shadow-[0_0_0_3px_rgba(230,134,42,0.18)]";
const BADGE_CLASS =
  "flex-none rounded-full bg-[color-mix(in_srgb,#10b981_12%,transparent)] px-[7px] py-px text-[10px] text-[#10b981] data-[health=alert]:bg-[color-mix(in_srgb,#df5665_15%,transparent)] data-[health=alert]:text-[#c64756] data-[health=offline]:bg-[color-mix(in_srgb,var(--muted-foreground)_16%,transparent)] data-[health=offline]:text-muted-foreground data-[health=unknown]:bg-[color-mix(in_srgb,var(--muted-foreground)_16%,transparent)] data-[health=unknown]:text-muted-foreground data-[health=warn]:bg-[color-mix(in_srgb,#e6862a_16%,transparent)] data-[health=warn]:text-[#c56a12]";

export type NodeHealth = "online" | "warn" | "alert" | "offline" | "unknown";

export type NodeLoad = {
  /** `${region}:${instance_id}` */
  id: string;
  name: string;
  ip: string;
  health: NodeHealth;
  rawState: string;
  /** 真实采样值；没采到就保持 null，界面用"—"呈现 */
  cpu: number | null;
  mem: number | null;
  disk: number | null;
  netIn: number | null;
  netOut: number | null;
  cores: number;
  load: number | null;
};

const HEALTH_ORDER: NodeHealth[] = [
  "online",
  "warn",
  "alert",
  "offline",
  "unknown",
];

const HEALTH_LABEL: Record<NodeHealth, string> = {
  online: "在线",
  warn: "偏高",
  alert: "告警",
  offline: "离线",
  unknown: "未知",
};

/** 资源条颜色见 theme.levelTone：<40 绿、40–59 蓝、60–79 橙、≥80 红。 */
function toneOf(value: number): string {
  return levelTone(value).stroke;
}

function formatNet(value: number | null): string {
  if (value === null) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(1)}G`;
  return `${value.toFixed(value >= 10 ? 0 : 1)}M`;
}

export function countHealth(rows: NodeLoad[]): Record<NodeHealth, number> {
  const counts: Record<NodeHealth, number> = {
    online: 0,
    warn: 0,
    alert: 0,
    offline: 0,
    unknown: 0,
  };
  for (const row of rows) counts[row.health] += 1;
  return counts;
}

/** 状态汇总 + 全局占比条，右侧可插槽（视图切换等）。 */
export function NodeStatusSummary({
  rows,
  right,
}: {
  rows: NodeLoad[];
  right?: ReactNode;
}) {
  const counts = countHealth(rows);
  const total = rows.length || 1;

  return (
    <section className="flex flex-none flex-col gap-2.5 rounded-[10px] border border-border bg-card px-4 py-3.5 shadow-[0_2px_4px_rgba(25,34,56,0.02)]">
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-3">
          {HEALTH_ORDER.map((key) => (
            <div
              key={key}
              className="group flex min-w-0 items-baseline gap-2"
              data-health={key}
            >
              <span className="inline-flex items-center gap-[5px] overflow-hidden [font-family:var(--sc-mono)] text-[10px] tracking-[0.1em] text-ellipsis whitespace-nowrap uppercase opacity-50">
                <i className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--muted-foreground)] group-data-[health=alert]:bg-[#df5665] group-data-[health=online]:bg-[#10b981] group-data-[health=warn]:bg-[#e6862a]" />
                {HEALTH_LABEL[key]}
              </span>
              <span className="text-2xl leading-none font-semibold tabular-nums">
                {counts[key]}
              </span>
              <span className="[font-family:var(--sc-mono)] text-[11px] opacity-45">
                {Math.round((counts[key] / total) * 100)}%
              </span>
            </div>
          ))}
        </div>
        {right ? (
          <div className="flex flex-none items-center gap-1.5">{right}</div>
        ) : null}
      </div>

      <div
        className="flex h-[5px] w-full gap-0.5 overflow-hidden rounded-full"
        role="img"
        aria-label="节点健康占比"
      >
        {HEALTH_ORDER.map((key) =>
          counts[key] ? (
            <span
              key={key}
              className={RATIO_SEG_CLASS}
              data-health={key}
              style={{ flexGrow: counts[key] }}
              title={`${HEALTH_LABEL[key]} ${counts[key]} 台`}
            />
          ) : null,
        )}
      </div>
    </section>
  );
}

/** 节点卡片网格：一屏对比所有节点的 CPU / 内存 / 磁盘 / 网络。 */
export default function NodeGrid({
  rows,
  onSelect,
}: {
  rows: NodeLoad[];
  onSelect: (row: NodeLoad) => void;
}) {
  if (!rows.length) {
    return (
      <div className="p-10 text-center text-xs opacity-45">
        当前范围内没有节点
      </div>
    );
  }

  return (
    <div className="cloud-hosts-scroll grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(250px,1fr))] content-start gap-3 overflow-y-auto p-0.5">
      {rows.map((row) => (
        <button
          key={row.id}
          type="button"
          className={CARD_CLASS}
          data-health={row.health}
          onClick={() => onSelect(row)}
          title={`${row.name} · ${row.ip}`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <i className={DOT_CLASS} data-health={row.health} />
            <span className="flex-1 truncate text-[12.5px] font-medium">
              {row.name}
            </span>
            <span className={BADGE_CLASS} data-health={row.health}>
              {HEALTH_LABEL[row.health]}
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <Metric label="CPU" value={row.cpu} />
            <Metric label="内存" value={row.mem} />
            <Metric label="磁盘" value={row.disk} />
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border pt-2 [font-family:var(--sc-mono)] text-[10.5px] opacity-60">
            <span className="inline-flex items-center gap-[3px]">
              <b className="font-semibold text-[#4a9fc4]">↓</b>
              {formatNet(row.netIn)}
              <b className="font-semibold text-[#3fa98a]">↑</b>
              {formatNet(row.netOut)}
            </span>
            <span className="whitespace-nowrap">
              {row.load === null ? "—" : row.load.toFixed(2)} / {row.cores} 核
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number | null }) {
  const width = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="grid grid-cols-[32px_1fr_36px] items-center gap-2">
      <span className="text-[10px] tracking-[0.06em] opacity-45">{label}</span>
      <span className="h-1 overflow-hidden rounded-[2px] bg-[var(--border)]">
        <span
          className="block h-full rounded-[2px] transition-[width] duration-300 ease-in-out"
          style={{
            width: `${width}%`,
            background: value === null ? "transparent" : toneOf(value),
          }}
        />
      </span>
      <span className="text-right [font-family:var(--sc-mono)] text-[10.5px] tabular-nums opacity-70">
        {value === null ? "—" : `${value.toFixed(0)}%`}
      </span>
    </div>
  );
}
