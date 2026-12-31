import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Popover,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { Database } from "lucide-react";
import type { TokenUsage } from "@/api/types";
import { formatCompactTokens, formatExactTokens } from "../utils/formatTokens";

const PILL_BTN_CLASS =
  "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-xs text-muted-foreground tabular-nums transition-colors hover:bg-background/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2 @max-[220px]/composer-footer:gap-0 @max-[220px]/composer-footer:px-1";

interface SessionTokenUsagePopoverProps {
  usage: TokenUsage;
  isMobile?: boolean;
}

export function SessionTokenUsagePopover({
  usage,
  isMobile = false,
}: SessionTokenUsagePopoverProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const unit = t("chatUsage.tokenUnit");
  const input = usage.input_tokens;
  const cacheRead =
    typeof usage.cache_read_tokens === "number" ? usage.cache_read_tokens : 0;
  const cacheWrite =
    typeof usage.cache_write_tokens === "number" ? usage.cache_write_tokens : 0;
  let uncached =
    typeof usage.uncached_input_tokens === "number"
      ? usage.uncached_input_tokens
      : typeof input === "number"
        ? Math.max(0, input - cacheRead - cacheWrite)
        : undefined;
  if (
    typeof input === "number" &&
    typeof uncached === "number" &&
    uncached + cacheRead + cacheWrite > input
  ) {
    uncached = Math.max(0, input - cacheRead - cacheWrite);
  }
  const output = usage.output_tokens;
  const total =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
      : typeof input === "number" || typeof output === "number"
        ? (input ?? 0) + (output ?? 0)
        : 0;
  const cacheHitPct =
    typeof input === "number" && input > 0
      ? Math.round((cacheRead / input) * 100)
      : null;

  const title = t("chatUsage.tokenUsageTitle", "Token 用量");
  const rows: Array<{ label: string; value: string }> = [];
  if (cacheHitPct !== null) {
    rows.push({ label: t("chatUsage.cacheHit"), value: `${cacheHitPct}%` });
  }
  if (typeof uncached === "number") {
    rows.push({
      label: t("chatUsage.uncachedInput"),
      value: formatExactTokens(uncached, unit),
    });
  }
  if (
    typeof usage.cache_read_tokens === "number" ||
    (typeof input === "number" && input > 0)
  ) {
    rows.push({
      label: t("chatUsage.cacheRead"),
      value: formatExactTokens(cacheRead, unit),
    });
  }
  if (typeof output === "number") {
    rows.push({
      label: t("chatUsage.output"),
      value: formatExactTokens(output, unit),
    });
  }
  if (typeof usage.decision_saved === "number" && usage.decision_saved > 0) {
    rows.push({
      label: t("chatUsage.decisionSaved"),
      value: formatExactTokens(usage.decision_saved, unit),
    });
  }

  const totalExact = formatExactTokens(total, unit);
  const summary = [
    totalExact,
    ...rows.map((row) => `${row.label} ${row.value}`),
  ].join(", ");
  const tooltip = `${title}: ${summary}`;

  const popoverContent = (
    <div className="w-70 px-4 py-3.5 max-md:w-full max-md:p-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <Database className="size-3.5 shrink-0 text-foreground" aria-hidden />
          <span>{title}</span>
        </div>
        <div className="shrink-0 text-[13px] font-semibold tabular-nums text-foreground">
          {totalExact}
        </div>
      </div>
      {rows.length > 0 ? (
        <dl className="mt-2.5 mb-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-border pt-2.5 text-[12px] leading-4">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="text-right tabular-nums text-foreground">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );

  const trigger = (
    <button
      type="button"
      data-testid="project-composer-token-usage"
      className={cn(PILL_BTN_CLASS, open && "bg-background/80 text-foreground")}
      aria-label={tooltip}
      title={tooltip}
      onClick={isMobile ? () => setOpen(true) : undefined}
    >
      <Database className="size-3.5 shrink-0" aria-hidden />
      <span className="@max-[260px]/composer-footer:hidden">
        {formatCompactTokens(total)} {unit}
        {cacheHitPct !== null && cacheRead > 0 ? (
          <span className="@max-[440px]/composer-footer:hidden">
            {" "}
            · {t("chatUsage.cacheHit")} {cacheHitPct}%
          </span>
        ) : null}
      </span>
    </button>
  );

  if (isMobile) {
    return (
      <>
        {trigger}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="bottom"
            className="chat-mobile-picker-drawer"
            style={{ height: "auto" }}
          >
            <SheetHeader className="shrink-0 border-b border-border pr-12">
              <SheetTitle className="min-w-0 truncate text-base leading-6">
                {title}
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm">
              {popoverContent}
            </div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <Popover
      content={popoverContent}
      trigger="click"
      open={open}
      onOpenChange={setOpen}
      placement="topRight"
      overlayPadding="none"
      overlayClassName="chat-token-usage-popover"
    >
      {trigger}
    </Popover>
  );
}
