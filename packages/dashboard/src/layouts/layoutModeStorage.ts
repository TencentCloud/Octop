/** App chrome layout: classic (dual rail) vs project (workspace-grouped single rail). */
export type LayoutMode = "classic" | "project";

export const LAYOUT_MODE_KEY = "octop:layout-mode";

export function loadLayoutMode(): LayoutMode {
  try {
    const raw = localStorage.getItem(LAYOUT_MODE_KEY);
    if (raw === "project" || raw === "classic") return raw;
    // Seamlessly upgrade legacy minimal-mode users into project mode.
    if (raw === "minimal") {
      localStorage.setItem(LAYOUT_MODE_KEY, "project");
      return "project";
    }
  } catch {
    /* ignore */
  }
  return "classic";
}

export function saveLayoutMode(mode: LayoutMode): void {
  try {
    localStorage.setItem(LAYOUT_MODE_KEY, mode);
  } catch {
    /* ignore */
  }
}
