import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";

import { useTheme } from "../../context/ThemeContext";
import { publicUrl } from "../../utils/publicUrl";
import OctopSpinner from "../OctopSpinner";

interface BrandLoadingProps {
  /** Status line beside the arc. Defaults to the shared loading label. */
  label?: string;
  /** Cover the viewport. Route fallbacks fill their parent instead. */
  viewport?: boolean;
}

/**
 * Full-page wait: the horizontal lockup above the shared arc and a status
 * line. The top wash is only on the viewport cover (auth / first paint).
 * Route fallbacks sit inside the shell tabs and stay flat.
 */
export default function BrandLoading({ label, viewport }: BrandLoadingProps) {
  const { t } = useTranslation();
  const { mode } = useTheme();
  const logoSrc =
    mode === "dark"
      ? publicUrl("logo_horizontal_white.png")
      : publicUrl("logo_horizontal_dark.png");

  return (
    <div
      className={cn(
        "box-border flex w-full items-center justify-center bg-background px-6 py-8 dark:bg-[#151517]",
        viewport
          ? "fixed inset-0 z-30 min-h-dvh bg-[radial-gradient(ellipse_360%_420px_at_50%_0,color-mix(in_srgb,var(--primary)_11%,transparent),transparent_72%)]"
          : "absolute inset-0",
      )}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col items-center animate-[octop-brand-loading-in_420ms_ease-out_both] motion-reduce:animate-none">
        <img
          className="block h-[72px] w-auto max-w-[min(260px,75vw)] object-contain"
          src={logoSrc}
          alt="Octop"
          height={72}
        />
        <p className="mt-6 mb-0 flex items-center gap-3 text-base leading-none font-medium tracking-[0.01em] text-foreground/80 [--octop-spinner-ring-width:2px] [--octop-spinner-size:22px]">
          <OctopSpinner />
          <span>{label ?? t("common.loading")}</span>
        </p>
      </div>
    </div>
  );
}
