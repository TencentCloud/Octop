import { useEffect, useEffectEvent } from "react";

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
 * Bound once on `window` (rails are shell-level, not per page) and read via
 * `useEffectEvent` so a handler that closes over fresh state never needs the
 * listener to be re-bound.
 */
export function useRailShortcuts(handlers: RailShortcutHandlers): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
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

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
