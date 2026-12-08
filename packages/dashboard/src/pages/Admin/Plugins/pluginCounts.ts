import type { TFunction } from "i18next";

import type { InstalledPlugin } from "../../../api/modules/plugins";

/** Non-zero contributions, e.g. "1 个工具 · 2 个技能". Empty when nothing is registered. */
export function formatPluginCounts(
  row: Pick<
    InstalledPlugin,
    "tools" | "skills" | "hooks" | "ui_windows" | "ui" | "apps"
  >,
  t: TFunction,
): string {
  const parts: string[] = [];
  const toolCount = row.tools?.length ?? 0;
  const skillCount = row.skills?.length ?? 0;
  const hookCount = row.hooks ?? 0;
  const windowCount =
    typeof row.ui_windows === "number" ? row.ui_windows : row.ui?.entry ? 1 : 0;
  const appCount = row.apps?.length ?? 0;
  if (toolCount > 0) {
    parts.push(t("plugins.countTools", { count: toolCount }));
  }
  if (skillCount > 0) {
    parts.push(t("plugins.countSkills", { count: skillCount }));
  }
  if (hookCount > 0) {
    parts.push(t("plugins.countHooks", { count: hookCount }));
  }
  if (windowCount > 0) {
    parts.push(t("plugins.countWindows", { count: windowCount }));
  }
  if (appCount > 0) {
    parts.push(t("plugins.countApps", { count: appCount }));
  }
  return parts.join(" · ");
}
