import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  memoryDashboardApi,
  type StatsAtomKindsResponse,
} from "../../../api/modules/memoryDashboard";
import styles from "./Overview.module.less";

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
          className={styles.moreLink}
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
      className={styles.breakdown}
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
