import { cn } from "@octop/ui";
import { useBranding } from "../../context/branding";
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

  const version = status?.current_version;
  if (!show_version || !version) return null;

  const canUpdate = userCan(user, "update");
  const tooltip = canUpdate
    ? t("header.currentVersionAdmin", { version })
    : t("header.currentVersion", { version });
  const label = `v${version}`;

  const badgeClass = cn(
    "inline-flex shrink-0 items-center rounded-full border border-border bg-muted text-[10px] leading-none font-semibold tracking-[0.02em] whitespace-nowrap text-muted-foreground",
    isMobile ? "px-[7px] py-[2px]" : "px-2 py-[3px]",
  );

  if (canUpdate) {
    return (
      <Tooltip title={tooltip} mouseEnterDelay={0.35}>
        <button
          type="button"
          className={cn(
            badgeClass,
            "m-0 cursor-pointer transition-[background-color,color,border-color] duration-150 hover:border-border hover:bg-accent hover:text-foreground",
          )}
          onClick={() => navigate("/admin/advanced?tab=updates")}
          aria-label={tooltip}
        >
          {label}
        </button>
      </Tooltip>
    );
  }

  return (
    <Tooltip title={tooltip} mouseEnterDelay={0.35}>
      <span className={badgeClass} aria-label={tooltip}>
        {label}
      </span>
    </Tooltip>
  );
}
