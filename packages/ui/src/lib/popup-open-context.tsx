import { createContext, useContext } from "react";

/**
 * Tracks whether an enclosing popup (Menu, Dropdown, Popover, Popconfirm)
 * is currently open so descendant Tooltip triggers suppress themselves
 * (`open={tipOpen && !popupOpen}`) and never overlap the open popup.
 *
 * Popup content portals reset this context back to `false` so tooltips
 * inside the opened popup itself continue to work normally.
 */
export const PopupOpenContext = createContext(false);

export function usePopupOpen(): boolean {
  return useContext(PopupOpenContext);
}
