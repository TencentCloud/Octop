import { AudioLines } from "lucide-react";
import { Tooltip, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { getDesktopBridge } from "@/utils/desktopBridge";
import { LIVE_CONTROL_WEB_PATH } from "@/utils/liveControl";
import { PERM, userCanAny } from "@/utils/permissions";

/** Sidebar entry: the floating window in the desktop app, the remote desktop in a browser. */
export default function LiveControlButton({
  className,
  onOpen,
}: {
  className?: string;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useCurrentUser();
  if (!userCanAny(user, PERM.desktop)) return null;

  const open = () => {
    const shell = getDesktopBridge()?.liveControl;
    if (shell) shell.toggle();
    else navigate(LIVE_CONTROL_WEB_PATH);
    onOpen?.();
  };

  return (
    <Tooltip title={t("liveControl.title")}>
      <button
        type="button"
        aria-label={t("liveControl.title")}
        onClick={open}
        className={cn(
          "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent)",
          className,
        )}
      >
        <AudioLines size={17} />
      </button>
    </Tooltip>
  );
}
