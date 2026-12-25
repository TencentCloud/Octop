import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Spin, Switch, Tooltip, cn } from "@octop/ui";
import { EmptyState } from "@/components/EmptyState";
import PillScroller from "@/components/PillScroller";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { agentToolsApi, type ToolSettingsItem } from "@/api/modules/agentTools";
import { pluginsApi, type AgentPlugin } from "@/api/modules/plugins";
import { builtinToolIcon } from "@/utils/builtinToolIcons";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import { PluginIconView } from "@/components/plugins/PluginIconView";
import { PluginGroupTag } from "@/components/plugins/PluginGroupTag";
import {
  PLUGIN_GROUP_ORDER,
  isKnownPluginGroup,
} from "@/components/plugins/pluginGroups";
import {
  PLUGIN_CARD_DISABLED_CLASS,
  PLUGIN_CARD_GRID_CLASS,
  PLUGIN_DETAIL_TOOL_ACTIONS_CLASS,
  PLUGIN_DETAIL_TOOL_DESC_CLASS,
  PLUGIN_DETAIL_TOOL_ITEM_CLASS,
  PLUGIN_DETAIL_TOOL_ITEM_OFF_CLASS,
  PLUGIN_DETAIL_TOOL_META_CLASS,
  PLUGIN_DETAIL_TOOL_NAME_ROW_CLASS,
  PLUGIN_GROUP_TABS_WRAP_CLASS,
} from "@/components/plugins/pluginStyles";

const PANEL_CLASS =
  "flex h-full flex-col gap-5 overflow-auto pr-3 pb-2 max-md:pr-0";
const BUILTIN_PANEL_CLASS = "flex flex-col gap-4 pr-3 pb-4 max-md:pr-0";
const HINT_CLASS =
  "mt-2 mb-0 shrink-0 text-[13px] leading-normal text-muted-foreground";
const UNAVAILABLE_BADGE_CLASS =
  "shrink-0 rounded-full border border-warning/35 bg-warning/10 px-[7px] py-px text-xs leading-[18px] font-medium text-warning";
const TOOL_CARD_CLASS =
  "[--tool-accent:#64748b] flex min-h-17 min-w-0 items-center gap-3 rounded-[12px] border border-border bg-card py-3.5 pr-3.5 pl-3 transition-[border-color,box-shadow] duration-180 hover:border-[color-mix(in_srgb,var(--tool-accent)_28%,var(--border))] hover:shadow-sm";
const TOOL_ICON_CLASS =
  "flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-[color-mix(in_srgb,var(--tool-accent)_14%,var(--popover))] text-(--tool-accent) dark:bg-[color-mix(in_srgb,var(--tool-accent)_22%,var(--popover))] dark:text-[color-mix(in_srgb,var(--tool-accent)_88%,#fff)]";

const GROUP_ALL = "all";

const CATEGORY_ORDER = [
  "filesystem",
  "orchestration",
  "interaction",
  "web",
  "media",
  "memory",
  "cron",
  "knowledge",
  "mobile",
  "teams",
  "misc",
] as const;

/** Icon square fill per category. */
const CATEGORY_ACCENT: Record<string, string> = {
  filesystem: "#3B82F6",
  orchestration: "#8B5CF6",
  interaction: "#14B8A6",
  web: "#22C55E",
  media: "#EC4899",
  memory: "#F59E0B",
  cron: "#6366F1",
  knowledge: "#10B981",
  mobile: "#0EA5E9",
  teams: "#F97316",
  misc: "#64748B",
};

type PluginMeta = {
  name: string;
  icon: string | null;
  group: string | null;
  description: string | null;
};

function toolKey(tool: ToolSettingsItem): string {
  return tool.source === "plugin"
    ? `plugin:${tool.plugin_id ?? ""}:${tool.name}`
    : `builtin:${tool.name}`;
}

/** Prefer API label, else a short phrase from description (not snake_case id). */
function pluginToolTitle(tool: ToolSettingsItem): string {
  if (tool.label && tool.label !== tool.name) return tool.label;
  // Label may already be the CJK registration name.
  if (tool.label && !/^[a-zA-Z0-9_-]+$/.test(tool.label)) return tool.label;
  const desc = tool.description?.trim();
  if (desc) {
    const stripped = desc.replace(/^\[原名:\s*.+?\]\s*/, "");
    const phrase = stripped.split(/[，,。！？.!?\n]/)[0]?.trim();
    if (phrase && phrase.length >= 2 && phrase.length <= 36) return phrase;
  }
  return tool.label || tool.name;
}

interface ToolsPanelProps {
  agentId: string | null;
  /** Which tool source to show. Defaults to built-in. */
  source?: "builtin" | "plugin";
  /** Managed experts only list tools Octop can attach. */
  managed?: boolean;
  /** Optional content rendered inside the built-in tools scroll area under the hint. */
  header?: ReactNode;
}

/**
 * Tools enable/disable surface shared by Personalization and Experts.
 */
export default function ToolsPanel({
  agentId,
  source = "builtin",
  managed = false,
  header,
}: ToolsPanelProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [tools, setTools] = useState<ToolSettingsItem[]>([]);
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>({});
  const [pluginMeta, setPluginMeta] = useState<Record<string, PluginMeta>>({});
  const [activeGroup, setActiveGroup] = useState<string>(GROUP_ALL);

  const applyTools = useCallback(
    (all: ToolSettingsItem[]) => {
      const filtered = all.filter((tool) => tool.source === source);
      setTools(filtered);
      const next: Record<string, boolean> = {};
      for (const tool of filtered) {
        next[toolKey(tool)] = tool.enabled;
      }
      setEnabledMap(next);
    },
    [source],
  );

  const applyPluginMeta = useCallback((plugins: AgentPlugin[]) => {
    const next: Record<string, PluginMeta> = {};
    for (const plugin of plugins) {
      next[plugin.id] = {
        name: (plugin.name || plugin.id).trim() || plugin.id,
        icon: plugin.icon?.trim() || null,
        group: plugin.group?.trim() || null,
        description: plugin.description?.trim() || null,
      };
    }
    setPluginMeta(next);
  }, []);

  const load = useCallback(async () => {
    if (!agentId) {
      setTools([]);
      setEnabledMap({});
      setPluginMeta({});
      return;
    }
    setLoading(true);
    try {
      if (source === "plugin") {
        const [toolsRes, pluginsRes] = await Promise.all([
          agentToolsApi.get(agentId),
          pluginsApi.listAgentPlugins(agentId),
        ]);
        applyTools(toolsRes.tools);
        applyPluginMeta(pluginsRes.plugins);
      } else {
        const res = await agentToolsApi.get(agentId);
        applyTools(res.tools);
        setPluginMeta({});
      }
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("toolSettings.loadFailed"),
      );
      setTools([]);
      setEnabledMap({});
      setPluginMeta({});
    } finally {
      setLoading(false);
    }
  }, [agentId, applyPluginMeta, applyTools, source, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const builtinGroups = useMemo(() => {
    if (source !== "builtin") return [];
    const byCategory = new Map<string, ToolSettingsItem[]>();
    for (const tool of tools) {
      const list = byCategory.get(tool.category) ?? [];
      list.push(tool);
      byCategory.set(tool.category, list);
    }
    const ordered = CATEGORY_ORDER.filter((c) => byCategory.has(c));
    const extras = [...byCategory.keys()]
      .filter(
        (c) => !CATEGORY_ORDER.includes(c as (typeof CATEGORY_ORDER)[number]),
      )
      .sort();
    return [...ordered, ...extras].map((category) => ({
      key: category,
      title: t(`toolSettings.categories.${category}`, {
        defaultValue: category,
      }),
      tools: byCategory.get(category) ?? [],
    }));
  }, [source, tools, t]);

  const pluginGroups = useMemo(() => {
    if (source !== "plugin") return [];
    const byPlugin = new Map<
      string,
      {
        id: string;
        name: string;
        icon: string | null;
        group: string | null;
        description: string | null;
        tools: ToolSettingsItem[];
      }
    >();
    for (const tool of tools) {
      const id = tool.plugin_id?.trim() || "unknown";
      const meta = pluginMeta[id];
      const name = meta?.name || tool.plugin_name?.trim() || id;
      const icon = meta?.icon ?? tool.plugin_icon?.trim() ?? null;
      const group = meta?.group ?? null;
      const description = meta?.description ?? null;
      const existing = byPlugin.get(id);
      if (existing) {
        existing.tools.push(tool);
        if (!existing.icon && icon) existing.icon = icon;
        if (!existing.group && group) existing.group = group;
        if (existing.name === id && name !== id) existing.name = name;
        if (!existing.description && description) {
          existing.description = description;
        }
      } else {
        byPlugin.set(id, {
          id,
          name,
          icon,
          group,
          description,
          tools: [tool],
        });
      }
    }
    return [...byPlugin.values()].sort((a, b) => {
      const ai = PLUGIN_GROUP_ORDER.indexOf(
        a.group as (typeof PLUGIN_GROUP_ORDER)[number],
      );
      const bi = PLUGIN_GROUP_ORDER.indexOf(
        b.group as (typeof PLUGIN_GROUP_ORDER)[number],
      );
      const ag = ai >= 0 ? ai : PLUGIN_GROUP_ORDER.length;
      const bg = bi >= 0 ? bi : PLUGIN_GROUP_ORDER.length;
      if (ag !== bg) return ag - bg;
      return a.name.localeCompare(b.name, "zh");
    });
  }, [pluginMeta, source, tools]);

  const handleToggle = async (tool: ToolSettingsItem, enabled: boolean) => {
    if (!agentId || !tool.disableable) return;
    // Globally disabled plugins stay unavailable — don't persist a false "on".
    if (tool.available === false && enabled) return;
    const key = toolKey(tool);
    const prev = enabledMap[key] ?? tool.enabled;
    setEnabledMap((cur) => ({ ...cur, [key]: enabled }));
    setSavingKey(key);
    try {
      const res = await agentToolsApi.patch(agentId, tool.name, {
        enabled,
        source: tool.source,
        plugin_id: tool.plugin_id ?? undefined,
      });
      applyTools(res.tools);
    } catch (err) {
      setEnabledMap((cur) => ({ ...cur, [key]: prev }));
      message.error(
        err instanceof Error ? err.message : t("toolSettings.saveFailed"),
      );
    } finally {
      setSavingKey(null);
    }
  };

  const renderSwitch = (tool: ToolSettingsItem) => {
    const key = toolKey(tool);
    const checked = enabledMap[key] ?? tool.enabled;
    const switchEl = (
      <Switch
        size="small"
        checked={checked && tool.available !== false}
        disabled={
          !tool.disableable || tool.available === false || savingKey === key
        }
        loading={savingKey === key}
        onChange={(value) => void handleToggle(tool, value)}
        onClick={(_, e) => e.stopPropagation()}
      />
    );
    if (!tool.disableable) {
      return (
        <Tooltip title={t("toolSettings.criticalHint")}>
          <span>{switchEl}</span>
        </Tooltip>
      );
    }
    return switchEl;
  };

  if (!agentId) {
    return (
      <EmptyState
        variant="mascot"
        description={t("skills.noAgentSelected")}
        className="pt-8"
      />
    );
  }

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Spin />
      </div>
    );
  }

  if (tools.length === 0) {
    return (
      <EmptyState
        variant="mascot"
        description={
          source === "plugin"
            ? t("toolSettings.emptyPlugin")
            : t("toolSettings.empty")
        }
      />
    );
  }

  if (source === "plugin") {
    const groupOptions = (() => {
      const present = new Set<string>();
      for (const row of pluginGroups) {
        const g = (row.group || "").trim().toLowerCase();
        if (g) present.add(g);
      }
      const ordered = PLUGIN_GROUP_ORDER.filter((g) => present.has(g));
      const extras = [...present]
        .filter((g) => !isKnownPluginGroup(g))
        .sort((a, b) => a.localeCompare(b));
      return [
        { value: GROUP_ALL, label: t("plugins.groupAll") },
        ...ordered.map((g) => ({
          value: g,
          label: t(`plugins.groups.${g}`),
        })),
        ...extras.map((g) => ({
          value: g,
          label: t("plugins.groupUnknown"),
        })),
      ];
    })();
    const filteredGroups =
      activeGroup === GROUP_ALL
        ? pluginGroups
        : pluginGroups.filter(
            (row) => (row.group || "").trim().toLowerCase() === activeGroup,
          );

    return (
      <div className={PANEL_CLASS}>
        <p className={HINT_CLASS}>{t("toolSettings.hintPlugin")}</p>
        {groupOptions.length > 1 ? (
          <PillScroller
            className={PLUGIN_GROUP_TABS_WRAP_CLASS}
            options={groupOptions}
            active={activeGroup}
            onSelect={setActiveGroup}
            prevLabel={t("experts.marketScenePrev")}
            nextLabel={t("experts.marketSceneNext")}
          />
        ) : null}
        {filteredGroups.length === 0 ? (
          <EmptyState variant="mascot" description={t("plugins.emptyGroup")} />
        ) : (
          <OctopCardGrid className={PLUGIN_CARD_GRID_CLASS}>
            {filteredGroups.map((group) => {
              const anyUnavailable = group.tools.some(
                (tool) => tool.available === false,
              );
              const desc =
                group.description ||
                t("toolSettings.pluginToolCount", {
                  count: group.tools.length,
                });
              return (
                <OctopCard
                  key={group.id}
                  className={cn(anyUnavailable && PLUGIN_CARD_DISABLED_CLASS)}
                >
                  <OctopCardHeader>
                    <OctopCardIcon style={{ background: "transparent" }}>
                      <PluginIconView icon={group.icon} size={44} />
                    </OctopCardIcon>
                    <OctopCardTitleBlock>
                      <OctopCardNameRow>
                        <OctopCardName>{group.name}</OctopCardName>
                        <PluginGroupTag group={group.group} />
                      </OctopCardNameRow>
                      <OctopCardId
                        value={group.id}
                        label={t("skills.idLabel")}
                        copyTitle={t("skills.copyId")}
                      />
                    </OctopCardTitleBlock>
                  </OctopCardHeader>
                  <OctopCardDesc title={desc}>{desc}</OctopCardDesc>
                  <div className="mx-4 mt-3 mb-4 flex flex-col gap-2">
                    {group.tools.map((tool) => {
                      const key = toolKey(tool);
                      const title = pluginToolTitle(tool);
                      const showDesc =
                        !!tool.description &&
                        tool.description !== title &&
                        !tool.description.startsWith(`[原名: ${title}]`);
                      return (
                        <div
                          key={key}
                          className={cn(
                            PLUGIN_DETAIL_TOOL_ITEM_CLASS,
                            tool.available === false &&
                              PLUGIN_DETAIL_TOOL_ITEM_OFF_CLASS,
                          )}
                        >
                          <div className={PLUGIN_DETAIL_TOOL_META_CLASS}>
                            <div className={PLUGIN_DETAIL_TOOL_NAME_ROW_CLASS}>
                              <span
                                className="truncate text-[13px] leading-[1.35] font-semibold text-foreground"
                                title={title}
                              >
                                {title}
                              </span>
                              {tool.available === false ? (
                                <Tooltip
                                  title={t("toolSettings.unavailableHint")}
                                >
                                  <span className={UNAVAILABLE_BADGE_CLASS}>
                                    {t("toolSettings.unavailable")}
                                  </span>
                                </Tooltip>
                              ) : null}
                            </div>
                            {showDesc ? (
                              <div
                                className={PLUGIN_DETAIL_TOOL_DESC_CLASS}
                                title={tool.description ?? undefined}
                              >
                                {tool.description?.replace(
                                  /^\[原名:\s*.+?\]\s*/,
                                  "",
                                )}
                              </div>
                            ) : null}
                          </div>
                          <div className={PLUGIN_DETAIL_TOOL_ACTIONS_CLASS}>
                            {renderSwitch(tool)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </OctopCard>
              );
            })}
          </OctopCardGrid>
        )}
      </div>
    );
  }

  return (
    <div className={BUILTIN_PANEL_CLASS}>
      <p className={HINT_CLASS}>
        {t(managed ? "toolSettings.hintManaged" : "toolSettings.hint")}
      </p>
      {header}
      <div className="flex flex-col gap-7">
        {builtinGroups.map((group) => (
          <section key={group.key} className="min-w-0">
            <h3 className="mt-0 mr-0 mb-3.5 ml-0 text-[15px] leading-[1.3] font-bold tracking-[-0.01em] text-foreground">
              {group.title}
            </h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-3 gap-y-4 max-md:grid-cols-1 max-md:gap-3">
              {group.tools.map((tool) => {
                const key = toolKey(tool);
                const accent =
                  CATEGORY_ACCENT[tool.category] ?? CATEGORY_ACCENT.misc;
                const Icon = builtinToolIcon(tool.name);
                return (
                  <div
                    key={key}
                    className={cn(
                      TOOL_CARD_CLASS,
                      tool.available === false &&
                        "opacity-[0.58] hover:opacity-[0.78]",
                    )}
                    style={
                      {
                        "--tool-accent": accent,
                      } as CSSProperties
                    }
                  >
                    <div className={TOOL_ICON_CLASS} aria-hidden>
                      <Icon size={18} strokeWidth={2.2} />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <div
                          className="truncate text-sm leading-[1.3] font-semibold text-foreground"
                          title={tool.label}
                        >
                          {tool.label}
                        </div>
                        {tool.available === false ? (
                          <Tooltip title={t("toolSettings.unavailableHint")}>
                            <span className={UNAVAILABLE_BADGE_CLASS}>
                              {t("toolSettings.unavailable")}
                            </span>
                          </Tooltip>
                        ) : null}
                      </div>
                      <div
                        className="truncate font-[ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-xs leading-[1.35] text-muted-foreground"
                        title={tool.name}
                      >
                        {tool.name}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center">
                      {renderSwitch(tool)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
