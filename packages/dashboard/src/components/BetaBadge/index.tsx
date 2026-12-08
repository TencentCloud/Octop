import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@/ui";

interface BetaBadgeProps {
  isMobile?: boolean;
  /** Replaces the product-version tooltip when the badge marks one feature. */
  tooltip?: string;
}

export default function BetaBadge({ isMobile, tooltip }: BetaBadgeProps) {
  const { t } = useTranslation();
  const tip = tooltip ?? t("header.betaTooltip");

  return (
    <Tooltip title={tip} mouseEnterDelay={0.35}>
      <span
        className={cn(
          "inline-flex shrink-0 items-center rounded-full border-0 bg-primary text-[10px] leading-none font-bold tracking-[0.04em] whitespace-nowrap text-primary-foreground uppercase shadow-[0_1px_4px_color-mix(in srgb, var(--ring) 25%, transparent)]",
          isMobile ? "px-[7px] py-[2px]" : "px-2 py-[3px]",
        )}
        aria-label={tip}
      >
        {t("header.betaBadge")}
      </span>
    </Tooltip>
  );
}
