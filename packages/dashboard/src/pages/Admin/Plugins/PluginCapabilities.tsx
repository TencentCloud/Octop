import { Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { InstalledPlugin } from "../../../api/modules/plugins";
import { formatPluginCounts } from "./pluginCounts";
import {
  PLUGIN_DETAIL_TOOLS_CLASS,
  PLUGIN_DETAIL_TOOL_DESC_CLASS,
  PLUGIN_DETAIL_TOOL_ICON_CLASS,
  PLUGIN_DETAIL_TOOL_ITEM_CLASS,
  PLUGIN_DETAIL_TOOL_META_CLASS,
  PLUGIN_DETAIL_TOOL_NAME_CLASS,
  PLUGIN_DRAWER_SECTION_CLASS,
  PLUGIN_DRAWER_SECTION_TITLE_CLASS,
} from "./pluginStyles";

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
    <section className={PLUGIN_DRAWER_SECTION_CLASS}>
      <h4 className={PLUGIN_DRAWER_SECTION_TITLE_CLASS}>
        {t("plugins.provides")}
      </h4>
      <p className="m-0 text-[13px] leading-[1.6] text-foreground">
        {summary}
      </p>
      {listed.length > 0 ? (
        <div className={PLUGIN_DETAIL_TOOLS_CLASS}>
          {listed.map((tool) => (
            <div key={tool.name} className={PLUGIN_DETAIL_TOOL_ITEM_CLASS}>
              <span className={PLUGIN_DETAIL_TOOL_ICON_CLASS} aria-hidden>
                <Wrench size={15} />
              </span>
              <div className={PLUGIN_DETAIL_TOOL_META_CLASS}>
                <div className={PLUGIN_DETAIL_TOOL_NAME_CLASS}>{tool.name}</div>
                {tool.description ? (
                  <div className={PLUGIN_DETAIL_TOOL_DESC_CLASS}>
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
