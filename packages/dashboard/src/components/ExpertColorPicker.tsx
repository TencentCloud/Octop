import { ColorPicker, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { AggregationColor } from "@/ui";
import {
  DEFAULT_PALETTE,
  PALETTE_SWATCH,
  VALID_PALETTES,
  type ThemePalette,
} from "../styles/themePalettes";
import { paletteOptionClass, paletteSwatchClass } from "./PaletteSwitcher";

interface ExpertColorPickerProps {
  /** Curated palette key, or an arbitrary hex string for a custom color. */
  value?: string;
  onChange?: (value: string) => void;
}

function isCurated(value: string): value is ThemePalette {
  return (VALID_PALETTES as string[]).includes(value);
}

/**
 * Curated 8-swatch picker for expert/agent accent color, plus a custom
 * color swatch backed by the Ant Design color picker (palette + hex input).
 * The onChange callback receives a palette key or a hex string.
 */
export default function ExpertColorPicker({
  value,
  onChange,
}: ExpertColorPickerProps) {
  const { t } = useTranslation();
  const resolved = value?.trim() ? value : DEFAULT_PALETTE;
  const curated = isCurated(resolved);

  return (
    <div
      className="flex max-w-full min-w-0 flex-nowrap items-center gap-1"
      role="group"
      aria-label={t("experts.color")}
    >
      {VALID_PALETTES.map((key) => {
        const active = resolved === key;
        const label = t(`header.palette.${key}`);
        return (
          <Tooltip key={key} title={label} mouseEnterDelay={0.35}>
            <button
              type="button"
              className={cn(
                paletteOptionClass(active),
                "min-w-0 flex-[0_1_42px]",
              )}
              aria-label={label}
              aria-pressed={active}
              onClick={() => onChange?.(key)}
            >
              <span
                className={cn(
                  paletteSwatchClass(active),
                  "aspect-square h-auto max-w-[calc(100%-8px)]",
                )}
                style={{ backgroundColor: PALETTE_SWATCH[key] }}
                aria-hidden
              />
            </button>
          </Tooltip>
        );
      })}
      <Tooltip title={t("experts.customColor")} mouseEnterDelay={0.35}>
        <span
          className={cn(
            paletteOptionClass(!curated),
            "min-w-0 flex-[0_1_42px]",
          )}
          data-active={!curated ? "true" : undefined}
          aria-label={t("experts.customColor")}
          aria-pressed={!curated}
          role="button"
        >
          <ColorPicker
            value={curated ? PALETTE_SWATCH[resolved] : resolved}
            onChangeComplete={(color: AggregationColor) => {
              onChange?.(color.toHexString());
            }}
            disabledAlpha
            className="size-full min-w-0 justify-center"
          >
            <span
              className={cn(
                paletteSwatchClass(!curated),
                "octop-custom-swatch aspect-square h-auto max-w-[calc(100%-8px)]",
              )}
              style={!curated ? { backgroundColor: resolved } : undefined}
              aria-hidden
            />
          </ColorPicker>
        </span>
      </Tooltip>
    </div>
  );
}
