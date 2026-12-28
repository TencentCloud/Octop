import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  CHAT_HISTORY_RAIL_ID,
  resolveProjectLayoutMode,
} from "@/layouts/chatHistoryRail";
import { useLayoutMode } from "@/context/LayoutModeContext";

/** DOM mount for the session-history rail (classic sibling rail). */
export function useChatHistoryRail(): HTMLElement | null {
  const { layoutMode } = useLayoutMode();
  const { pathname } = useLocation();
  const isProjectLayout = resolveProjectLayoutMode(pathname, layoutMode);
  const [rail, setRail] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && !isProjectLayout
      ? document.getElementById(CHAT_HISTORY_RAIL_ID)
      : null,
  );

  useEffect(() => {
    if (isProjectLayout) {
      setRail(null);
      return;
    }
    const sync = () => {
      setRail(document.getElementById(CHAT_HISTORY_RAIL_ID));
    };
    sync();
    // Layout mode / route swaps remount or clear the rail after paint.
    const raf = window.requestAnimationFrame(sync);
    const t = window.setTimeout(sync, 0);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [isProjectLayout, pathname]);

  return rail;
}
