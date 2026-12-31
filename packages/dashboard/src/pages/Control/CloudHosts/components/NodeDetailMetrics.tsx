import { clamp } from "es-toolkit";
import { type CSSProperties } from "react";
import { Activity, Clock, Copy, HardDrive, Info, Sparkles } from "lucide-react";

import { cn } from "@octop/ui";
import { levelTone } from "../theme";
import { useNodeDetailContext } from "./nodeDetailContext";
import {
  DOT_CLASS,
  GROUPS,
  GROUP_UNIT,
  META,
  MINI_CAPTION_CLASS,
  MINI_HEAD_CLASS,
  MINI_MAIN_CLASS,
  MINI_PANEL_CLASS,
  MONO_CLASS,
  PANEL_CLASS,
  RANGE_LABEL,
  RANGE_SECONDS,
  RANGE_STEP,
  SEGMENTED_CLASS,
  SEG_ACTIVE_CLASS,
  SEG_BTN_CLASS,
  clock,
  dateTime,
  fmt,
  pct,
} from "./nodeDetailModel";
export function NodeDetailMetrics() {
  const {
    range,
    group,
    setGroup,
    hidden,
    toggleSeries,
    stats,
    plotRef,
    geometry,
    windowRows,
    setHover,
    axisFrom,
    plotSpan,
    activeKeys,
    refLine,
    axisTicks,
    xOf,
    hoverX,
    pointed,
    loading,
    status,
    rows,
    dataSpan,
    timeZone,
    hover,
    tooltipLeft,
    perCore,
    cores,
    loadTone,
    detailRows,
    observations,
    diskUsage,
    expected,
    statusTone,
    sampleEnd,
  } = useNodeDetailContext();

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_280px] items-stretch gap-3.5 max-xl:grid-cols-[minmax(0,1fr)_250px] max-xl:gap-3 max-[1100px]:grid-cols-[minmax(0,1fr)_235px] max-[780px]:grid-cols-[minmax(0,1fr)]">
        <section className={cn(PANEL_CLASS, "flex flex-col")}>
          <div className="flex items-start justify-between gap-3 px-4.25 pt-3.5 pb-2.25">
            <div>
              <h2 className="m-0 flex items-center gap-1.75 text-[13px] font-[650]">
                性能趋势
              </h2>
              <p className="mt-1 mb-0 text-[11px] text-[#727b8b]">
                {RANGE_LABEL[range]} · 每 {RANGE_STEP[range]} 秒采样
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className={SEGMENTED_CLASS}>
                {(
                  [
                    ["overview", "概览"],
                    ["load", "负载"],
                    ["network", "网络"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={cn(
                      SEG_BTN_CLASS,
                      group === key && SEG_ACTIVE_CLASS,
                    )}
                    onClick={() => setGroup(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex min-h-7 flex-wrap items-center gap-3.5 px-4.25 pt-0 pb-1.5">
            {GROUPS[group].map((key) => {
              const isHidden = hidden.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={cn(
                    "flex cursor-pointer items-center gap-1.25 border-0 bg-transparent px-0 py-px text-[11px] text-[#667387] [&_strong]:ml-0.5 [&_strong]:font-[ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-[11px] [&_strong]:font-medium [&_strong]:text-[#566375]",
                    isHidden && "opacity-43 [&_strong]:line-through",
                  )}
                  onClick={() => toggleSeries(key)}
                  style={{ "--series-color": META[key].color } as CSSProperties}
                >
                  <i
                    className={cn(
                      "block h-0.5 w-3.5 rounded-[2px] [background:var(--series-color)]",
                      isHidden && "bg-[#a5adbb]!",
                    )}
                  />
                  {META[key].label}
                  <strong>
                    {META[key].unit
                      ? `${fmt(stats[key].latest, key === "load" ? 2 : 1)} ${META[key].unit}`
                      : fmt(stats[key].latest, 2)}
                  </strong>
                </button>
              );
            })}
          </div>

          <div className="flex justify-between gap-2 px-4.5 text-[11px] text-[#727b8b]">
            <span>{GROUP_UNIT[group]}</span>
          </div>

          <div className="mx-3 my-0 flex min-w-0 min-h-75 flex-1 touch-pan-y flex-col">
            <div className="relative min-h-55 flex-1" ref={plotRef}>
              <svg
                className="block h-full w-full overflow-visible"
                viewBox={`0 0 ${geometry.width} ${geometry.height}`}
                preserveAspectRatio="none"
                role="img"
                aria-label="性能趋势"
                onPointerMove={(event) => {
                  if (!windowRows.length) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const x =
                    ((event.clientX - rect.left) /
                      (rect.width || geometry.width)) *
                    geometry.width;
                  if (x < geometry.left || x > geometry.right) {
                    setHover(null);
                    return;
                  }
                  const ratio =
                    (x - geometry.left) / (geometry.right - geometry.left);
                  const stamp = axisFrom + ratio * plotSpan;
                  let nearest = 0;
                  let best = Number.POSITIVE_INFINITY;
                  windowRows.forEach((row, index) => {
                    const distance = Math.abs(row.t - stamp);
                    if (distance < best) {
                      best = distance;
                      nearest = index;
                    }
                  });
                  setHover(nearest);
                }}
                onPointerLeave={() => setHover(null)}
              >
                <defs>
                  {activeKeys.map((key) => (
                    <linearGradient
                      key={key}
                      id={`detail-fill-${key}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop stopColor={META[key].color} stopOpacity="0.12" />
                      <stop
                        offset="1"
                        stopColor={META[key].color}
                        stopOpacity="0"
                      />
                    </linearGradient>
                  ))}
                </defs>

                {[0, 25, 50, 75, 100].map((step) => {
                  const value = (geometry.ceiling * step) / 100;
                  const y =
                    geometry.bottom -
                    (value / geometry.ceiling) *
                      (geometry.bottom - geometry.top);
                  return (
                    <g key={step}>
                      <line
                        x1={geometry.left}
                        y1={y}
                        x2={geometry.right}
                        y2={y}
                        stroke="#edf0f4"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={geometry.left - 10}
                        y={y + 4}
                        textAnchor="end"
                        fill="#727b8b"
                        fontSize="11"
                      >
                        {group === "overview"
                          ? Math.round(value)
                          : value < 1
                            ? value.toFixed(2)
                            : value.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {refLine ? (
                  <g>
                    <line
                      x1={geometry.left}
                      y1={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top)
                      }
                      x2={geometry.right}
                      y2={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top)
                      }
                      stroke="#d99179"
                      strokeOpacity="0.65"
                      strokeDasharray="5 4"
                    />
                    <rect
                      x={geometry.right - refLine.width}
                      y={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top) -
                        16
                      }
                      width={refLine.width}
                      height="15"
                      fill="#fff"
                      opacity="0.9"
                    />
                    <text
                      x={geometry.right}
                      y={
                        geometry.bottom -
                        (refLine.value / geometry.ceiling) *
                          (geometry.bottom - geometry.top) -
                        5
                      }
                      textAnchor="end"
                      fill="#b77b66"
                      fontSize="11"
                    >
                      {refLine.label}
                    </text>
                  </g>
                ) : null}

                {axisTicks.map((tick) => {
                  if (!tick.major || tick.anchor !== "middle") return null;
                  const x = xOf(tick.t);
                  return (
                    <line
                      key={`grid-${tick.t}`}
                      x1={x}
                      y1={geometry.top}
                      x2={x}
                      y2={geometry.bottom}
                      stroke="#f3f5f8"
                    />
                  );
                })}

                {[...activeKeys].reverse().map((key) => {
                  const valid = windowRows.filter(
                    (row) => typeof row[key] === "number",
                  );
                  if (!valid.length) return null;
                  const path = valid
                    .map((row, index) => {
                      const x = xOf(row.t);
                      const y =
                        geometry.bottom -
                        ((row[key] as number) / geometry.ceiling) *
                          (geometry.bottom - geometry.top);
                      return `${index ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
                    })
                    .join(" ");
                  const lastRow = valid[valid.length - 1];
                  const last = lastRow[key] as number;
                  const lastX = xOf(lastRow.t);
                  const lastY =
                    geometry.bottom -
                    (last / geometry.ceiling) *
                      (geometry.bottom - geometry.top);
                  return (
                    <g key={key}>
                      {valid.length > 1 ? (
                        <path
                          d={`${path} L${lastX.toFixed(2)} ${
                            geometry.bottom
                          } L${xOf(valid[0].t).toFixed(2)} ${geometry.bottom}Z`}
                          fill={`url(#detail-fill-${key})`}
                        />
                      ) : null}
                      <path
                        d={path}
                        fill="none"
                        stroke={META[key].color}
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      <circle
                        cx={lastX}
                        cy={lastY}
                        r="3"
                        fill={META[key].color}
                        stroke="#fff"
                        strokeWidth="1.5"
                      />
                    </g>
                  );
                })}

                {hoverX !== null && pointed ? (
                  <g>
                    <line
                      x1={hoverX}
                      y1={geometry.top}
                      x2={hoverX}
                      y2={geometry.bottom}
                      stroke="#b7c1ce"
                      strokeDasharray="3 3"
                    />
                    {activeKeys.map((key) => {
                      const value = pointed[key];
                      if (typeof value !== "number") return null;
                      return (
                        <circle
                          key={key}
                          cx={hoverX}
                          cy={
                            geometry.bottom -
                            (value / geometry.ceiling) *
                              (geometry.bottom - geometry.top)
                          }
                          r="3.5"
                          fill={META[key].color}
                          stroke="#fff"
                          strokeWidth="1.7"
                        />
                      );
                    })}
                  </g>
                ) : null}
              </svg>

              {!windowRows.length && !loading ? (
                <div className="pointer-events-none absolute inset-[8px_16px_8px_48px] flex flex-col items-center justify-center gap-1.75 bg-[#ffffff80] text-xs text-[#727b8b] [&_small]:text-[11px] [&_svg]:text-[#a7b0be]">
                  <Activity size={24} />
                  <span>
                    {status === "offline"
                      ? "节点离线 · 暂无历史采样"
                      : `${RANGE_LABEL[range]}还没有采样点`}
                  </span>
                  <small>
                    {status === "offline"
                      ? "缺测不记为 0，配置仍可查看"
                      : "云监控还没积累到这个粒度，缺测不会画成 0"}
                  </small>
                </div>
              ) : null}

              {windowRows.length &&
              (rows.length < 2 || dataSpan < RANGE_SECONDS[range] * 0.75) ? (
                <div className="pointer-events-none absolute right-4 bottom-2.5 left-13 z-2 rounded-[6px] border border-[#e6ebf2] bg-[#f8fafce6] px-2.5 py-2 text-xs leading-normal text-[#5c6b80]">
                  {rows.length < 2
                    ? `云监控在${RANGE_LABEL[range]}里只返回了 1 个采样点（${
                        range === "1h"
                          ? clock(rows[0].t, false, timeZone)
                          : dateTime(rows[0].t, timeZone)
                      }）。至少要有两个时间点才能连成线。`
                    : `已有 ${rows.length} 个采样点，只覆盖 ${
                        dataSpan < 3600
                          ? `${Math.max(1, Math.round(dataSpan / 60))} 分钟`
                          : dataSpan < 86400
                            ? `${Math.max(1, Math.round(dataSpan / 3600))} 小时`
                            : `${Math.max(1, Math.round(dataSpan / 86400))} 天`
                      }（${
                        range === "1h"
                          ? clock(rows[0].t, false, timeZone)
                          : dateTime(rows[0].t, timeZone)
                      }–${
                        range === "1h"
                          ? clock(rows[rows.length - 1].t, false, timeZone)
                          : dateTime(rows[rows.length - 1].t, timeZone)
                      }）。更早的时段没有数据，所以还不是完整曲线。`}
                </div>
              ) : null}

              {hover !== null && pointed ? (
                <div
                  className="pointer-events-none absolute top-7.25 z-5 min-w-39.5 rounded-[7px] border border-[#e6eaf0] bg-white px-3 py-2.5 text-[11px] leading-[1.7] text-[#667387] shadow-[0_8px_24px_#15223c12]"
                  style={{ left: tooltipLeft }}
                >
                  <div className="mb-1.25 border-b border-[#f0f2f5] pb-1.5 text-[11px] text-[#727b8b]">
                    {dateTime(pointed.t, timeZone)} · 实时采样
                  </div>
                  {activeKeys.map((key) => (
                    <div
                      key={key}
                      className="flex items-center gap-1.75 [&_strong]:ml-auto [&_strong]:pl-4.25 [&_strong]:font-[ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-[11px] [&_strong]:font-semibold [&_strong]:text-[#354050]"
                    >
                      <i
                        className={cn(DOT_CLASS, "h-1.25 w-1.25")}
                        style={{ color: META[key].color }}
                      />
                      {META[key].label}
                      <strong>
                        {typeof pointed[key] === "number"
                          ? `${fmt(
                              pointed[key] as number,
                              key === "load" ? 2 : 1,
                            )} ${META[key].unit}`
                          : "—"}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            {axisTicks.length ? (
              <div className="pointer-events-none relative mx-0 mt-0 mb-2 h-9.5 flex-none border-t border-[#e6ebf2]">
                {axisTicks.map((tick) => (
                  <span
                    key={tick.t}
                    className={cn(
                      "absolute top-0 h-1.25 w-px bg-[#d7dee8]",
                      tick.major && "h-2.25! bg-[#b7c0cc]!",
                    )}
                    style={{ left: xOf(tick.t) }}
                  >
                    {tick.label ? (
                      <span
                        className="absolute top-3 text-[11px] leading-none whitespace-nowrap text-[#727b8b] data-[anchor=end]:right-0 data-[anchor=middle]:left-0 data-[anchor=middle]:-translate-x-1/2 data-[anchor=start]:left-0"
                        data-anchor={tick.anchor}
                      >
                        {tick.label}
                      </span>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <aside className={PANEL_CLASS}>
          <div className="flex items-start justify-between gap-3 px-4.25 pt-3.5 pb-2.25">
            <h2 className="m-0 flex items-center gap-1.75 text-[13px] font-[650]">
              节点信息与负载
            </h2>
            <Info size={15} />
          </div>

          <div
            className="mx-4.25 mt-0 mb-3 rounded-[7px] border border-[#edf0f5] bg-[#f8fafc] px-3 py-2.5"
            title="腾讯云监控的 1 分钟平均负载（CpuLoadavg），与 Linux load average 相同，不是 CPU 使用率。每核负载 = 该值 ÷ vCPU 数，接近 1 表示单核已经排满。"
          >
            <div className="flex justify-between text-[11px] text-[#727b8b]">
              <span>系统负载</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <strong className="font-[ui-monospace,SFMono-Regular,Consolas,monospace] text-[27px] leading-[1.1] font-medium tracking-[-1px] text-[#344355]">
                {fmt(stats.load.latest, 2)}
              </strong>
              <div className="text-right text-[11px] text-[#727b8b] [&_strong]:mb-0.5 [&_strong]:block [&_strong]:font-[ui-monospace,SFMono-Regular,Consolas,monospace] [&_strong]:text-[13px] [&_strong]:text-[#4e647b]">
                <strong>{fmt(perCore, 2)}</strong>
                <span>每核负载 / {cores} 核</span>
              </div>
            </div>
            <div className="mt-2 h-0.75 overflow-hidden rounded-[4px] bg-[#e7edf3] [&>span]:block [&>span]:h-full [&>span]:rounded-[4px] [&>span]:bg-[#4a86d8]">
              <span
                style={{
                  width: `${perCore === null ? 0 : clamp(perCore * 100, 0, 100)}%`,
                  background: loadTone.stroke,
                }}
              />
            </div>
            <div className="mt-1.5 text-[11px] leading-[1.45] text-[#727b8b]">
              {perCore === null
                ? "离线 · 无有效负载采样"
                : `腾讯云 1 分钟平均负载 · 每核 ${fmt(perCore, 2)} = ${fmt(
                    stats.load.latest,
                    2,
                  )} ÷ ${cores} 核`}
            </div>
          </div>

          <dl className="m-0 flex flex-col gap-1.75 px-4.25 pt-0 pb-3">
            {detailRows.map(([label, value]) => (
              <div
                key={label}
                className="grid grid-cols-[54px_minmax(0,1fr)] items-baseline gap-1.75 text-[11px] max-[520px]:grid-cols-[67px_minmax(0,1fr)] [&_dd]:m-0 [&_dd]:text-right [&_dd]:wrap-anywhere [&_dd]:text-[#576578] [&_dt]:text-[#727b8b]"
              >
                <dt>{label}</dt>
                <dd
                  className={
                    label === "地域" || label === "私网 IP" ? MONO_CLASS : ""
                  }
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mx-4.25 my-0 h-px bg-[#e9ecf1]" />

          <div className="flex-1 px-4.25 py-3 [&_h3]:mt-0 [&_h3]:mb-2 [&_h3]:flex [&_h3]:items-center [&_h3]:gap-1.5 [&_h3]:text-[11px] [&_h3]:font-[650] [&_h3_svg]:text-[#9ba6b6]">
            <h3>
              <Sparkles size={14} />
              监控观察
              <span className="font-normal text-[#727b8b]">· 规则计算</span>
            </h3>
            {observations.map(([title, text, color]) => (
              <div
                key={title}
                className="mt-1.75 flex items-start gap-1.75 text-[11px] leading-[1.6] text-[#727b8b] [&_strong]:font-[550] [&_strong]:text-[#566578]"
              >
                <i
                  className={cn(DOT_CLASS, "mt-1.75 h-1 w-1")}
                  style={{ color }}
                />
                <div>
                  <strong>{title}</strong>
                  <br />
                  {text}
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>

      <div className="grid grid-cols-[1.15fr_1fr_1fr] gap-3 max-xl:gap-2.5 max-[1100px]:grid-cols-2 max-[1100px]:[&>section:last-child]:col-span-full max-[1000px]:grid-cols-[1.1fr_1fr_1fr] max-[1000px]:[&>section:last-child]:col-auto max-[780px]:grid-cols-2 max-[780px]:[&>section:last-child]:col-span-full">
        <section className={MINI_PANEL_CLASS}>
          <div className={MINI_HEAD_CLASS}>
            <span>磁盘使用情况</span>
            <HardDrive size={14} />
          </div>
          <div className={MINI_MAIN_CLASS}>
            <strong>{diskUsage === null ? "—" : `${fmt(diskUsage)}%`}</strong>
            <span>
              {diskUsage === null
                ? "离线 · 无采样"
                : `剩余 ${pct(100 - diskUsage)}`}
            </span>
          </div>
          <div className="mt-2.75 h-0.75 overflow-hidden rounded-[4px] bg-[#eff1f5] [&>span]:block [&>span]:h-full [&>span]:rounded-[4px] [&>span]:bg-[#4a86d8]">
            <span
              style={{
                width: `${diskUsage === null ? 0 : Math.min(100, diskUsage)}%`,
                background: levelTone(diskUsage).stroke,
              }}
            />
          </div>
          <p className={MINI_CAPTION_CLASS}>
            {diskUsage === null ? "缺测不记为 0" : "磁盘使用率取自监控采样"}
          </p>
        </section>

        <section className={MINI_PANEL_CLASS}>
          <div className={MINI_HEAD_CLASS}>
            <span>采样与统计口径</span>
            <Clock size={14} />
          </div>
          <div className={MINI_MAIN_CLASS}>
            <strong>
              {rows.length} / {expected}
            </strong>
            <span>每 {RANGE_STEP[range]} 秒 / 点</span>
          </div>
          <p className={MINI_CAPTION_CLASS}>
            {status === "offline"
              ? "0 个有效点 · 缺测不记为 0"
              : "含首尾端点 · 聚焦不改变 KPI"}
          </p>
        </section>

        <section className={MINI_PANEL_CLASS}>
          <div className={MINI_HEAD_CLASS}>
            <span>最近采样事件</span>
            <span className="rounded-[5px] bg-[#f4f5f7] px-1.75 py-0.75 text-[11px] font-normal whitespace-nowrap text-[#727b8b]">
              实时
            </span>
          </div>
          <div className="flex items-start gap-1.75 text-[11px] leading-[1.65] text-[#727b8b] [&_p]:mt-0.5 [&_p]:mb-0 [&_p]:text-[11px] [&_strong]:text-xs [&_strong]:font-[550] [&_strong]:text-[#526077] [&_time]:mt-0.75 [&_time]:block [&_time]:text-[11px]">
            <i
              className={cn(DOT_CLASS, "mt-1.5 h-1 w-1")}
              style={{ color: statusTone.stroke }}
            />
            <div>
              <strong>
                {status === "offline"
                  ? "节点离线 · 缺少采样"
                  : status === "critical"
                    ? "当前资源高位"
                    : status === "warning"
                      ? "当前资源需关注"
                      : "节点指标正常"}
              </strong>
              <p>
                {status === "offline"
                  ? "该节点暂无监控采样。"
                  : status === "critical"
                    ? "当前 CPU / 内存 / 磁盘至少一项 ≥80%"
                    : status === "warning"
                      ? "当前有指标处于 60%–80%"
                      : "当前采样未达到 60%"}
              </p>
              <time className={MONO_CLASS}>
                {sampleEnd
                  ? `${dateTime(sampleEnd, timeZone)} · 实时采样`
                  : "—"}
              </time>
            </div>
          </div>
        </section>
      </div>

      <footer className="flex flex-wrap items-center gap-1.5 px-0 pt-px pb-0.5 text-[11px] leading-[1.8] text-[#727b8b]">
        <i className={cn(DOT_CLASS, "h-1 w-1 text-[#98a6b9]")} />
        <span>
          {range} / {rows.length} 个端点
        </span>
        <span className="ml-auto inline-flex items-center gap-1 max-[520px]:ml-0 max-[520px]:w-full">
          <Copy size={11} /> 数据来自腾讯云监控
        </span>
      </footer>
    </>
  );
}
