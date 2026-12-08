import { useTranslation } from "react-i18next";
import { Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { iconForName } from "../../Experts/components/iconForName";

interface RemoteExpertHintProps {
  agent?: {
    bridge?: boolean | null;
    bridge_connection_name?: string | null;
    bridge_connection_icon?: string | null;
  } | null;
  /** Force show without checking ``agent.bridge`` (title bar). */
  show?: boolean;
  connectionName?: string | null;
  connectionIcon?: string | null;
  /** Hide the connection name (chips / tight pickers). */
  compact?: boolean;
}

/** Marks a sidebar / picker / experts row as a remote Bridge shadow expert. */
export default function RemoteExpertHint({
  agent,
  show,
  connectionName,
  connectionIcon,
  compact,
}: RemoteExpertHintProps) {
  const { t } = useTranslation();
  const visible = show ?? Boolean(agent?.bridge);
  if (!visible) return null;
  const name =
    (connectionName ?? agent?.bridge_connection_name ?? "").trim() || "";
  const icon =
    (connectionIcon ?? agent?.bridge_connection_icon ?? "").trim() || "cloudy";
  const tip = name
    ? t("chat.remoteExpert.banner", { name })
    : t("chat.remoteExpert.flag");
  const label = compact ? null : name || t("chat.remoteExpert.flag");
  return (
    <Tooltip title={tip} mouseEnterDelay={0.35}>
      <span
        className={cn(
          "inline-flex h-4 max-w-[12em] shrink-0 items-center gap-[3px] overflow-hidden rounded-[4px] bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] px-[5px] py-0 text-[10px] leading-none font-semibold tracking-[0.02em] whitespace-nowrap text-primary",
          compact && "max-w-none gap-0 bg-transparent p-0",
        )}
        aria-label={tip}
        onClick={(event) => event.stopPropagation()}
      >
        <span
          className="inline-flex shrink-0 items-center justify-center leading-none opacity-90"
          aria-hidden
        >
          {iconForName(icon, 11)}
        </span>
        {label ? (
          <span className="min-w-0 overflow-hidden text-ellipsis">{label}</span>
        ) : null}
      </span>
    </Tooltip>
  );
}
