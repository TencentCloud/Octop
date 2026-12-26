import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { getDesktopBridge } from "@/utils/desktopBridge";

/** Main window: open the page the floating capsule asked for. */
export function useLiveControlNavigation(): void {
  const navigate = useNavigate();
  useEffect(
    () =>
      getDesktopBridge()?.liveControl?.onOpenInApp((path) => navigate(path)),
    [navigate],
  );
}
