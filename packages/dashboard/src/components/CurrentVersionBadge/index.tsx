import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@octop/ui";
import { useBranding } from "@/context/branding";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Tooltip } from "@/ui";
import { useUpdateStatus } from "../../hooks/useUpdateStatus";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { userCan } from "../../utils/permissions";

interface CurrentVersionBadgeProps {
  isMobile?: boolean;
}

export default function CurrentVersionBadge({
  isMobile,
}: CurrentVersionBadgeProps) {
  const { t } = useTranslation();
  const { show_version } = useBranding();
  const navigate = useNavigate();
  const user = useCurrentUser();
  const { status } = useUpdateStatus();
  const rootRef = useRef<HTMLSpanElement>(null);
  const requiredWidthRef = useRef(0);
  const [fits, setFits] = useState(true);

  const version = status?.current_version;
  const canUpdate = userCan(user, "update");
  const label = version ? `v${version}` : "";

  useLayoutEffect(() => {
    if (!show_version || !version) return;
    const el = rootRef.current;
    const parent = el?.parentElement;
    if (!el || !parent || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      // Absolute+invisible still reports content width, so we can keep a
      // stable required width and avoid show/hide flicker.
      const width = el.offsetWidth;
      if (width > 0) requiredWidthRef.current = width;
      setFits(requiredWidthRef.current <= parent.clientWidth);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    ro.observe(el);
    return () => ro.disconnect();
  }, [show_version, version, label, canUpdate, isMobile]);

  if (!show_version || !version) return null;

  const tooltip = canUpdate
    ? t("header.currentVersionAdmin", { version })
    : t("header.currentVersion", { version });

  const badgeClass = cn(
    // max-w-none: TooltipTrigger merges max-w-full; that shrinks the pill and
    // clips the version string — hide wholly instead of truncating.
    "inline-flex max-w-none shrink-0 items-center rounded-full border border-border bg-muted text-[10px] leading-none font-semibold tracking-[0.02em] whitespace-nowrap text-muted-foreground",
    isMobile ? "px-1.75 py-0.5" : "px-2 py-0.75",
  );

  const badge = canUpdate ? (
    <Tooltip title={tooltip} mouseEnterDelay={0.35} disabled={!fits}>
      <button
        type="button"
        className={cn(
          badgeClass,
          "m-0 cursor-pointer transition-[background-color,color,border-color] duration-150 hover:border-border hover:bg-accent hover:text-foreground",
        )}
        onClick={() => navigate("/admin/advanced?tab=updates")}
        aria-label={tooltip}
        tabIndex={fits ? undefined : -1}
      >
        {label}
      </button>
    </Tooltip>
  ) : (
    <Tooltip title={tooltip} mouseEnterDelay={0.35} disabled={!fits}>
      <span className={badgeClass} aria-label={tooltip}>
        {label}
      </span>
    </Tooltip>
  );

  return (
    <span
      ref={rootRef}
      className={cn(
        "inline-flex max-w-none shrink-0",
        !fits && "pointer-events-none invisible absolute",
      )}
      aria-hidden={!fits}
    >
      {badge}
    </span>
  );
}
