import {
  ArrowLeft,
  Check,
  Copy,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Server,
  Shield,
} from "lucide-react";

import { cn } from "@octop/ui";
import { useNodeDetailContext } from "./nodeDetailContext";
import {
  DOT_CLASS,
  DetailRange,
  IP_COPY_CLASS,
  KPI_CARD_CLASS,
  KPI_HEAD_CLASS,
  KPI_STAT_ROW_CLASS,
  KPI_UPDATE_CLASS,
  KPI_UPDATE_DOT_CLASS,
  META,
  META_SEP_CLASS,
  MONO_CLASS,
  RANGE_STEP,
  RESOURCE_BODY_CLASS,
  SEGMENTED_CLASS,
  SEG_ACTIVE_CLASS,
  SEG_BTN_CLASS,
  SPEC_CHIP_CLASS,
  SUMMARY_DIVIDER_CLASS,
  clock,
  fmt,
  pct,
} from "./nodeDetailModel";

export function NodeDetailHero() {
  const {
    onBack,
    instance,
    statusTone,
    statusText,
    copyText,
    privateIp,
    copied,
    cityOf,
    zoneNo,
    cores,
    status,
    loading,
    refreshing,
    range,
    onRangeChange,
    sampleEnd,
    timeZone,
    ringBlock,
    peakMeanTitle,
    peakMeanLabel,
    stats,
    diskUsage,
    series,
    sparkPoints,
    networkCeiling,
  } = useNodeDetailContext();

  return (
    <>
      <section>
        <div className="mb-2.25 flex items-center justify-between gap-3.75">
          <div className="flex items-center gap-2 text-[11px] text-[#727b8b]">
            <span>云服务器</span>
            <span className="text-[#bac1cc]">/</span>
            <span>节点监控</span>
          </div>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1.25 border-0 bg-transparent p-0 text-[11px] whitespace-nowrap text-[#727b8b] hover:text-[#e85d75]"
            onClick={onBack}
          >
            <ArrowLeft size={13} />
            返回节点总览
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 max-[520px]:flex-col max-[520px]:items-start max-[520px]:gap-2.75">
          <div>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[#e9ecf1] bg-white text-[#9ba5b6] max-[520px]:h-7.25 max-[520px]:w-7.25 max-[520px]:rounded-[7px]">
                <Server size={20} />
              </span>
              <h1 className="m-0 text-[20px] leading-normal font-[670] tracking-[-0.55px] wrap-anywhere max-[520px]:text-[17px] max-[520px]:tracking-[-0.4px]">
                {instance.name}
              </h1>
              <span
                className="inline-flex items-center gap-1.25 rounded-[5px] px-1.75 py-0.75 text-[11px] leading-[1.55] whitespace-nowrap data-[tone=alert]:bg-[#fdefef] data-[tone=alert]:text-[#c64756] data-[tone=good]:bg-[#eaf8f1] data-[tone=good]:text-[#138c6b] data-[tone=normal]:bg-[#e9f1fb] data-[tone=normal]:text-[#2f6fb5] data-[tone=offline]:bg-[#f0f2f5] data-[tone=offline]:text-[#727b8b] data-[tone=warn]:bg-[#fdf3e8] data-[tone=warn]:text-[#c56a12]"
                data-tone={statusTone.key}
              >
                <i className={DOT_CLASS} />
                {statusText}
              </span>
            </div>
            <div className="mt-1.5 flex flex-col items-start gap-1 text-[11px] text-[#727b8b] max-[520px]:gap-x-1.75 max-[520px]:gap-y-1.25 max-[520px]:leading-[1.9]">
              <div className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 leading-[1.6]">
                <button
                  type="button"
                  className={IP_COPY_CLASS}
                  onClick={() => void copyText(privateIp, "ip")}
                  title={`复制私网 IP ${privateIp || "—"}`}
                >
                  <span>{privateIp || "—"}</span>
                  {copied === "ip" ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <span className={META_SEP_CLASS}>·</span>
                <button
                  type="button"
                  className={IP_COPY_CLASS}
                  onClick={() => void copyText(instance.instance_id, "id")}
                  title={`复制实例 ID ${instance.instance_id}`}
                >
                  <span>{instance.instance_id}</span>
                  {copied === "id" ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
              <div className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 leading-[1.6]">
                <span>
                  {cityOf}
                  {zoneNo ? ` · 可用区 ${zoneNo}` : ""}
                </span>
                {instance.os_name ? (
                  <>
                    <span className={META_SEP_CLASS}>·</span>
                    <span className="min-w-0 leading-normal wrap-anywhere">
                      {instance.os_name}
                    </span>
                  </>
                ) : null}
                <span className={SPEC_CHIP_CLASS}>{cores} vCPU</span>
                <span className={SPEC_CHIP_CLASS}>
                  {instance.memory_gb} GiB
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.25 max-[520px]:w-full max-[520px]:justify-between">
            <span
              className="flex items-center gap-1.25 text-[11px] whitespace-nowrap text-[#149b76] data-[paused=true]:text-[#727b8b]"
              data-paused={status === "offline" ? "true" : "false"}
            >
              <i className={DOT_CLASS} />
              {status === "offline"
                ? "离线 · 无采样"
                : loading
                  ? "采集中"
                  : refreshing
                    ? "刷新中"
                    : "实时采样"}
            </span>
            <div className={SEGMENTED_CLASS}>
              {(["1h", "24h", "7d"] as DetailRange[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={cn(
                    SEG_BTN_CLASS,
                    key === range && SEG_ACTIVE_CLASS,
                  )}
                  onClick={() => onRangeChange(key)}
                >
                  {key === "1h" ? "近 1h" : key === "24h" ? "近 24h" : "近 7d"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div
        className="flex min-h-9.25 items-center gap-2.25 rounded-[7px] border border-[#dfe9f7] bg-[#f2f7fd] px-2.75 py-2 text-[11px] text-[#55708f] data-[tone=alert]:border-[#f5dfe2] data-[tone=alert]:bg-[#fff1f2] data-[tone=alert]:text-[#b4636e] data-[tone=good]:border-[#d9efe5] data-[tone=good]:bg-[#f0faf6] data-[tone=good]:text-[#3f7f6b] data-[tone=offline]:border-[#e3e7ef] data-[tone=offline]:bg-[#eef1f5] data-[tone=offline]:text-[#727b8b] data-[tone=warn]:border-[#f3e0c8] data-[tone=warn]:bg-[#fff8f0] data-[tone=warn]:text-[#a56a28] max-[780px]:flex-wrap [&_strong]:text-[11px] [&_strong]:font-semibold [&_strong]:whitespace-nowrap [&_strong]:text-[#2f6fb5] data-[tone=alert]:[&_strong]:text-[#c64756] data-[tone=good]:[&_strong]:text-[#138c6b] data-[tone=offline]:[&_strong]:text-[#727b8b] data-[tone=warn]:[&_strong]:text-[#c56a12] [&_svg]:text-[#6f9ad0] data-[tone=alert]:[&_svg]:text-[#d97b86] data-[tone=good]:[&_svg]:text-[#5cae93] data-[tone=offline]:[&_svg]:text-[#a0aabb] data-[tone=warn]:[&_svg]:text-[#e6862a]"
        data-tone={statusTone.key}
      >
        <Shield size={15} />
        <strong>
          {status === "offline"
            ? "节点离线"
            : status === "critical"
              ? "有指标处于高位"
              : status === "warning"
                ? "有指标需关注"
                : "运行稳定"}
        </strong>
        <span className={SUMMARY_DIVIDER_CLASS}>/</span>
        <span>
          {status === "offline"
            ? "缺测不计为 0 · 配置仍可查看"
            : status === "critical"
              ? "当前资源 ≥80% · 查看监控观察"
              : status === "warning"
                ? "当前资源处于 60%–80% · 建议持续观察"
                : "当前资源处于正常区间"}
        </span>
        <span className={SUMMARY_DIVIDER_CLASS}>·</span>
        <span>每 {RANGE_STEP[range]} 秒采样</span>
        <span className="ml-auto whitespace-nowrap">
          采样{" "}
          <span className={MONO_CLASS}>
            {sampleEnd ? clock(sampleEnd, true, timeZone) : "—"}
          </span>
        </span>
        <span className={SUMMARY_DIVIDER_CLASS}>·</span>
        <span
          className="text-[11px] whitespace-nowrap text-[#8ba6c2]"
          title="腾讯云监控数据通常延迟 1~2 分钟；页面每 30 秒自动刷新"
        >
          {refreshing
            ? "正在拉取最新点…"
            : "云监控延迟 1~2 分钟 · 30s 自动刷新"}
        </span>
      </div>

      <section className="grid grid-cols-4 gap-3 max-xl:gap-2.5 max-[780px]:grid-cols-2">
        <article className={KPI_CARD_CLASS}>
          <div className={cn(KPI_HEAD_CLASS, "mb-2.5")}>
            <span>CPU 使用率</span>
            <Cpu size={15} />
          </div>
          <div className={RESOURCE_BODY_CLASS}>
            {ringBlock(
              "cpu",
              status === "offline"
                ? `配置 ${cores} vCPU · 无采样`
                : `${cores} vCPU · 当前占用`,
            )}
          </div>
          <div className={KPI_STAT_ROW_CLASS}>
            <span title={peakMeanTitle}>
              {peakMeanLabel}{" "}
              <strong className={MONO_CLASS}>{pct(stats.cpu.avg)}</strong>
            </span>
            <span>
              峰值 <strong className={MONO_CLASS}>{pct(stats.cpu.peak)}</strong>
            </span>
          </div>
          <div className={KPI_UPDATE_CLASS}>
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>

        <article className={KPI_CARD_CLASS}>
          <div className={cn(KPI_HEAD_CLASS, "mb-2.5")}>
            <span>内存使用率</span>
            <MemoryStick size={15} />
          </div>
          <div className={RESOURCE_BODY_CLASS}>
            {ringBlock(
              "mem",
              stats.mem.latest === null
                ? `— / ${instance.memory_gb} GiB 配置`
                : `${fmt((instance.memory_gb * stats.mem.latest) / 100)} / ${
                    instance.memory_gb
                  } GiB`,
            )}
          </div>
          <div className={KPI_STAT_ROW_CLASS}>
            <span>
              区间均值{" "}
              <strong className={MONO_CLASS}>{pct(stats.mem.avg)}</strong>
            </span>
            <span>
              峰值 <strong className={MONO_CLASS}>{pct(stats.mem.peak)}</strong>
            </span>
          </div>
          <div className={KPI_UPDATE_CLASS}>
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>

        <article className={KPI_CARD_CLASS}>
          <div className={cn(KPI_HEAD_CLASS, "mb-2.5")}>
            <span>磁盘使用率</span>
            <HardDrive size={15} />
          </div>
          <div className={RESOURCE_BODY_CLASS}>
            {ringBlock(
              "disk_usage",
              diskUsage === null ? "暂无磁盘采样" : `已用 ${pct(diskUsage)}`,
            )}
          </div>
          <div className={KPI_STAT_ROW_CLASS}>
            <span
              title={
                range === "1h"
                  ? "每个点是所有磁盘中的最大使用率，再对有效点求平均"
                  : peakMeanTitle
              }
            >
              {peakMeanLabel}{" "}
              <strong className={MONO_CLASS}>
                {pct(stats.disk_usage.avg)}
              </strong>
            </span>
            <span>
              峰值{" "}
              <strong className={MONO_CLASS}>
                {pct(stats.disk_usage.peak)}
              </strong>
            </span>
          </div>
          <div className={KPI_UPDATE_CLASS}>
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>

        <article className={KPI_CARD_CLASS}>
          <div className={KPI_HEAD_CLASS}>
            <span>网络吞吐</span>
            <Network size={15} />
          </div>
          <div className="mt-1.25 grid grid-cols-2 items-baseline gap-1.75 [&>div+div_.net-num]:text-[#4f9580]">
            <div>
              <span
                className={cn(
                  "net-num text-[26px] leading-[1.15] font-[550] tracking-[-1px] text-[#3c7696] max-xl:text-2xl max-[1100px]:text-[22px] max-[520px]:text-[23px]",
                  MONO_CLASS,
                )}
              >
                {fmt(stats.net_in.latest)}
              </span>
              <div className="mt-0.75 text-[11px] text-[#727b8b]">
                ↓ 下行{" "}
                <span className="ml-0 text-[11px] tracking-normal text-[#7e899a]">
                  Mbps
                </span>
              </div>
            </div>
            <div>
              <span
                className={cn(
                  "net-num text-[26px] leading-[1.15] font-[550] tracking-[-1px] text-[#3c7696] max-xl:text-2xl max-[1100px]:text-[22px] max-[520px]:text-[23px]",
                  MONO_CLASS,
                )}
              >
                {fmt(stats.net_out.latest)}
              </span>
              <div className="mt-0.75 text-[11px] text-[#727b8b]">
                ↑ 上行{" "}
                <span className="ml-0 text-[11px] tracking-normal text-[#7e899a]">
                  Mbps
                </span>
              </div>
            </div>
          </div>
          <svg
            className="mt-2.5 h-7 w-full"
            viewBox="0 0 220 30"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {series.net_in && series.net_in.length > 1 ? (
              <path
                d={`${sparkPoints("net_in", networkCeiling)} L220 30 L0 30Z`}
                fill={META.net_in.color}
                opacity="0.055"
              />
            ) : null}
            {series.net_in?.length ? (
              <path
                d={sparkPoints("net_in", networkCeiling)}
                fill="none"
                stroke={META.net_in.color}
                strokeWidth="1.65"
              />
            ) : null}
            {series.net_out && series.net_out.length > 1 ? (
              <path
                d={`${sparkPoints("net_out", networkCeiling)} L220 30 L0 30Z`}
                fill={META.net_out.color}
                opacity="0.055"
              />
            ) : null}
            {series.net_out?.length ? (
              <path
                d={sparkPoints("net_out", networkCeiling)}
                fill="none"
                stroke={META.net_out.color}
                strokeWidth="1.65"
              />
            ) : null}
          </svg>
          <div className="mt-auto flex justify-between gap-1.5 pt-1.75 text-[11px] text-[#727b8b] max-[520px]:text-[11px] [&_strong]:ml-0.5 [&_strong]:font-medium [&_strong]:text-[#5e6a7d]">
            <span>
              下行峰值{" "}
              <strong className={MONO_CLASS}>{fmt(stats.net_in.peak)}</strong>
            </span>
            <span>
              上行峰值{" "}
              <strong className={MONO_CLASS}>{fmt(stats.net_out.peak)}</strong>
            </span>
          </div>
          <div className="mt-0.75 flex items-center gap-1 text-[11px] leading-[1.3] text-[#727b8b] max-[520px]:text-[11px]">
            <i className={KPI_UPDATE_DOT_CLASS} />
            {sampleEnd
              ? `最新采样 ${clock(sampleEnd, true, timeZone)}`
              : "暂无采样"}
          </div>
        </article>
      </section>
    </>
  );
}
