import { create } from "zustand";
import {
  loadLayoutMode,
  saveLayoutMode,
  type LayoutMode,
} from "../layouts/layoutModeStorage";

export interface LayoutModeContextValue {
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
}

export const useLayoutModeStore = create<LayoutModeContextValue>()((set) => ({
  layoutMode: loadLayoutMode(),
  setLayoutMode: (layoutMode) => {
    saveLayoutMode(layoutMode);
    set({ layoutMode });
  },
}));
