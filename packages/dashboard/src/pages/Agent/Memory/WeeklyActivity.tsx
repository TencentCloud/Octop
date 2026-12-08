import SectionIcon from "./shared/SectionIcon";
import { ChartNoAxesColumn, TrendingUp } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Empty, Skeleton } from "@/ui";
import { useTranslation } from "react-i18next";
import type { StatsGrowthBucket } from "../../../api/modules/memoryDashboard";
import { memoryWeeklyStyles as styles } from "./memoryWeeklyStyles";

type Metric = "turns" | "atoms";
function ceiling(max: number) {
  if (max <= 1) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return step * ([1, 2, 5, 10].find((scale) => scale * step >= max) ?? 10);
}

export default function WeeklyActivity({
  series,
  loading,
}: {
  series: StatsGrowthBucket[];
  loading: boolean;
}) {
  const { t, i18n } = useTranslation();
  const zh = i18n.language?.startsWith("zh") ?? true;
  const [selection, setSelection] = useState<string>();
  const selectedIndex = series.findIndex((day) => day.date === selection);
  const selected = selectedIndex < 0 ? series.length - 1 : selectedIndex;
  const day = series[selected];
  const unit = (metric: Metric) =>
    metric === "turns" ? (zh ? "轮" : "turns") : zh ? "条" : "memories";
  const valueText = (n: number | undefined) =>
    n !== undefined && Number.isFinite(n)
      ? n.toLocaleString(i18n.language)
      : "—";
  function selectAtPoint(clientX: number, plot: HTMLElement) {
    const bounds = plot.getBoundingClientRect();
    if (!bounds.width || !series.length) return;
    const index = Math.floor(
      ((clientX - bounds.left) / bounds.width) * series.length,
    );
    setSelection(series[Math.max(0, Math.min(series.length - 1, index))].date);
  }
  function chart(metric: Metric) {
    const turns = metric === "turns";
    const title = turns
      ? t("memory.overview.turnsTitle", "近 7 天对话轮次")
      : t("memory.overview.growthTitle", "近 7 天记忆增长");
    const values = series.map((d) => d[metric]);
    const known = values.filter(Number.isFinite);
    const max = ceiling(Math.max(0, ...known));
    const center = (i: number) => ((i + 0.5) / series.length) * 100;
    const y = (v: number) => 100 - (v / max) * 100;
    const points = values
      .map((v, i) =>
        Number.isFinite(v)
          ? (i === 0 || !Number.isFinite(values[i - 1]) ? "M" : "L") +
            center(i) +
            " " +
            y(v)
          : "",
      )
      .join(" ");
    return (
      <figure key={metric} data-metric={metric} className={styles.lane}>
        <figcaption>
          <h3>
            {turns ? (
              <SectionIcon icon={ChartNoAxesColumn} />
            ) : (
              <SectionIcon icon={TrendingUp} />
            )}
            {title}
          </h3>
          {known.length > 0 && (
            <span>
              {zh ? "合计" : "Total"}{" "}
              <b>
                {known.length === values.length
                  ? valueText(known.reduce((a, b) => a + b, 0))
                  : "—"}
              </b>{" "}
              {unit(metric)}
            </span>
          )}
        </figcaption>
        {loading ? (
          <Skeleton active title={false} paragraph={{ rows: 2 }} />
        ) : known.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              turns
                ? t("memory.overview.turnsEmpty", "近 7 天暂无对话轮次")
                : t("memory.overview.growthEmpty", "近 7 天暂无新增")
            }
          />
        ) : (
          <div className={styles.scale} aria-hidden="true">
            <div className={styles.axis}>
              <span>
                {max.toLocaleString(i18n.language, { notation: "compact" })}
              </span>
              <span>0</span>
            </div>
            <div
              className={styles.plot}
              onPointerMove={(e) => {
                if (e.pointerType !== "mouse") return;
                selectAtPoint(e.clientX, e.currentTarget);
              }}
              onClick={(e) => {
                selectAtPoint(e.clientX, e.currentTarget);
              }}
            >
              <div
                className={styles.guide}
                style={{ left: center(selected) + "%" }}
              />
              {!turns && (
                <svg
                  className={styles.line}
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  <path d={points} vectorEffect="non-scaling-stroke" />
                </svg>
              )}
              {values.map(
                (v, i) =>
                  Number.isFinite(v) &&
                  (turns ? (
                    <i
                      key={series[i].date}
                      className={styles.bar}
                      data-selected={i === selected}
                      style={{
                        left: center(i) + "%",
                        height: 100 - y(v) + "%",
                      }}
                    />
                  ) : (
                    <i
                      key={series[i].date}
                      className={styles.dot}
                      data-selected={i === selected}
                      style={{ left: center(i) + "%", top: y(v) + "%" }}
                    />
                  )),
              )}
            </div>
          </div>
        )}
        {day && !loading && (
          <div
            className={styles.dates}
            style={{ "--days": series.length } as CSSProperties}
            role="group"
            aria-label={title}
          >
            {series.map((d, i) => (
              <button
                key={d.date}
                type="button"
                aria-pressed={selected === i}
                aria-label={
                  d.date + " · " + valueText(d[metric]) + " " + unit(metric)
                }
                onClick={() => setSelection(d.date)}
              >
                <span>{d.date.slice(5).replace("-", "/")}</span>
              </button>
            ))}
          </div>
        )}
      </figure>
    );
  }
  return (
    <section
      className={styles.activity}
      aria-label={zh ? "近七天活动趋势" : "Seven-day activity"}
    >
      <div className={styles.charts}>
        {chart("turns")}
        {chart("atoms")}
      </div>
      {day && !loading && (
        <p className={styles.readout} aria-live="polite">
          <time dateTime={day.date}>{day.date}</time>
          <span>
            {zh ? "对话" : "Turns"} <b>{valueText(day.turns)}</b>
            {zh ? " 轮" : ""}
          </span>
          <span>
            {zh ? "新增记忆" : "New memories"} <b>{valueText(day.atoms)}</b>
            {zh ? " 条" : ""}
          </span>
          <small>UTC</small>
        </p>
      )}
    </section>
  );
}
