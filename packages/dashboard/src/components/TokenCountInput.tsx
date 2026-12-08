/**
 * Numeric token input with quick presets and a human-readable K/M preview.
 * Stores absolute token counts; presets/preview prefer K (or M when ≥1M).
 */
import { InputNumber } from "@/ui";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";

export function formatTokenScaleLabel(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${trimScale(millions)}M`;
  }
  if (tokens >= 1_000) {
    const kilos = tokens / 1_000;
    return `${trimScale(kilos)}K`;
  }
  return String(tokens);
}

function trimScale(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(2).replace(/\.?0+$/, "");
}

function formatExact(tokens: number): string {
  return tokens.toLocaleString("en-US");
}

export interface TokenCountInputProps {
  value?: number | null;
  onChange?: (value: number | null) => void;
  placeholder?: string;
  /** Absolute token counts shown as quick-fill chips. */
  presets?: readonly number[];
  min?: number;
  step?: number;
  disabled?: boolean;
}

export function TokenCountInput({
  value,
  onChange,
  placeholder,
  presets = [],
  min = 0,
  step = 1_000,
  disabled,
}: TokenCountInputProps) {
  const { t } = useTranslation();
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? value : null;

  return (
    <div className="flex flex-col gap-1.5">
      <InputNumber
        value={numeric ?? undefined}
        onChange={(next) => onChange?.(typeof next === "number" ? next : null)}
        min={min}
        step={step}
        disabled={disabled}
        style={{ width: "100%" }}
        placeholder={placeholder}
        formatter={(raw) =>
          `${raw ?? ""}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
        }
        parser={(raw) => {
          const cleaned = (raw ?? "").replace(/,/g, "");
          if (!cleaned) return undefined as unknown as number;
          return Number(cleaned);
        }}
      />
      {presets.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1" role="group">
          <span className="mr-0.5 text-xs text-muted-foreground">
            {t("common.tokenCountPresets")}
          </span>
          {presets.map((preset) => {
            const selected = numeric === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={disabled}
                className={cn(
                  "cursor-pointer appearance-none rounded-md border px-1.5 py-px text-xs leading-[18px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
                  selected
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-background text-foreground/80 hover:enabled:border-primary hover:enabled:text-primary",
                )}
                onClick={() => onChange?.(preset)}
              >
                {formatTokenScaleLabel(preset)}
              </button>
            );
          })}
        </div>
      ) : null}
      {numeric != null && numeric > 0 ? (
        <div className="text-xs leading-[1.4] text-muted-foreground">
          {t("common.tokenCountPreview", {
            label: formatTokenScaleLabel(numeric),
            exact: formatExact(numeric),
          })}
        </div>
      ) : null}
    </div>
  );
}
