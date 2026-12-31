import { useMemo, useState } from "react";
import { Cloud, Cpu, Network, Server, Shield } from "lucide-react";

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
  MINI_TAG_CLASS,
  PANEL_CLASS,
  PANEL_HEAD_CLASS,
  PANEL_SUB_CLASS,
  PANEL_TITLE_CLASS,
  Ring,
  SEG_ACTIVE_CLASS,
  SEG_BTN_CLASS,
  Spark,
  type BoardInstance,
  type BoardNode,
  type BoardRegion,
  type TrendPoint,
} from "./cloudOverviewParts";
import {
  CloudAttentionAndEvents,
  CloudTrendAndRegionPanels,
  buildBoardNodes,
  computeBoardSummary,
} from "./CloudOverviewDetails";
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
  const nodes = useMemo<BoardNode[]>(
    () => buildBoardNodes(instances, clusterMetrics, regions),
    [instances, clusterMetrics, regions],
  );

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

  const summary = useMemo(() => computeBoardSummary(visible), [visible]);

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

        <CloudTrendAndRegionPanels
          trend={trend}
          trendSampled={trendSampled}
          trendTotal={trendTotal}
          trendLoading={trendLoading}
          cpuAvg={summary.cpuAvg}
          memAvg={summary.memAvg}
          grouped={grouped}
          totalCores={summary.totalCores}
        />
      </div>

      <CloudAttentionAndEvents
        attention={attention}
        sampledAt={sampledAt}
        timeZone={timeZone}
        onSelectNode={setActiveNode}
      />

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
