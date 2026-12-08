import { ColorPicker, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { AggregationColor } from "@/ui";
import { useTheme } from "../context/ThemeContext";
import { PALETTE_SWATCH, VALID_PALETTES } from "../styles/themePalettes";

export const paletteOptionClass = (active: boolean) =>
  cn(
    "group flex size-[42px] cursor-pointer items-center justify-center rounded-full border-0 p-0 transition-[background-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    active
      ? "bg-primary/10 dark:bg-primary/15"
      : "bg-transparent hover:bg-accent",
  );

export const paletteSwatchClass = (active: boolean) =>
  cn(
    "size-[22px] shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.08)] transition-[transform,box-shadow] duration-150 group-hover:scale-[1.08]",
    active && "shadow-[0_0_0_2px_var(--card),0_0_0_4px_var(--foreground)]",
  );

/**
 * Curated 8-swatch brand palette picker plus a custom color swatch.
 * The custom swatch opens the Ant Design color picker (palette + hex input);
 * picking a color switches the active brand palette to "custom".
 */
export default function PaletteSwitcher() {
  const { palette, setPalette, customColor, setCustomColor } = useTheme();
  const { t } = useTranslation();

  const isCustom = palette === "custom";

  return (
    <div
      className="inline-flex flex-wrap items-center gap-1"
      role="group"
      aria-label={t("account.palette")}
    >
      {VALID_PALETTES.map((key) => {
        const active = palette === key;
        const label = t(`header.palette.${key}`);
        return (
          <Tooltip key={key} title={label} mouseEnterDelay={0.35}>
            <button
              type="button"
              className={paletteOptionClass(active)}
              aria-label={label}
              aria-pressed={active}
              onClick={() => setPalette(key)}
            >
              <span
                className={paletteSwatchClass(active)}
                style={{ backgroundColor: PALETTE_SWATCH[key] }}
                aria-hidden
              />
            </button>
          </Tooltip>
        );
      })}
      <Tooltip title={t("header.palette.custom")} mouseEnterDelay={0.35}>
        <span
          className={paletteOptionClass(isCustom)}
          data-active={isCustom ? "true" : undefined}
          aria-label={t("header.palette.custom")}
          aria-pressed={isCustom}
          role="button"
        >
          <ColorPicker
            value={customColor}
            onChangeComplete={(color: AggregationColor) => {
              setCustomColor(color.toHexString());
            }}
            disabledAlpha
          >
            <span
              className={cn(
                paletteSwatchClass(isCustom),
                "octop-custom-swatch",
              )}
              style={isCustom ? { backgroundColor: customColor } : undefined}
              aria-hidden
            />
          </ColorPicker>
        </span>
      </Tooltip>
    </div>
  );
}
