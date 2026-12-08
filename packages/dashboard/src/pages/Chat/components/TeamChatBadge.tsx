import { useTranslation } from "react-i18next";
import { Tooltip } from "@/ui";
import { Users } from "lucide-react";
import { cn } from "@octop/ui";
import { isTeamAgent } from "../../../utils/teamAgent";

interface TeamChatBadgeProps {
  agent?: { kind?: string } | null;
  show?: boolean;
  /** Icon only, matching the compact cloud flag so the name can ellipsize. */
  compact?: boolean;
}

/** Marks a sidebar row / title / welcome line as a team group chat. */
export default function TeamChatBadge({
  agent,
  show,
  compact = false,
}: TeamChatBadgeProps) {
  const { t } = useTranslation();
  if (!(show ?? isTeamAgent(agent))) return null;
  const label = t("chat.teamBadge");
  const badge = (
    <span
      className={cn(
        "inline-flex h-4 max-w-full shrink-0 items-center gap-[3px] rounded-none bg-transparent p-0 text-[10px] leading-none font-semibold tracking-[0.02em] whitespace-nowrap text-primary",
        compact && "gap-0 bg-transparent p-0",
      )}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
    >
      <Users size={compact ? 11 : 10} strokeWidth={2.4} aria-hidden />
      {compact ? null : label}
    </span>
  );
  if (!compact) return badge;
  return (
    <Tooltip title={label} mouseEnterDelay={0.35}>
      {badge}
    </Tooltip>
  );
}
