import { useEventListener } from "ahooks";

import {
  isComposingKeyEvent,
  matchRailShortcut,
  shouldIgnoreRailShortcut,
} from "../utils/railShortcuts";

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

export interface RailShortcutHandlers {
  onToggleNav: () => void;
  onToggleHistory: () => void;
}

/**
 * Wire ⇧⌘B / ⌘B to the two rails.
 *
 * Bound once on `window` (rails are shell-level, not per page).
 */
export function useRailShortcuts(handlers: RailShortcutHandlers): void {
  useEventListener("keydown", (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (isComposingKeyEvent(event)) return;
    const action = matchRailShortcut(event);
    if (!action) return;
    const hasOpenDialog = Boolean(document.querySelector(DIALOG_SELECTOR));
    if (shouldIgnoreRailShortcut(event.target, hasOpenDialog)) return;
    event.preventDefault();
    if (action === "toggle-nav") handlers.onToggleNav();
    else handlers.onToggleHistory();
  });
}
