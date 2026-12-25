import { useEffect, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  isDarkMode,
  useThemeStore,
  type ThemeContextValue,
  type ThemeMode,
  type ThemePalette,
  type ThemePreference,
} from "../stores/themeStore";

export type { ThemePreference, ThemeMode, ThemePalette };
export { isDarkMode };

const selectAllTheme = (s: ThemeContextValue): ThemeContextValue => ({
  mode: s.mode,
  preference: s.preference,
  setPreference: s.setPreference,
  palette: s.palette,
  setPalette: s.setPalette,
  customColor: s.customColor,
  setCustomColor: s.setCustomColor,
  toggle: s.toggle,
  isDark: s.isDark,
  bindUser: s.bindUser,
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const preference = useThemeStore((s) => s.preference);

  useEffect(() => {
    useThemeStore.getState().applyToDom();
  }, []);

  // Listen for system color scheme changes when preference is "system"
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      if (preference === "system") {
        useThemeStore.getState().syncSystemPreference(mq.matches);
      }
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [preference]);

  return <>{children}</>;
}

export function useTheme<T = ThemeContextValue>(
  selector: (state: ThemeContextValue) => T = selectAllTheme as (
    state: ThemeContextValue,
  ) => T,
): T {
  return useThemeStore(useShallow(selector));
}
