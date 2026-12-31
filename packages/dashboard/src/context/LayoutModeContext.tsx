import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  useLayoutModeStore,
  type LayoutModeContextValue,
} from "../stores/layoutModeStore";

const selectAllLayoutMode = (
  s: LayoutModeContextValue,
): LayoutModeContextValue => ({
  layoutMode: s.layoutMode,
  setLayoutMode: s.setLayoutMode,
});

export function LayoutModeProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useLayoutMode<T = LayoutModeContextValue>(
  selector: (state: LayoutModeContextValue) => T = selectAllLayoutMode as (
    state: LayoutModeContextValue,
  ) => T,
): T {
  return useLayoutModeStore(useShallow(selector));
}
