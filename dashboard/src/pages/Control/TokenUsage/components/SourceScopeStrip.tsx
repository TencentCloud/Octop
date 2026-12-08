import { useTranslation } from "react-i18next";
import type {
  UsageSourceCard,
  UsageSourceFilter,
} from "../../../../api/types/usage";
import { formatCompactCount } from "../formatUsageCount";
import styles from "../index.module.less";

interface SourceScopeStripProps {
  sources: UsageSourceCard[];
  activeSource: UsageSourceFilter;
  onSelect: (next: UsageSourceFilter) => void;
  locale: string;
}

const SOURCE_DOT_COLOR: Record<UsageSourceFilter, string> = {
  all: "var(--fn-color-brand)",
  chat: "#2563eb",
  team: "#7c3aed",
  cron: "#d97706",
  background: "#10b981",
};

export function SourceScopeStrip({
  sources,
  activeSource,
  onSelect,
  locale,
}: SourceScopeStripProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.sourceStripGrid}>
      {sources.map((item) => {
        const isActive = activeSource === item.key;
        const countLabel =
          item.key === "chat"
            ? t("tokenUsage.turnsCount", { count: item.turns })
            : t("tokenUsage.studio.recordsCount", { count: item.rows });
        return (
          <button
            key={item.key}
            type="button"
            className={`${styles.sourceCard} ${
              isActive ? styles.sourceCardActive : ""
            }`}
            onClick={() => onSelect(item.key)}
          >
            <div className={styles.sourceCardTop}>
              <span className={styles.sourceCardName}>
                <span
                  className={styles.legendDot}
                  style={{ backgroundColor: SOURCE_DOT_COLOR[item.key] }}
                />
                <span>{t(`tokenUsage.studio.sources.${item.key}`)}</span>
              </span>
              <span className={styles.sourceCardShare}>
                {item.share_percent.toFixed(1)}%
              </span>
            </div>
            <div className={styles.sourceCardVal}>
              {formatCompactCount(item.tokens, locale)}
            </div>
            <div className={styles.sourceCardMeta}>{countLabel}</div>
          </button>
        );
      })}
    </div>
  );
}
