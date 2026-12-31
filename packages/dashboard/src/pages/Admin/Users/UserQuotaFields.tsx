import { InputNumber, Select, cn } from "@octop/ui";

import { useTranslation } from "react-i18next";

export const TOKEN_PERIOD_LIFETIME = "lifetime";

export const TOKEN_QUOTA_FIELD_CLASS = "flex flex-col gap-2";
export const TOKEN_QUOTA_PRESETS_CLASS = "flex flex-wrap items-center gap-1.5";
export const TOKEN_QUOTA_PRESETS_LABEL_CLASS =
  "mr-0.5 text-xs text-muted-foreground";
export const TOKEN_QUOTA_PRESET_CLASS =
  "cursor-pointer appearance-none rounded-[6px] border border-border bg-background px-2 py-0.5 text-xs leading-5 text-muted-foreground transition-[border-color,color,background] duration-150 ease-[ease] hover:border-primary hover:text-primary";
export const TOKEN_QUOTA_PRESET_ACTIVE_CLASS =
  "border-primary bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary";

/** Common quotas admins pick — values are absolute token counts. */
export const TOKEN_QUOTA_PRESETS = [
  1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000,
] as const;

export const MAX_AGENTS_PRESETS = [1, 3, 5, 10, 20] as const;

export function formatMillionsLabel(tokens: number): string {
  const millions = tokens / 1_000_000;
  if (Number.isInteger(millions)) return String(millions);
  return millions.toFixed(2).replace(/\.?0+$/, "");
}

export function formatTokenQuotaExact(tokens: number): string {
  return tokens.toLocaleString("en-US");
}

export interface TokenQuotaInputProps {
  value?: number | null;
  onChange?: (value: number | null) => void;
}

export function tokenPeriodFormValue(
  period: string | null | undefined,
): string {
  return period === "daily" || period === "monthly"
    ? period
    : TOKEN_PERIOD_LIFETIME;
}

export function TokenPeriodSelect({
  value,
  onChange,
}: {
  value?: string | null;
  onChange?: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Select
      value={tokenPeriodFormValue(value)}
      onChange={(next) => onChange?.(tokenPeriodFormValue(String(next ?? "")))}
      options={[
        {
          value: TOKEN_PERIOD_LIFETIME,
          label: t("adminUsers.tokenPeriodLifetime"),
        },
        { value: "daily", label: t("adminUsers.tokenPeriodDaily") },
        { value: "monthly", label: t("adminUsers.tokenPeriodMonthly") },
      ]}
    />
  );
}

export function TokenQuotaInput({ value, onChange }: TokenQuotaInputProps) {
  const { t } = useTranslation();
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? value : null;

  return (
    <div className={TOKEN_QUOTA_FIELD_CLASS}>
      <InputNumber
        value={numeric ?? undefined}
        onChange={(next) => onChange?.(typeof next === "number" ? next : null)}
        min={0}
        step={1_000_000}
        style={{ width: "100%" }}
        placeholder={t("adminUsers.policyTokenQuotaPlaceholder")}
        formatter={(raw) =>
          `${raw ?? ""}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
        }
        parser={(raw) => {
          const cleaned = (raw ?? "").replace(/,/g, "");
          if (!cleaned) return undefined as unknown as number;
          return Number(cleaned);
        }}
      />
      <div className={TOKEN_QUOTA_PRESETS_CLASS} role="group">
        <span className={TOKEN_QUOTA_PRESETS_LABEL_CLASS}>
          {t("adminUsers.policyTokenQuotaPresets")}
        </span>
        {TOKEN_QUOTA_PRESETS.map((preset) => {
          const selected = numeric === preset;
          return (
            <button
              key={preset}
              type="button"
              className={cn(
                TOKEN_QUOTA_PRESET_CLASS,
                selected && TOKEN_QUOTA_PRESET_ACTIVE_CLASS,
              )}
              onClick={() => onChange?.(preset)}
            >
              {t("adminUsers.policyTokenQuotaPreset", {
                millions: formatMillionsLabel(preset),
              })}
            </button>
          );
        })}
      </div>
      {numeric != null && numeric > 0 ? (
        <div className="text-xs leading-normal text-muted-foreground">
          {t("adminUsers.policyTokenQuotaPreview", {
            millions: formatMillionsLabel(numeric),
            exact: formatTokenQuotaExact(numeric),
          })}
        </div>
      ) : null}
    </div>
  );
}

export interface MaxAgentsInputProps {
  value?: number | null;
  onChange?: (value: number | null) => void;
}

export function MaxAgentsInput({ value, onChange }: MaxAgentsInputProps) {
  const { t } = useTranslation();
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? value : null;

  return (
    <div className={TOKEN_QUOTA_FIELD_CLASS}>
      <InputNumber
        value={numeric ?? undefined}
        onChange={(next) => onChange?.(typeof next === "number" ? next : null)}
        min={0}
        step={1}
        style={{ width: "100%" }}
        placeholder={t("adminUsers.policyMaxAgentsPlaceholder")}
      />
      <div className={TOKEN_QUOTA_PRESETS_CLASS} role="group">
        <span className={TOKEN_QUOTA_PRESETS_LABEL_CLASS}>
          {t("common.tokenCountPresets")}
        </span>
        {MAX_AGENTS_PRESETS.map((preset) => {
          const selected = numeric === preset;
          return (
            <button
              key={preset}
              type="button"
              className={cn(
                TOKEN_QUOTA_PRESET_CLASS,
                selected && TOKEN_QUOTA_PRESET_ACTIVE_CLASS,
              )}
              onClick={() => onChange?.(preset)}
            >
              {preset}
            </button>
          );
        })}
      </div>
    </div>
  );
}
