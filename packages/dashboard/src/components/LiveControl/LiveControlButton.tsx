import { AudioLines } from "lucide-react";
import { Tooltip, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { getDesktopBridge } from "@/utils/desktopBridge";
import {
  LIVE_CONTROL_EXPERT_KEY,
  LIVE_CONTROL_WEB_PATH,
} from "@/utils/liveControl";
import { PERM, userCanAny } from "@/utils/permissions";

/** Chat composer entry: opens the remote desktop with Live Control for the current expert. */
export default function LiveControlButton({
  agentId,
  className,
  disabled,
  onOpen,
}: {
  agentId?: string | null;
  className?: string;
  disabled?: boolean;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useCurrentUser();
  if (!userCanAny(user, PERM.desktop)) return null;

  const open = () => {
    if (agentId) {
      try {
        localStorage.setItem(LIVE_CONTROL_EXPERT_KEY, agentId);
      } catch {
        // Ignore storage errors (e.g. private mode).
      }
    }
    const shell = getDesktopBridge()?.liveControl;
    if (shell) shell.toggle();
    else navigate(LIVE_CONTROL_WEB_PATH);
    onOpen?.();
  };

  return (
    <Tooltip title={t("liveControl.title")} mouseEnterDelay={0.4}>
      <button
        type="button"
        aria-label={t("liveControl.title")}
        disabled={disabled}
        onClick={open}
        className={cn(
          "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent)",
          className,
        )}
      >
        <AudioLines size={16} strokeWidth={1.7} />
      </button>
    </Tooltip>
  );
}
