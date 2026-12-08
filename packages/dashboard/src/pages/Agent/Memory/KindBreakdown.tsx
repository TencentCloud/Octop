import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import {
  memoryDashboardApi,
  type StatsAtomKindsResponse,
} from "../../../api/modules/memoryDashboard";
import {
  MEMORY_COLOR_VARS,
  MEMORY_FOCUS_VISIBLE,
  MEMORY_MORE_LINK_CLASS,
} from "./memoryStyles";

const BREAKDOWN_CLASS = cn(
  MEMORY_COLOR_VARS,
  MEMORY_FOCUS_VISIBLE,
  "mb-2.5 rounded-[10px] border border-[var(--mem-line)] bg-[var(--mem-sheet)] px-[15px] py-2.5 text-[var(--mem-ink)] [&_summary]:cursor-pointer [&_summary]:text-[13px] [&_summary]:font-semibold [&_summary::marker]:text-[var(--mem-accent)] [&_dl]:mt-2 [&_dl]:mb-0 [&_dl>div]:grid [&_dl>div]:grid-cols-[minmax(0,1fr)_auto_5em] [&_dl>div]:items-baseline [&_dl>div]:gap-[7px] [&_dl>div]:border-t [&_dl>div]:border-[var(--mem-line)] [&_dl>div]:py-1.5 [&_dd]:m-0 [&_dd]:text-end [&_dd]:tabular-nums [&_dd:last-child]:text-[var(--mem-muted)] [&_p]:text-[var(--mem-muted)]",
);

interface Props {
  agentId: string;
  revision: number;
  label: (kind: string) => string;
}

function Counts({ agentId, label }: Omit<Props, "revision">) {
  const { t, i18n } = useTranslation();
  const [result, setResult] = useState<StatsAtomKindsResponse | "failed">();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    memoryDashboardApi.statsAtomKinds(agentId).then(
      (value) => {
        if (active) setResult(value);
      },
      () => {
        if (active) setResult("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [agentId, attempt]);

  if (!result)
    return (
      <p role="status">{t("memory.digest.loading", "正在读取类型分布…")}</p>
    );
  if (result === "failed")
    return (
      <p>
        {t("memory.digest.kindsFailed", "暂时无法读取类型分布。")}{" "}
        <button
          type="button"
          className={MEMORY_MORE_LINK_CLASS}
          onClick={() => {
            setResult(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          {t("memory.digest.retry", "重试")}
        </button>
      </p>
    );
  const total = result.series.reduce((sum, row) => sum + row.count, 0);
  if (!total)
    return <p>{t("memory.overview.kindsEmpty", "暂无记忆类型数据")}</p>;
  const percentage = new Intl.NumberFormat(i18n.language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return (
    <>
      {total >= 10000 && (
        <p>
          {t(
            "memory.digest.sample",
            "分布按接口返回的 10,000 条在用记忆计算。",
          )}
        </p>
      )}
      <dl>
        {result.series.map(({ kind, count }) => (
          <div key={kind}>
            <dt>
              {kind === "unknown"
                ? t("memory.digest.unknown", "未分类")
                : label(kind)}
            </dt>
            <dd>
              {t("memory.digest.count", "{{n}} 条", {
                n: count.toLocaleString(i18n.language),
              })}
            </dd>
            <dd>{percentage.format(count / total)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export default function KindBreakdown({ agentId, revision, label }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details
      className={BREAKDOWN_CLASS}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("memory.digest.kinds", "类型分布")}</summary>
      {open && (
        <Counts
          key={JSON.stringify([agentId, revision])}
          agentId={agentId}
          label={label}
        />
      )}
    </details>
  );
}
