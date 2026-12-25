import { create } from "zustand";
import {
  loadLayoutMode,
  loadMinimalNavPane,
  loadMinimalNewUiPreview,
  saveLayoutMode,
  saveMinimalNavPane,
  saveMinimalNewUiPreview,
  type LayoutMode,
  type MinimalNavPane,
} from "../layouts/layoutModeStorage";

export interface LayoutModeContextValue {
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
  /** Lower pane in minimal layout (settings vs records). Ignored in classic. */
  minimalPane: MinimalNavPane;
  setMinimalPane: (pane: MinimalNavPane) => void;
  /** Preview the project-based workspace UI while in minimal layout. */
  minimalNewUiPreview: boolean;
  setMinimalNewUiPreview: (enabled: boolean) => void;
}

export const useLayoutModeStore = create<LayoutModeContextValue>()((set) => ({
  layoutMode: loadLayoutMode(),
  setLayoutMode: (layoutMode) => {
    saveLayoutMode(layoutMode);
    set({ layoutMode });
  },
  minimalPane: loadMinimalNavPane(),
  setMinimalPane: (minimalPane) => {
    saveMinimalNavPane(minimalPane);
    set({ minimalPane });
  },
  minimalNewUiPreview: loadMinimalNewUiPreview(),
  setMinimalNewUiPreview: (minimalNewUiPreview) => {
    saveMinimalNewUiPreview(minimalNewUiPreview);
    set({ minimalNewUiPreview });
  },
}));
