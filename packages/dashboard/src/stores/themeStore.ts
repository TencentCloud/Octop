import { create } from "zustand";
import {
  defaultAppearance,
  loadAppearanceOnBoot,
  readStoredAppearance,
  writeStoredAppearance,
  type ThemePreference,
} from "../styles/appearanceStorage";
import {
  customPaletteCssVars,
  normalizeHexColor,
  type ThemePalette,
} from "../styles/themePalettes";

export type { ThemePreference, ThemePalette };
export type ThemeMode = "light" | "dark";

export interface ThemeContextValue {
  /** The resolved mode applied to the UI */
  mode: ThemeMode;
  /** The user's preference (may be "system") */
  preference: ThemePreference;
  /** Set preference */
  setPreference: (p: ThemePreference) => void;
  /** Brand color palette (orthogonal to light/dark) */
  palette: ThemePalette;
  /** Set brand palette */
  setPalette: (p: ThemePalette) => void;
  /** Brand hex for the "custom" palette */
  customColor: string;
  /** Set the custom brand hex (also switches palette to "custom") */
  setCustomColor: (hex: string) => void;
  /** Legacy toggle kept for backward compat (cycles light/dark) */
  toggle: () => void;
  /** Whether the current mode is considered "dark" */
  isDark: boolean;
  /** Load the signed-in user's palette. ``null`` restores the shared boot theme. */
  bindUser: (userId: number | null) => void;
}

export interface ThemeStoreState extends ThemeContextValue {
  userId: number | null;
  syncSystemPreference: (prefersDark: boolean) => void;
  applyToDom: () => void;
}

function resolveMode(pref: ThemePreference): ThemeMode {
  if (pref === "system") {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    }
    return "light";
  }
  return pref;
}

export function isDarkMode(mode: ThemeMode): boolean {
  return mode === "dark";
}

function applyThemeToDom(state: {
  mode: ThemeMode;
  palette: ThemePalette;
  customColor: string;
}): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-palette", state.palette);
  document.documentElement.setAttribute("data-theme", state.mode);

  if (state.palette === "custom") {
    const el =
      document.getElementById("octop-custom-palette") ??
      (() => {
        const node = document.createElement("style");
        node.id = "octop-custom-palette";
        document.head.appendChild(node);
        return node;
      })();
    const normalized = normalizeHexColor(state.customColor);
    if (normalized) {
      el.textContent = `${customPaletteCssVars(
        normalized,
        state.mode === "dark",
      )}\n${customPaletteCssVars(normalized, state.mode !== "dark")}`;
    }
  }

  const themeColor = state.mode === "dark" ? "#1a1c28" : "#ffffff";
  document
    .querySelectorAll<HTMLMetaElement>("meta[name='theme-color']")
    .forEach((el) => {
      el.content = themeColor;
    });
}

function readInitialAppearance() {
  if (typeof window === "undefined") return defaultAppearance();
  try {
    return loadAppearanceOnBoot();
  } catch {
    return defaultAppearance();
  }
}

const initial = readInitialAppearance();
const initialMode = resolveMode(initial.preference);
applyThemeToDom({
  mode: initialMode,
  palette: initial.palette,
  customColor: initial.customColor ?? "",
});

export const useThemeStore = create<ThemeStoreState>()((set, get) => {
  const commit = (
    next: {
      preference: ThemePreference;
      palette: ThemePalette;
      customColor: string;
    },
    userId: number | null,
    persist = true,
  ) => {
    const mode = resolveMode(next.preference);
    if (persist && typeof window !== "undefined") {
      writeStoredAppearance(next, userId);
    }
    applyThemeToDom({
      mode,
      palette: next.palette,
      customColor: next.customColor,
    });
    set({
      ...next,
      mode,
      isDark: isDarkMode(mode),
      userId,
    });
  };

  return {
    mode: initialMode,
    preference: initial.preference,
    palette: initial.palette,
    customColor: initial.customColor ?? "",
    isDark: isDarkMode(initialMode),
    userId: null,

    setPreference: (preference) => {
      const s = get();
      commit(
        { preference, palette: s.palette, customColor: s.customColor },
        s.userId,
      );
    },

    setPalette: (palette) => {
      const s = get();
      commit(
        { preference: s.preference, palette, customColor: s.customColor },
        s.userId,
      );
    },

    setCustomColor: (hex) => {
      const normalized = normalizeHexColor(hex);
      if (!normalized) return;
      const s = get();
      commit(
        {
          preference: s.preference,
          palette: "custom",
          customColor: normalized,
        },
        s.userId,
      );
    },

    toggle: () => {
      const s = get();
      const preference: ThemePreference =
        s.preference === "light"
          ? "dark"
          : s.preference === "dark"
            ? "light"
            : s.mode === "light"
              ? "dark"
              : "light";
      commit(
        { preference, palette: s.palette, customColor: s.customColor },
        s.userId,
      );
    },

    bindUser: (userId) => {
      const previous = get().userId;
      if (previous === userId) return;
      if (userId == null) {
        if (previous != null) {
          const defaults = defaultAppearance();
          commit(
            {
              preference: defaults.preference,
              palette: defaults.palette,
              customColor: defaults.customColor ?? "",
            },
            null,
            true,
          );
          return;
        }
        set({ userId: null });
        return;
      }
      const stored = readStoredAppearance(userId);
      commit(
        {
          preference: stored.preference,
          palette: stored.palette,
          customColor: stored.customColor ?? "",
        },
        userId,
        true,
      );
    },

    syncSystemPreference: (prefersDark) => {
      const s = get();
      if (s.preference !== "system") return;
      const mode: ThemeMode = prefersDark ? "dark" : "light";
      if (mode === s.mode) return;
      applyThemeToDom({
        mode,
        palette: s.palette,
        customColor: s.customColor,
      });
      set({ mode, isDark: isDarkMode(mode) });
    },

    applyToDom: () => {
      const s = get();
      applyThemeToDom({
        mode: s.mode,
        palette: s.palette,
        customColor: s.customColor,
      });
    },
  };
});
