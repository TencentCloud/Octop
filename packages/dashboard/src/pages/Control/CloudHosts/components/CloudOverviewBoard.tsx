import { useMemo, useState } from "react";
import {
  Activity,
  Cloud,
  Cpu,
  Network,
  Server,
  Shield,
  ShieldAlert,
} from "lucide-react";

import { cn } from "@octop/ui";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerClock } from "@/utils/formatMessageTime";
import { ALERT_MIN, WARN_MIN, levelTone, TONE } from "../theme";
import NodeDetailDrawer, { type DrawerNode } from "./NodeDetailDrawer";

const KPI_CLASS =
  "relative min-h-[103px] min-w-0 overflow-hidden rounded-[10px] border border-border bg-card px-[15px] pt-[13px] pb-[11px] shadow-xs max-[1280px]:px-3 max-[1280px]:pt-3 max-[1280px]:pb-2.5";
const KPI_HEAD_CLASS =
  "mb-2 flex items-center justify-between text-xs text-muted-foreground [&_svg]:text-muted-foreground/75";
const KPI_ICON_CLASS =
  "inline-flex h-[22px] w-[22px] flex-none items-center justify-center rounded-[6px] bg-muted text-foreground/80";
const KPI_VALUE_CLASS =
  "[font-family:var(--sc-mono)] text-[30px] leading-[1.15] font-semibold tracking-[-1px] text-foreground tabular-nums max-[1280px]:text-[27px] max-[760px]:text-[26px]";
const KPI_UNIT_CLASS =
  "ml-[5px] text-xs font-normal tracking-normal text-muted-foreground";
const KPI_FOOT_CLASS =
  "mt-[9px] flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground";
const MINI_TAG_CLASS =
  "rounded-[4px] bg-success/12 px-[5px] py-px text-xs text-success-foreground";
const PANEL_CLASS =
  "flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-border bg-card p-0 shadow-xs";
const PANEL_HEAD_CLASS =
  "flex items-center justify-between gap-2.5 px-4 pt-3.5 pb-2.5";
const PANEL_TITLE_CLASS =
  "m-0 text-[13px] font-[650] tracking-[-0.1px] text-foreground";
const PANEL_SUB_CLASS = "mt-[3px] mb-0 text-xs text-muted-foreground";
const SEG_BTN_CLASS =
  "cursor-pointer rounded-[4px] border-0 bg-transparent px-2.5 py-1 text-xs leading-[1.3] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";
const SEG_ACTIVE_CLASS =
  "bg-background font-semibold text-foreground shadow-xs";
const METRIC_NUMBER_CLASS =
  "[font-family:var(--sc-mono)] text-[13px] text-muted-foreground";
const EMPTY_CLASS =
  "col-span-full grid min-h-20 place-items-center gap-[7px] p-5 text-xs text-muted-foreground";

type Health = "healthy" | "warning" | "critical" | "offline";

export type BoardInstance = {
  instance_id: string;
  name: string;
  region: string;
  zone: string;
  state: string;
  os_name: string;
  cpu: number;
  memory_gb: number;
  private_ips: string[];
  public_ips: string[];
};

export type BoardRegion = { id: string; name: string };

export type BoardNode = {
  id: string;
  name: string;
  ip: string;
  region: string;
  regionName: string;
  index: number;
  health: Health;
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

const HEALTH_LABEL: Record<Health, string> = {
  healthy: "健康",
  warning: "关注",
  critical: "异常",
  offline: "离线",
};

// 健康绿、关注（60%–80%）橙、异常（≥80%）红、离线灰
const HEALTH_COLOR: Record<Health, [string, string, string]> = {
  healthy: ["#dff3e9", "#398b6e", "#c4e8d7"],
  warning: ["#fdf3e8", "#c56a12", "#f3d7b4"],
  critical: ["#fdefef", "#c64756", "#f4d0d4"],
  offline: ["#f1f3f6", "#a3abb8", "#dce0e6"],
};

function toHealth(
  state: string,
  cpu: number | null,
  mem: number | null,
  disk: number | null,
): Health {
  if (state === "STOPPED") return "offline";
  // 没采到数据时不能当成健康的 0 值，统一走"离线 / 无采样"这一档
  if (cpu === null && mem === null) return "offline";
  const peak = Math.max(cpu ?? 0, mem ?? 0, disk ?? 0);
  if (peak >= ALERT_MIN) return "critical";
  if (peak >= WARN_MIN) return "warning";
  return "healthy";
}

function reasonOf(
  health: Health,
  state: string,
  cpu: number | null,
  mem: number | null,
  disk: number | null,
): string {
  if (health === "offline") {
    return state === "STOPPED" ? "已停止 · 无采样" : "暂无监控数据";
  }
  if ((disk ?? 0) >= ALERT_MIN) return "磁盘占用过高";
  if ((disk ?? 0) >= WARN_MIN) return "磁盘空间偏高";
  if ((cpu ?? 0) >= ALERT_MIN) return "CPU 高负载";
  if ((mem ?? 0) >= ALERT_MIN) return "内存使用偏高";
  if ((cpu ?? 0) >= WARN_MIN || (mem ?? 0) >= WARN_MIN) return "资源持续偏高";
  return "指标在正常范围";
}

/** 迷你折线：不依赖图表库，直接画路径。 */
function Spark({ values, color }: { values: number[]; color: string }) {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 4);
  const points = values.map((value, index) => {
    const x = (index / Math.max(values.length - 1, 1)) * 88 + 1;
    const y = 30 - ((value - min) / span) * 22;
    return [x, y] as const;
  });
  const d = points
    .map(
      ([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`,
    )
    .join(" ");

  return (
    <svg
      className="absolute right-[13px] bottom-6 h-8 w-[77px] opacity-90 max-[1280px]:right-2.5 max-[1280px]:w-[57px]"
      viewBox="0 0 90 34"
      aria-hidden="true"
    >
      <path d={`${d} L89 34 L1 34 Z`} fill={color} opacity="0.08" />
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Ring({ percent, color }: { percent: number; color: string }) {
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const value = Math.max(0, Math.min(100, percent)) / 100;
  return (
    <svg
      className="absolute right-3.5 bottom-[25px] h-[38px] w-[38px]"
      viewBox="0 0 40 40"
      aria-hidden="true"
    >
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke="#edf3f0"
        strokeWidth="3.4"
      />
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeDasharray={`${(circumference * value).toFixed(
          1,
        )} ${circumference.toFixed(1)}`}
        transform="rotate(-90 20 20)"
      />
    </svg>
  );
}

export type TrendPoint = {
  t: number;
  cpu?: number;
  mem?: number;
  net_in?: number;
  net_out?: number;
};

export default function CloudOverviewBoard({
  instances,
  clusterMetrics,
  regions,
  metric,
  onMetricChange,
  onSelectNode,
  trend,
  trendSampled,
  trendTotal,
  trendLoading,
  sampledAt,
}: {
  instances: BoardInstance[];
  clusterMetrics: Record<string, Record<string, number>>;
  regions: BoardRegion[];
  metric: "health" | "cpu" | "mem";
  onMetricChange: (value: "health" | "cpu" | "mem") => void;
  onSelectNode: (row: BoardInstance) => void;
  trend: TrendPoint[];
  trendSampled: number;
  trendTotal: number;
  trendLoading: boolean;
  sampledAt: number;
}) {
  const nodes = useMemo<BoardNode[]>(() => {
    const regionNameOf = new Map(regions.map((item) => [item.id, item.name]));
    const counters = new Map<string, number>();

    return instances.map((row) => {
      const index = (counters.get(row.region) ?? 0) + 1;
      counters.set(row.region, index);

      const metricRow = clusterMetrics[row.instance_id] ?? {};
      const stopped = row.state === "STOPPED";
      // 只认真实采样值：缺失就保持 null，用"—"呈现，不再生成演示数据
      const read = (key: string): number | null => {
        if (stopped) return null;
        const raw = metricRow[key];
        return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
      };

      const cpu = read("cpu");
      const mem = read("mem");
      const disk = read("disk_usage");
      const netIn = read("net_in");
      const netOut = read("net_out");

      const health = toHealth(row.state, cpu, mem, disk);

      return {
        id: `${row.region}:${row.instance_id}`,
        name: row.name,
        ip: row.private_ips[0] || row.public_ips[0] || row.instance_id,
        region: row.region,
        regionName: regionNameOf.get(row.region) ?? row.region,
        index,
        health,
        cpu,
        mem,
        disk,
        netIn,
        netOut,
        cores: row.cpu || 1,
        memoryGib: Math.round((row.memory_gb || 0) * 1.073741824),
        osName: row.os_name || "",
        reason: reasonOf(health, row.state, cpu, mem, disk),
      };
    });
  }, [instances, clusterMetrics, regions]);

  const timeZone = useServerTimezone();
  const [activeNode, setActiveNode] = useState<BoardNode | null>(null);

  const drawerNode: DrawerNode | null = activeNode
    ? {
        name: activeNode.name,
        ip: activeNode.ip,
        regionName: activeNode.regionName,
        regionId: activeNode.region,
        index: activeNode.index,
        total: nodes.filter((item) => item.region === activeNode.region).length,
        status: activeNode.health,
        cpu: activeNode.cpu,
        mem: activeNode.mem,
        disk: activeNode.disk,
        netIn: activeNode.netIn,
        netOut: activeNode.netOut,
        cores: activeNode.cores,
        memoryGib: activeNode.memoryGib,
        osName: activeNode.osName,
        reason: activeNode.reason,
      }
    : null;

  // 地域筛选由页面顶部的地区选择器完成，这里直接用已过滤的实例集合
  const visible = nodes;

  const summary = useMemo(() => {
    const online = visible.filter((node) => node.health !== "offline");
    const healthy = visible.filter((node) => node.health === "healthy").length;
    const warning = visible.filter((node) => node.health === "warning").length;
    const critical = visible.filter(
      (node) => node.health === "critical",
    ).length;
    const cpuValues = online.map((node) => node.cpu ?? 0);
    const memValues = online.map((node) => node.mem ?? 0);
    const netIn = online.reduce((sum, node) => sum + (node.netIn ?? 0), 0);
    const netOut = online.reduce((sum, node) => sum + (node.netOut ?? 0), 0);

    return {
      total: visible.length,
      online: online.length,
      offline: visible.length - online.length,
      healthy,
      warning,
      critical,
      attention: warning + critical,
      healthyRatio: online.length ? (healthy / online.length) * 100 : 0,
      onlineRatio: visible.length ? (online.length / visible.length) * 100 : 0,
      cpuAvg: cpuValues.length
        ? cpuValues.reduce((a, b) => a + b, 0) / cpuValues.length
        : null,
      cpuPeak: cpuValues.length ? Math.max(...cpuValues) : null,
      memAvg: memValues.length
        ? memValues.reduce((a, b) => a + b, 0) / memValues.length
        : null,
      netIn,
      netOut,
      netTotal: netIn + netOut,
      totalCores: visible.reduce((sum, node) => sum + node.cores, 0),
    };
  }, [visible]);

  const grouped = useMemo(() => {
    return regions
      .map((region) => {
        const items = visible.filter((node) => node.region === region.id);
        return { region, items };
      })
      .filter((group) => group.items.length > 0);
  }, [regions, visible]);

  const attention = useMemo(
    () =>
      visible
        .filter(
          (node) => node.health === "warning" || node.health === "critical",
        )
        .sort(
          (a, b) =>
            (b.health === "critical" ? 1 : 0) -
              (a.health === "critical" ? 1 : 0) || (b.cpu ?? 0) - (a.cpu ?? 0),
        )
        .slice(0, 5),
    [visible],
  );

  // 趋势曲线直接用后端返回的真实序列，不做任何插值或模拟
  const cpuSeries = useMemo(
    () =>
      trend
        .map((point) => point.cpu)
        .filter((value): value is number => typeof value === "number"),
    [trend],
  );

  const netSeries = useMemo(
    () =>
      trend
        .map((point) => (point.net_in ?? 0) + (point.net_out ?? 0))
        .filter((value) => value > 0),
    [trend],
  );

  const tone = (node: BoardNode): [string, string, string] => {
    if (node.health === "offline") return HEALTH_COLOR.offline;
    if (metric === "health") return HEALTH_COLOR[node.health];
    const tone = levelTone(node[metric]);
    return [tone.bg, tone.ink, tone.stroke];
  };

  const valueOf = (node: BoardNode): string => {
    if (node.health === "offline") return "—";
    if (metric === "health") return String(node.index).padStart(2, "0");
    return (node[metric] ?? 0).toFixed(0);
  };

  const unitOf = (value: number): { value: string; unit: string } => {
    if (value >= 1000)
      return { value: (value / 1000).toFixed(2), unit: "Gbps" };
    return { value: value.toFixed(0), unit: "Mbps" };
  };

  const net = unitOf(summary.netTotal);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [scrollbar-color:transparent_transparent] [scrollbar-width:thin] hover:[scrollbar-color:var(--muted-foreground)_transparent]">
      <div className="flex min-h-[34px] flex-none items-center gap-[9px] rounded-[7px] border border-[#dfe9f7] bg-[linear-gradient(100deg,#f4f9ff,#f8fbff_52%,#f5f8fd)] px-3 py-[7px] text-xs text-[#55708f] max-[760px]:flex-wrap max-[760px]:text-xs">
        <Shield size={14} className="flex-none text-[#6f9ad0]" />
        <span className="font-[550] text-[#2f6fb5]">
          {!summary.total
            ? "暂无匹配节点"
            : summary.critical
            ? "集群整体稳态 · 局部负载异常"
            : "集群整体稳态"}
        </span>
        <span className="text-[#d6c7bd]">/</span>
        <span>{summary.attention} 个节点需要关注</span>
        <span className="ml-auto whitespace-nowrap text-[#a48d7e] max-[760px]:ml-0 max-[760px]:w-full">
          {sampledAt
            ? `采样 ${formatServerClock(sampledAt * 1000, timeZone, true)}`
            : "等待采样"}
        </span>
      </div>

      <section className="grid flex-none grid-cols-4 gap-[13px] max-[1280px]:gap-2.5 max-[760px]:grid-cols-2">
        <article className={KPI_CLASS}>
          <div className={KPI_HEAD_CLASS}>
            <span>在线节点</span>
            <span className={KPI_ICON_CLASS}>
              <Server size={13} />
            </span>
          </div>
          <div className={KPI_VALUE_CLASS}>
            {summary.online}
            <span className={KPI_UNIT_CLASS}>/ {summary.total}</span>
          </div>
          <div className={KPI_FOOT_CLASS}>
            <span className={MINI_TAG_CLASS}>
              {summary.onlineRatio.toFixed(1)}% 在线
            </span>
            <span>{summary.offline} 离线 / 无采样</span>
          </div>
        </article>

        <article className={KPI_CLASS}>
          <div className={KPI_HEAD_CLASS}>
            <span>在线节点健康比例</span>
            <span className={KPI_ICON_CLASS}>
              <Shield size={13} />
            </span>
          </div>
          <div className={KPI_VALUE_CLASS}>
            {summary.healthyRatio.toFixed(1)}
            <span className={KPI_UNIT_CLASS}>%</span>
          </div>
          <Ring percent={summary.healthyRatio} color="#43b68e" />
          <div className={KPI_FOOT_CLASS}>
            <span className={MINI_TAG_CLASS}>{summary.healthy} 健康</span>
            <span>{summary.attention} 需关注</span>
          </div>
        </article>

        <article className={KPI_CLASS}>
          <div className={KPI_HEAD_CLASS}>
            <span>CPU 平均使用率</span>
            <span className={KPI_ICON_CLASS}>
              <Cpu size={13} />
            </span>
          </div>
          <div className={KPI_VALUE_CLASS}>
            {summary.cpuAvg === null ? "—" : summary.cpuAvg.toFixed(1)}
            <span className={KPI_UNIT_CLASS}>%</span>
          </div>
          <Spark values={cpuSeries} color="#4a86d8" />
          <div className={KPI_FOOT_CLASS}>
            <span className="text-[#2f6fb5]">
              {summary.cpuAvg === null
                ? "暂无采样"
                : summary.cpuAvg >= WARN_MIN
                ? "负载偏高"
                : "负载适中"}
            </span>
            <span>
              峰值{" "}
              {summary.cpuPeak === null
                ? "—"
                : `${summary.cpuPeak.toFixed(0)}%`}
            </span>
          </div>
        </article>

        <article className={KPI_CLASS}>
          <div className={KPI_HEAD_CLASS}>
            <span>集群网络吞吐</span>
            <span className={KPI_ICON_CLASS}>
              <Network size={13} />
            </span>
          </div>
          <div className={KPI_VALUE_CLASS}>
            {net.value}
            <span className={KPI_UNIT_CLASS}>{net.unit}</span>
          </div>
          <Spark values={netSeries} color="#87a4ce" />
          <div className={KPI_FOOT_CLASS}>
            <span>↓ {summary.netIn.toFixed(0)} M</span>
            <span className="text-[#d5dae2]">/</span>
            <span>↑ {summary.netOut.toFixed(0)} M</span>
          </div>
        </article>
      </section>

      <div className="grid min-h-[340px] flex-1 grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] items-stretch gap-3.5 max-[1280px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] max-[1280px]:gap-3 max-[1000px]:grid-cols-1">
        <section className={PANEL_CLASS}>
          <div className={PANEL_HEAD_CLASS}>
            <div>
              <div className="flex min-w-0 items-center gap-[7px]">
                <h2 className={PANEL_TITLE_CLASS}>节点运行矩阵</h2>
                <span className="rounded-[4px] border border-[#e9ecf0] px-[5px] py-px [font-family:var(--sc-mono)] text-xs text-[#a0a8b4]">
                  {visible.length}
                </span>
              </div>
              <p className={PANEL_SUB_CLASS}>
                按地域分组 · 点击节点查看指标详情
              </p>
            </div>
            <div className="inline-flex flex-none items-center gap-px rounded-[6px] bg-[#eef0f4] p-[3px]">
              {(
                [
                  ["health", "健康"],
                  ["cpu", "CPU"],
                  ["mem", "内存"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={cn(
                    SEG_BTN_CLASS,
                    metric === key && SEG_ACTIVE_CLASS,
                  )}
                  onClick={() => onMetricChange(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-x-[19px] gap-y-3.5 overflow-y-auto px-4 pt-1 pb-3 [scrollbar-color:transparent_transparent] [scrollbar-width:thin] hover:[scrollbar-color:var(--muted-foreground)_transparent] max-[1280px]:gap-[13px] max-[1280px]:px-[13px] max-[1000px]:grid-cols-1">
            {grouped.map((group) => {
              const onlineCount = group.items.filter(
                (item) => item.health !== "offline",
              ).length;
              const attentionCount = group.items.filter(
                (item) =>
                  item.health === "warning" || item.health === "critical",
              ).length;
              return (
                <div key={group.region.id} className="min-w-0">
                  <div className="mb-2 flex items-center justify-between gap-1 text-xs text-[#677182]">
                    <span className="flex items-center gap-1.5 whitespace-nowrap">
                      <i className="h-[5px] w-[5px] rounded-[1px] bg-[#aab6c5]" />
                      {group.region.name}
                    </span>
                    <span className="[font-family:var(--sc-mono)] text-xs whitespace-nowrap text-[#a7aeba]">
                      {onlineCount}/{group.items.length} 在线
                      {attentionCount ? ` · ${attentionCount} 关注` : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(30px,1fr))] gap-[5px] max-[1000px]:grid-cols-6 max-[760px]:grid-cols-5">
                    {group.items.map((node) => {
                      const [bg, ink, line] = tone(node);
                      return (
                        <button
                          key={node.id}
                          type="button"
                          className="group relative flex h-[31px] min-w-0 cursor-pointer flex-col items-center justify-center rounded-[4px] border border-transparent p-0 [font-family:var(--sc-mono)] text-xs transition-[transform,box-shadow] duration-120 ease-in-out hover:z-[1] hover:border-[color-mix(in_srgb,var(--foreground)_25%,transparent)] hover:shadow-[0_1px_2px_rgba(0,0,0,0.06)] data-[health=critical]:before:absolute data-[health=critical]:before:top-px data-[health=critical]:before:left-[3px] data-[health=critical]:before:text-[7px] data-[health=critical]:before:font-bold data-[health=critical]:before:content-['!'] data-[health=offline]:!border-dashed data-[health=offline]:!border-[#dce0e6] data-[health=offline]:!bg-[#f1f3f6] data-[health=offline]:!text-[#a3abb8]"
                          data-health={node.health}
                          style={{
                            background: bg,
                            color: ink,
                            borderColor: line,
                          }}
                          title={`${node.name} · ${
                            HEALTH_LABEL[node.health]
                          } · CPU ${node.cpu?.toFixed(0) ?? "—"}% · 内存 ${
                            node.mem?.toFixed(0) ?? "—"
                          }%`}
                          onClick={() => setActiveNode(node)}
                        >
                          <i className="absolute top-[3px] right-[3px] h-[3px] w-[3px] rounded-full bg-current opacity-75 group-data-[health=warning]:h-1 group-data-[health=warning]:w-1 group-data-[health=warning]:rotate-45 group-data-[health=warning]:rounded-none" />
                          <span>{valueOf(node)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {!grouped.length ? (
              <div className={EMPTY_CLASS}>当前筛选无匹配节点</div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-[11px] border-t border-[#f0f2f5] px-4 py-2.5 text-xs text-[#8b94a2]">
            {(metric === "health"
              ? [
                  ["健康", TONE.good.stroke],
                  ["关注", TONE.warn.stroke],
                  ["异常", TONE.alert.stroke],
                  ["离线", TONE.offline.stroke],
                ]
              : [
                  ["<40%", TONE.good.stroke],
                  ["40–59%", TONE.normal.stroke],
                  ["60–79%", TONE.warn.stroke],
                  ["≥80%", TONE.alert.stroke],
                  ["离线 / 无采样", TONE.offline.stroke],
                ]
            ).map(([label, color]) => (
              <span key={label} className="flex items-center gap-1">
                <i
                  className="inline-block h-[7px] w-[7px] rounded-[2px] border border-[#c6e6d6] bg-[#daeee4]"
                  style={{ background: color, borderColor: color }}
                />
                {label}
              </span>
            ))}
            <span className="ml-auto text-[#aab1bc] max-[1280px]:hidden">
              {metric === "health"
                ? "编号 = 地域内节点序号"
                : "颜色仅表示当前资源负载"}
            </span>
          </div>
        </section>

        <div className="flex min-h-0 min-w-0 flex-col gap-3.5">
          <section className={cn(PANEL_CLASS, "flex-1")}>
            <div className={PANEL_HEAD_CLASS}>
              <div>
                <h2 className={PANEL_TITLE_CLASS}>集群资源趋势</h2>
                <p className={PANEL_SUB_CLASS}>
                  {trendLoading
                    ? "加载中…"
                    : trend.length
                    ? `抽样 ${trendSampled}/${trendTotal} 台均值 · 1 分钟粒度`
                    : "暂无采样数据"}
                </p>
              </div>
              <Activity size={14} className="text-[#a4afbf]" />
            </div>
            <div className="flex gap-[13px] px-4 pt-0 pb-1.5 text-xs text-[#8590a0] [&_b]:[font-family:var(--sc-mono)] [&_b]:font-medium [&_b]:text-[#c68155] [&>span]:flex [&>span]:items-center [&>span]:gap-1">
              <span>
                <i className="inline-block h-0.5 w-3 rounded-[2px] bg-[#4a86d8]" />
                CPU <b>{summary.cpuAvg?.toFixed(1) ?? "—"}%</b>
              </span>
              <span>
                <i className="inline-block h-0.5 w-3 rounded-[2px] bg-[#5b8def]" />
                内存 <b>{summary.memAvg?.toFixed(1) ?? "—"}%</b>
              </span>
            </div>
            <svg
              className="h-auto min-h-[148px] w-full flex-1 px-2.5 pt-0 pb-2.5"
              viewBox="0 0 390 150"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="boardCpuFill" x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#4a86d8" stopOpacity="0.12" />
                  <stop offset="1" stopColor="#4a86d8" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[0, 25, 50, 75, 100].map((value) => {
                const y = 130 - (value / 100) * 118;
                return (
                  <g key={value}>
                    <line
                      x1="30"
                      y1={y}
                      x2="384"
                      y2={y}
                      stroke="#edf0f4"
                      strokeDasharray="3 4"
                    />
                    <text
                      x="24"
                      y={y + 3}
                      textAnchor="end"
                      fill="#aab2bf"
                      fontSize="10"
                    >
                      {value}
                    </text>
                  </g>
                );
              })}
              {(["mem", "cpu"] as const).map((key) => {
                const valid = trend.filter(
                  (point) => typeof point[key] === "number",
                );
                if (valid.length < 2) return null;
                const path = valid
                  .map((point, index) => {
                    const x = 30 + (index / (valid.length - 1)) * 354;
                    const y = 130 - ((point[key] as number) / 100) * 118;
                    return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(
                      1,
                    )}`;
                  })
                  .join(" ");
                return (
                  <path
                    key={key}
                    d={path}
                    fill="none"
                    stroke={key === "cpu" ? "#4a86d8" : "#8b7fd4"}
                    strokeWidth="1.65"
                    strokeLinejoin="round"
                  />
                );
              })}
            </svg>
            {!trend.length && !trendLoading ? (
              <div className="py-7 text-center text-xs text-muted-foreground">
                暂无采样数据
              </div>
            ) : null}
          </section>

          <section className={cn(PANEL_CLASS, "flex-none")}>
            <div className={PANEL_HEAD_CLASS}>
              <h2 className={PANEL_TITLE_CLASS}>地域资源分布</h2>
              <span className={PANEL_SUB_CLASS}>vCPU / 在线</span>
            </div>
            <div className="flex flex-none flex-col gap-[9px] px-4 pt-0 pb-3.5">
              {grouped.map((group) => {
                const cores = group.items.reduce(
                  (sum, item) => sum + item.cores,
                  0,
                );
                const share = summary.totalCores
                  ? (cores / summary.totalCores) * 100
                  : 0;
                const onlineCount = group.items.filter(
                  (item) => item.health !== "offline",
                ).length;
                return (
                  <div
                    key={group.region.id}
                    className="grid grid-cols-[96px_minmax(0,1fr)_42px] items-center gap-2 text-xs text-[#8a94a3] max-[1280px]:grid-cols-[84px_minmax(0,1fr)_38px]"
                  >
                    <span className="flex min-w-0 items-center gap-[5px] truncate text-[#768293] [&_i]:text-xs [&_i]:text-[#b0b8c4] [&_i]:not-italic">
                      {group.region.name}
                      <i>{cores}c</i>
                    </span>
                    <div className="h-[5px] overflow-hidden rounded-[4px] bg-[#f1f3f6] [&>span]:block [&>span]:h-full [&>span]:rounded-[4px] [&>span]:bg-[linear-gradient(90deg,#a8d5c4,#31b18c)] [&>span]:transition-[width] [&>span]:duration-300 [&>span]:ease-in-out">
                      <span style={{ width: `${share}%` }} />
                    </div>
                    <span className="text-right [font-family:var(--sc-mono)] text-xs text-[#9099a7]">
                      {onlineCount}/{group.items.length}
                    </span>
                  </div>
                );
              })}
              {!grouped.length ? (
                <div className={EMPTY_CLASS}>暂无地域资源</div>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      <div className="grid flex-none grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-3.5 max-[1280px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] max-[1280px]:gap-3 max-[1000px]:grid-cols-1">
        <section className={PANEL_CLASS}>
          <div className={PANEL_HEAD_CLASS}>
            <div className="flex min-w-0 items-center gap-[7px]">
              <h2 className={PANEL_TITLE_CLASS}>需要关注的节点</h2>
              <span className="rounded-[5px] bg-[#fdefef] px-1.5 py-0.5 text-xs font-semibold text-[#c64756]">
                {attention.length}
              </span>
            </div>
          </div>
          <div className="overflow-x-auto pb-[3px]">
            <table className="w-full min-w-[560px] border-collapse text-left text-[13px] [&_td]:h-8 [&_td]:border-b [&_td]:border-b-[#f3f4f7] [&_td]:px-2.5 [&_td]:text-[#7c8696] [&_td:first-child]:pl-4 [&_th]:h-7 [&_th]:border-t [&_th]:border-b [&_th]:border-t-[#f2f3f5] [&_th]:border-b-[#f0f2f5] [&_th]:bg-[#fafbfc] [&_th]:px-2.5 [&_th]:text-xs [&_th]:font-normal [&_th]:text-[#a0a8b5] [&_th:first-child]:pl-4 [&_tr:last-child_td]:border-b-0">
              <thead>
                <tr>
                  <th>节点</th>
                  <th>地址 / 地域</th>
                  <th>CPU</th>
                  <th>内存</th>
                  <th>关注原因</th>
                </tr>
              </thead>
              <tbody>
                {attention.map((node) => (
                  <tr key={node.id}>
                    <td>
                      <button
                        type="button"
                        className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 [font-family:var(--sc-mono)] text-[13px] text-[#4e5a6e] hover:text-[var(--sc-accent)]"
                        onClick={() => setActiveNode(node)}
                      >
                        <i
                          className="h-1 w-1 rounded-full bg-[#e6862a] data-[health=critical]:bg-[#df5665]"
                          data-health={node.health}
                        />
                        {node.name}
                      </button>
                    </td>
                    <td>
                      <strong className="text-[13px] font-medium text-[#657083]">
                        {node.regionName}
                      </strong>
                      <div className="mt-px [font-family:var(--sc-mono)] text-xs text-[#adb4bf]">
                        {node.ip}
                      </div>
                    </td>
                    <td>
                      <span className={METRIC_NUMBER_CLASS}>
                        {node.cpu === null ? "—" : `${node.cpu.toFixed(1)}%`}
                      </span>
                    </td>
                    <td>
                      <span className={METRIC_NUMBER_CLASS}>
                        {node.mem === null ? "—" : `${node.mem.toFixed(1)}%`}
                      </span>
                    </td>
                    <td>
                      <span
                        className="rounded-[4px] bg-[#fdf3e8] px-[5px] py-0.5 text-xs whitespace-nowrap text-[#c56a12] data-[health=critical]:bg-[#fdefef] data-[health=critical]:text-[#c64756]"
                        data-health={node.health}
                      >
                        {node.reason}
                      </span>
                    </td>
                  </tr>
                ))}
                {!attention.length ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="!h-[84px] text-center !text-[#a2abb9]"
                    >
                      当前地域无关注 / 异常节点
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className={PANEL_CLASS}>
          <div className={PANEL_HEAD_CLASS}>
            <h2 className={PANEL_TITLE_CLASS}>监控事件</h2>
            <span className="rounded-[5px] bg-[#f5f6f8] px-1.5 py-[3px] text-xs font-medium text-[#7a8290]">
              最近采样
            </span>
          </div>
          <div className="flex flex-1 flex-col px-4 pt-0 pb-3">
            {attention.slice(0, 4).map((node) => (
              <div
                key={node.id}
                className="relative flex gap-2.5 pb-[11px] before:absolute before:top-[13px] before:bottom-0.5 before:left-1 before:border-l before:border-l-[#eceff3] before:content-[''] last:pb-0 last:before:hidden"
              >
                <i
                  className="mt-1 h-[9px] w-[9px] shrink-0 rounded-full border-2 border-white bg-[#e6862a] shadow-[0_0_0_1px_#f3d7b4] data-[health=critical]:bg-[#df5665] data-[health=critical]:shadow-[0_0_0_1px_#f1d6d9]"
                  data-health={node.health}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-[5px] text-[13px] text-[#747f90]">
                    <span>{node.reason}</span>
                    <span className="[font-family:var(--sc-mono)] text-xs whitespace-nowrap text-[#a7afbb]">
                      {sampledAt
                        ? formatServerClock(sampledAt * 1000, timeZone, true)
                        : "—"}
                    </span>
                  </div>
                  <div className="mt-px [font-family:var(--sc-mono)] text-xs text-[#a4acb8]">
                    {node.name} · CPU {node.cpu?.toFixed(0) ?? "—"}% / 内存{" "}
                    {node.mem?.toFixed(0) ?? "—"}%
                  </div>
                </div>
              </div>
            ))}
            {!attention.length ? (
              <div className={EMPTY_CLASS}>
                <ShieldAlert size={22} />
                <span>当前没有需要关注的事件</span>
              </div>
            ) : null}
          </div>
        </section>
      </div>

      <div className="flex flex-none flex-wrap items-center gap-2.5 px-0.5 pt-0 pb-0.5 text-xs text-[#a1a9b6]">
        <i className="h-1 w-1 rounded-full bg-[#a9b5ad]" />
        <span>
          {summary.totalCores} vCPU · {summary.total} 节点
        </span>
        <span className="text-[#d5dae2]">|</span>
        <span>
          采样覆盖 {summary.online}/{summary.total}
        </span>
        <span className="ml-auto inline-flex items-center gap-1 text-[#adb4bf] max-[760px]:ml-0 max-[760px]:w-full">
          <Cloud size={12} /> 数据来自腾讯云监控
        </span>
      </div>

      <NodeDetailDrawer
        node={drawerNode}
        onClose={() => setActiveNode(null)}
        onOpenFull={() => {
          if (!activeNode) return;
          const target = instances.find(
            (row) => `${row.region}:${row.instance_id}` === activeNode.id,
          );
          if (target) onSelectNode(target);
          setActiveNode(null);
        }}
      />
    </div>
  );
}
