import { createStore } from "zustand/vanilla";
import type { DesktopChromeStyle } from "../utils/desktopChrome";

export interface DesktopChromeStoreState {
  style: DesktopChromeStyle | null;
}

export function createDesktopChromeStore(
  initialStyle: DesktopChromeStyle | null = null,
) {
  return createStore<DesktopChromeStoreState>()(() => ({
    style: initialStyle,
  }));
}

export type DesktopChromeStoreApi = ReturnType<typeof createDesktopChromeStore>;

export const desktopChromeStore = createDesktopChromeStore(null);
