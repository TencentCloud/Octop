import { Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { InstalledPlugin } from "../../../api/modules/plugins";
import { formatPluginCounts } from "./pluginCounts";
import styles from "./index.module.less";

type PluginTool = NonNullable<InstalledPlugin["tools"]>[number];

/** Installed-plugin contributions: counts, then the tool list when present. */
export function PluginCapabilities({
  tools,
  skills,
  hooks,
  uiWindows,
}: {
  tools?: PluginTool[] | null;
  skills?: string[] | null;
  hooks?: number | null;
  uiWindows?: number | null;
}) {
  const { t } = useTranslation();
  const summary = formatPluginCounts(
    {
      tools: tools ?? undefined,
      skills: skills ?? undefined,
      hooks: hooks ?? undefined,
      ui_windows: uiWindows ?? 0,
    },
    t,
  );
  const listed = tools ?? [];
  if (!summary) return null;

  return (
    <section className={styles.drawerSection}>
      <h4 className={styles.drawerSectionTitle}>{t("plugins.provides")}</h4>
      <p className={styles.capabilitySummary}>{summary}</p>
      {listed.length > 0 ? (
        <div className={styles.detailTools}>
          {listed.map((tool) => (
            <div key={tool.name} className={styles.detailToolItem}>
              <span className={styles.detailToolIcon} aria-hidden>
                <Wrench size={15} />
              </span>
              <div className={styles.detailToolMeta}>
                <div className={styles.detailToolName}>{tool.name}</div>
                {tool.description ? (
                  <div className={styles.detailToolDesc}>
                    {tool.description}
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
