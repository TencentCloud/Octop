import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  UsageSourceCard,
  UsageSourceFilter,
} from "../../../../api/types/usage";
import { formatCompactCount } from "../formatUsageCount";
import { LEGEND_DOT_CLASS } from "../tokenUsageStyles";

interface SourceScopeStripProps {
  sources: UsageSourceCard[];
  activeSource: UsageSourceFilter;
  onSelect: (next: UsageSourceFilter) => void;
  locale: string;
}

const SOURCE_DOT_COLOR: Record<UsageSourceFilter, string> = {
  all: "var(--primary)",
  chat: "#2563eb",
  team: "#7c3aed",
  cron: "#d97706",
  background: "#10b981",
};

const SOURCE_CARD_BASE_CLASS =
  "flex cursor-pointer flex-col gap-[3px] rounded-[10px] border bg-card px-[13px] py-[11px] text-left transition-all duration-[120ms] hover:border-border hover:bg-muted";

export function SourceScopeStrip({
  sources,
  activeSource,
  onSelect,
  locale,
}: SourceScopeStripProps) {
  const { t } = useTranslation();

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,175px),1fr))] gap-2.5">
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
            className={cn(
              SOURCE_CARD_BASE_CLASS,
              isActive
                ? "border-primary shadow-[inset_0_0_0_1px_var(--primary)]"
                : "border-border",
            )}
            onClick={() => onSelect(item.key)}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span
                  className={LEGEND_DOT_CLASS}
                  style={{ backgroundColor: SOURCE_DOT_COLOR[item.key] }}
                />
                <span>{t(`tokenUsage.studio.sources.${item.key}`)}</span>
              </span>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {item.share_percent.toFixed(1)}%
              </span>
            </div>
            <div className="text-[17px] font-bold text-foreground tabular-nums">
              {formatCompactCount(item.tokens, locale)}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {countLabel}
            </div>
          </button>
        );
      })}
    </div>
  );
}
