import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  defaultAppearance,
  loadAppearanceOnBoot,
  readStoredAppearance,
  writeStoredAppearance,
  type ThemePreference,
} from "../styles/appearanceStorage";
import {
  DEFAULT_PALETTE,
  customPaletteCssVars,
  normalizeHexColor,
  type ThemePalette,
} from "../styles/themePalettes";

export type { ThemePreference };

export type ThemeMode = "light" | "dark";

export type { ThemePalette };

interface ThemeContextValue {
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
  /** Whether the current mode is considered "dark" for Ant Design */
  isDark: boolean;
  /** Load the signed-in user's palette. ``null`` restores the shared boot theme. */
  bindUser: (userId: number | null) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "light",
  preference: "system",
  setPreference: () => {},
  palette: DEFAULT_PALETTE,
  setPalette: () => {},
  customColor: "",
  setCustomColor: () => {},
  toggle: () => {},
  isDark: false,
  bindUser: () => {},
});

function resolveMode(pref: ThemePreference): ThemeMode {
  if (pref === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return pref;
}

export function isDarkMode(mode: ThemeMode): boolean {
  return mode === "dark";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    const stored = loadAppearanceOnBoot();
    document.documentElement.setAttribute("data-palette", stored.palette);
    document.documentElement.setAttribute(
      "data-theme",
      resolveMode(stored.preference),
    );
    return stored.preference;
  });

  const [palette, setPaletteState] = useState<ThemePalette>(() => {
    // loadAppearanceOnBoot is idempotent for the migrated JSON shape.
    return loadAppearanceOnBoot().palette;
  });

  const [customColor, setCustomColorState] = useState<string>(
    () => loadAppearanceOnBoot().customColor ?? "",
  );

  const [mode, setMode] = useState<ThemeMode>(() => resolveMode(preference));
  const userIdRef = useRef<number | null>(null);

  const bindUser = useCallback((userId: number | null) => {
    if (userIdRef.current === userId) return;
    const previous = userIdRef.current;
    userIdRef.current = userId;
    if (userId == null) {
      if (previous != null) {
        const defaults = defaultAppearance();
        setPreferenceState(defaults.preference);
        setPaletteState(defaults.palette);
        setCustomColorState(defaults.customColor ?? "");
        writeStoredAppearance(defaults, null);
      }
      return;
    }
    const stored = readStoredAppearance(userId);
    setPreferenceState(stored.preference);
    setPaletteState(stored.palette);
    setCustomColorState(stored.customColor ?? "");
  }, []);

  // Listen for system color scheme changes when preference is "system"
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      if (preference === "system") {
        setMode(mq.matches ? "dark" : "light");
      }
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [preference]);

  // Apply resolved mode when preference changes
  useEffect(() => {
    setMode(resolveMode(preference));
  }, [preference]);

  // Persist preference + palette together (mode is derived, not stored)
  useEffect(() => {
    writeStoredAppearance(
      { preference, palette, customColor },
      userIdRef.current,
    );
    document.documentElement.setAttribute("data-palette", palette);
  }, [preference, palette, customColor]);

  // Inject the runtime-derived CSS variables for the custom palette. The
  // style element is reused across renders; content updates on change.
  useEffect(() => {
    if (palette !== "custom") return;
    const el =
      document.getElementById("octop-custom-palette") ??
      (() => {
        const node = document.createElement("style");
        node.id = "octop-custom-palette";
        document.head.appendChild(node);
        return node;
      })();
    const normalized = normalizeHexColor(customColor);
    if (normalized) {
      el.textContent = `${customPaletteCssVars(
        normalized,
        mode === "dark",
      )}\n${customPaletteCssVars(normalized, mode !== "dark")}`;
    }
  }, [palette, customColor, mode]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", mode);

    // Keep the PWA theme-color meta tag in sync with the resolved mode so
    // the browser chrome (address bar, status bar, PWA title bar) matches.
    const themeColor = mode === "dark" ? "#1a1c28" : "#ffffff";
    document
      .querySelectorAll<HTMLMetaElement>("meta[name='theme-color']")
      .forEach((el) => {
        el.content = themeColor;
      });
  }, [mode]);

  const setPreference = useCallback((p: ThemePreference) => {
    setPreferenceState(p);
  }, []);

  const setPalette = useCallback((p: ThemePalette) => {
    setPaletteState(p);
  }, []);

  const setCustomColor = useCallback((hex: string) => {
    const normalized = normalizeHexColor(hex);
    if (normalized) {
      setCustomColorState(normalized);
      setPaletteState("custom");
    }
  }, []);

  const toggle = useCallback(() => {
    setPreferenceState((prev) => {
      if (prev === "light") return "dark";
      if (prev === "dark") return "light";
      return mode === "light" ? "dark" : "light";
    });
  }, [mode]);

  const contextValue = useMemo<ThemeContextValue>(
    () => ({
      mode,
      preference,
      setPreference,
      palette,
      setPalette,
      customColor,
      setCustomColor,
      toggle,
      isDark: isDarkMode(mode),
      bindUser,
    }),
    [
      mode,
      preference,
      setPreference,
      palette,
      setPalette,
      customColor,
      setCustomColor,
      toggle,
      bindUser,
    ],
  );

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
