import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME,
  SEAMLESS_THEME_KEY,
  getTerminalTheme,
} from "./terminalThemes";

describe("terminalThemes", () => {
  it("defaults to seamless adaptive theme matching Kettu palette", () => {
    expect(DEFAULT_THEME).toBe(SEAMLESS_THEME_KEY);
    expect(SEAMLESS_THEME_KEY).toBe("auto");

    const dark = getTerminalTheme(null, true);
    expect(dark.key).toBe("auto");
    expect(dark.isDark).toBe(true);
    expect(dark.theme.background).toBe("rgba(0, 0, 0, 0)");
    expect(dark.theme.green).toBe("#84d4aa");
    expect(dark.theme.cyan).toBe("#9be2f1");

    const light = getTerminalTheme("auto", false);
    expect(light.key).toBe("auto");
    expect(light.isDark).toBe(false);
    expect(light.theme.background).toBe("rgba(0, 0, 0, 0)");
  });

  it("still resolves explicit opaque themes", () => {
    expect(getTerminalTheme("dracula", true).key).toBe("dracula");
    expect(getTerminalTheme("tokyo-night", false).key).toBe("tokyo-night");
  });
});
