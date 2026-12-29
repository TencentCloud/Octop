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
import NodeDetailDrawer from "./NodeDetailDrawer";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerClock } from "@/utils/formatMessageTime";
import { WARN_MIN, levelTone, TONE } from "../theme";
import { type DrawerNode } from "./NodeDetailDrawer";

import {
  EMPTY_CLASS,
  HEALTH_COLOR,
  HEALTH_LABEL,
  KPI_CLASS,
  KPI_FOOT_CLASS,
  KPI_HEAD_CLASS,
  KPI_ICON_CLASS,
  KPI_UNIT_CLASS,
  KPI_VALUE_CLASS,
  METRIC_NUMBER_CLASS,
  MINI_TAG_CLASS,
  PANEL_CLASS,
  PANEL_HEAD_CLASS,
  PANEL_SUB_CLASS,
  PANEL_TITLE_CLASS,
  Ring,
  SEG_ACTIVE_CLASS,
  SEG_BTN_CLASS,
  Spark,
  reasonOf,
  toHealth,
  type BoardInstance,
  type BoardNode,
  type BoardRegion,
  type TrendPoint,
} from "./cloudOverviewParts";
export type { BoardInstance, BoardNode, BoardRegion, TrendPoint };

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
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [scrollbar-color:transparent_transparent] scrollbar-thin hover:[scrollbar-color:var(--muted-foreground)_transparent]">
      <div className="flex min-h-8.5 flex-none items-center gap-2.25 rounded-[7px] border border-[#dfe9f7] bg-[linear-gradient(100deg,#f4f9ff,#f8fbff_52%,#f5f8fd)] px-3 py-1.75 text-xs text-[#55708f] max-[760px]:flex-wrap max-[760px]:text-xs">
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

      <section className="grid flex-none grid-cols-4 gap-3.25 max-xl:gap-2.5 max-[760px]:grid-cols-2">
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

      <div className="grid min-h-85 flex-1 grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] items-stretch gap-3.5 max-xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] max-xl:gap-3 max-[1000px]:grid-cols-1">
        <section className={PANEL_CLASS}>
          <div className={PANEL_HEAD_CLASS}>
            <div>
              <div className="flex min-w-0 items-center gap-1.75">
                <h2 className={PANEL_TITLE_CLASS}>节点运行矩阵</h2>
                <span className="rounded-[4px] border border-[#e9ecf0] px-1.25 py-px [font-family:var(--sc-mono)] text-xs text-[#a0a8b4]">
                  {visible.length}
                </span>
              </div>
              <p className={PANEL_SUB_CLASS}>
                按地域分组 · 点击节点查看指标详情
              </p>
            </div>
            <div className="inline-flex flex-none items-center gap-px rounded-[6px] bg-[#eef0f4] p-0.75">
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

          <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-x-4.75 gap-y-3.5 overflow-y-auto px-4 pt-1 pb-3 [scrollbar-color:transparent_transparent] scrollbar-thin hover:[scrollbar-color:var(--muted-foreground)_transparent] max-xl:gap-3.25 max-xl:px-3.25 max-[1000px]:grid-cols-1">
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
                      <i className="h-1.25 w-1.25 rounded-[1px] bg-[#aab6c5]" />
                      {group.region.name}
                    </span>
                    <span className="[font-family:var(--sc-mono)] text-xs whitespace-nowrap text-[#a7aeba]">
                      {onlineCount}/{group.items.length} 在线
                      {attentionCount ? ` · ${attentionCount} 关注` : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(30px,1fr))] gap-1.25 max-[1000px]:grid-cols-6 max-[760px]:grid-cols-5">
                    {group.items.map((node) => {
                      const [bg, ink, line] = tone(node);
                      return (
                        <button
                          key={node.id}
                          type="button"
                          className="group relative flex h-7.75 min-w-0 cursor-pointer flex-col items-center justify-center rounded-[4px] border border-transparent p-0 [font-family:var(--sc-mono)] text-xs transition-[transform,box-shadow] duration-120 ease-in-out hover:z-1 hover:border-[color-mix(in_srgb,var(--foreground)_25%,transparent)] hover:shadow-[0_1px_2px_rgba(0,0,0,0.06)] data-[health=critical]:before:absolute data-[health=critical]:before:top-px data-[health=critical]:before:left-0.75 data-[health=critical]:before:text-[7px] data-[health=critical]:before:font-bold data-[health=critical]:before:content-['!'] data-[health=offline]:border-dashed! data-[health=offline]:border-[#dce0e6]! data-[health=offline]:bg-[#f1f3f6]! data-[health=offline]:text-[#a3abb8]!"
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
                          <i className="absolute top-0.75 right-0.75 h-0.75 w-0.75 rounded-full bg-current opacity-75 group-data-[health=warning]:h-1 group-data-[health=warning]:w-1 group-data-[health=warning]:rotate-45 group-data-[health=warning]:rounded-none" />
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

          <div className="flex flex-wrap items-center gap-2.75 border-t border-[#f0f2f5] px-4 py-2.5 text-xs text-[#8b94a2]">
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
                  className="inline-block h-1.75 w-1.75 rounded-[2px] border border-[#c6e6d6] bg-[#daeee4]"
                  style={{ background: color, borderColor: color }}
                />
                {label}
              </span>
            ))}
            <span className="ml-auto text-[#aab1bc] max-xl:hidden">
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
            <div className="flex gap-3.25 px-4 pt-0 pb-1.5 text-xs text-[#8590a0] [&_b]:[font-family:var(--sc-mono)] [&_b]:font-medium [&_b]:text-[#c68155] [&>span]:flex [&>span]:items-center [&>span]:gap-1">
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
              className="h-auto min-h-37 w-full flex-1 px-2.5 pt-0 pb-2.5"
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
                    return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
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
            <div className="flex flex-none flex-col gap-2.25 px-4 pt-0 pb-3.5">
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
                    className="grid grid-cols-[96px_minmax(0,1fr)_42px] items-center gap-2 text-xs text-[#8a94a3] max-xl:grid-cols-[84px_minmax(0,1fr)_38px]"
                  >
                    <span className="flex min-w-0 items-center gap-1.25 truncate text-[#768293] [&_i]:text-xs [&_i]:text-[#b0b8c4] [&_i]:not-italic">
                      {group.region.name}
                      <i>{cores}c</i>
                    </span>
                    <div className="h-1.25 overflow-hidden rounded-[4px] bg-[#f1f3f6] [&>span]:block [&>span]:h-full [&>span]:rounded-[4px] [&>span]:bg-[linear-gradient(90deg,#a8d5c4,#31b18c)] [&>span]:transition-[width] [&>span]:duration-300 [&>span]:ease-in-out">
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

      <div className="grid flex-none grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-3.5 max-xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] max-xl:gap-3 max-[1000px]:grid-cols-1">
        <section className={PANEL_CLASS}>
          <div className={PANEL_HEAD_CLASS}>
            <div className="flex min-w-0 items-center gap-1.75">
              <h2 className={PANEL_TITLE_CLASS}>需要关注的节点</h2>
              <span className="rounded-[5px] bg-[#fdefef] px-1.5 py-0.5 text-xs font-semibold text-[#c64756]">
                {attention.length}
              </span>
            </div>
          </div>
          <div className="overflow-x-auto pb-0.75">
            <table className="w-full min-w-140 border-collapse text-left text-[13px] [&_td]:h-8 [&_td]:border-b [&_td]:border-b-[#f3f4f7] [&_td]:px-2.5 [&_td]:text-[#7c8696] [&_td:first-child]:pl-4 [&_th]:h-7 [&_th]:border-t [&_th]:border-b [&_th]:border-t-[#f2f3f5] [&_th]:border-b-[#f0f2f5] [&_th]:bg-[#fafbfc] [&_th]:px-2.5 [&_th]:text-xs [&_th]:font-normal [&_th]:text-[#a0a8b5] [&_th:first-child]:pl-4 [&_tr:last-child_td]:border-b-0">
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
                        className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 [font-family:var(--sc-mono)] text-[13px] text-[#4e5a6e] hover:text-(--sc-accent)"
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
                        className="rounded-[4px] bg-[#fdf3e8] px-1.25 py-0.5 text-xs whitespace-nowrap text-[#c56a12] data-[health=critical]:bg-[#fdefef] data-[health=critical]:text-[#c64756]"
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
                      className="h-21! text-center text-[#a2abb9]!"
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
            <span className="rounded-[5px] bg-[#f5f6f8] px-1.5 py-0.75 text-xs font-medium text-[#7a8290]">
              最近采样
            </span>
          </div>
          <div className="flex flex-1 flex-col px-4 pt-0 pb-3">
            {attention.slice(0, 4).map((node) => (
              <div
                key={node.id}
                className="relative flex gap-2.5 pb-2.75 before:absolute before:top-3.25 before:bottom-0.5 before:left-1 before:border-l before:border-l-[#eceff3] before:content-[''] last:pb-0 last:before:hidden"
              >
                <i
                  className="mt-1 h-2.25 w-2.25 shrink-0 rounded-full border-2 border-white bg-[#e6862a] shadow-[0_0_0_1px_#f3d7b4] data-[health=critical]:bg-[#df5665] data-[health=critical]:shadow-[0_0_0_1px_#f1d6d9]"
                  data-health={node.health}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-1.25 text-[13px] text-[#747f90]">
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
