import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Empty,
  Form,
  Input,
  InputNumber,
  Spin,
  Switch,
} from "@/ui";
import { EmptyState } from "../../../../components/EmptyState";
import PillScroller from "../../../../components/PillScroller";
import { Info, Settings2, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn, Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import {
  pluginsApi,
  type AgentPlugin,
  type AgentPluginTool,
  type AgentPluginsConfig,
  type PluginConfigField,
} from "../../../../api/modules/plugins";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../../components/OctopCard";
import { PluginIconView } from "../../../Admin/Plugins/PluginIconView";
import {
  PLUGIN_GROUP_ORDER,
  isKnownPluginGroup,
} from "../../../Admin/Plugins/pluginGroups";
import { message } from "../../../../utils/message";
import { apiErrorMessage } from "../../../../utils/apiError";
import {
  PLUGIN_CARD_DISABLED_CLASS,
  PLUGIN_CARD_GRID_CLASS,
  PLUGIN_DETAIL_TOOLS_CLASS,
  PLUGIN_DETAIL_TOOL_ACTIONS_CLASS,
  PLUGIN_DETAIL_TOOL_DESC_CLASS,
  PLUGIN_DETAIL_TOOL_ICON_CLASS,
  PLUGIN_DETAIL_TOOL_ITEM_CLASS,
  PLUGIN_DETAIL_TOOL_META_CLASS,
  PLUGIN_DETAIL_TOOL_NAME_CLASS,
  PLUGIN_GROUP_TABS_WRAP_CLASS,
} from "../../../Admin/Plugins/pluginStyles";

const GROUP_ALL = "all";

interface AgentPluginsPanelProps {
  agentId: string | null;
}

function toolsConfig(tools: AgentPluginTool[]): AgentPluginsConfig {
  const plugins: AgentPluginsConfig = {};
  for (const tool of tools) {
    const entry = (plugins[tool.plugin_id] ??= { tools: {} });
    entry.tools![tool.name] = {
      enabled: tool.enabled,
      config: { ...tool.config },
    };
  }
  return plugins;
}

function configField(field: PluginConfigField) {
  const props = {
    label: field.label || field.name,
    name: field.name,
    rules: field.required
      ? [{ required: true, message: field.label || field.name }]
      : undefined,
    extra: field.help,
  };
  if (field.type === "password") {
    return (
      <Form.Item key={field.name} {...props}>
        <Input.Password placeholder={field.placeholder} autoComplete="off" />
      </Form.Item>
    );
  }
  if (field.type === "number") {
    return (
      <Form.Item key={field.name} {...props}>
        <InputNumber
          style={{ width: "100%" }}
          placeholder={field.placeholder}
        />
      </Form.Item>
    );
  }
  return (
    <Form.Item key={field.name} {...props}>
      <Input placeholder={field.placeholder} />
    </Form.Item>
  );
}

export default function AgentPluginsPanel({ agentId }: AgentPluginsPanelProps) {
  const { t } = useTranslation();
  const [plugins, setPlugins] = useState<AgentPlugin[]>([]);
  const [tools, setTools] = useState<AgentPluginTool[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [configTool, setConfigTool] = useState<AgentPluginTool | null>(null);
  const [activeGroup, setActiveGroup] = useState<string>(GROUP_ALL);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    if (!agentId) {
      setPlugins([]);
      setTools([]);
      return;
    }
    setLoading(true);
    try {
      const [pluginResult, toolResult] = await Promise.all([
        pluginsApi.listAgentPlugins(agentId),
        pluginsApi.listAgentTools(agentId),
      ]);
      setPlugins(pluginResult.plugins);
      setTools(toolResult.tools);
    } catch (error) {
      message.error(apiErrorMessage(error, t("plugins.loadError"), t));
    } finally {
      setLoading(false);
    }
  }, [agentId, t]);

  useEffect(() => {
    // Defer to a microtask so the initial setLoading(true) inside `load`
    // doesn't run synchronously within the effect body.
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const detail = plugins.find((plugin) => plugin.id === detailId) ?? null;
  const detailTools = useMemo(
    () => tools.filter((tool) => tool.plugin_id === detailId),
    [detailId, tools],
  );

  const togglePlugin = async (plugin: AgentPlugin, enabled: boolean) => {
    if (!agentId || !plugin.global_enabled) return;
    setSaving(`plugin:${plugin.id}`);
    try {
      const result = await pluginsApi.patchAgentPlugins(agentId, {
        [plugin.id]: { enabled },
      });
      setPlugins(result.plugins);
      message.success(t("plugins.saved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("plugins.saveFailed"), t));
    } finally {
      setSaving(null);
    }
  };

  const persistTools = async (next: AgentPluginTool[]) => {
    if (!agentId) return;
    await pluginsApi.patchAgentTools(agentId, toolsConfig(next));
    setTools(next);
  };

  const toggleTool = async (tool: AgentPluginTool, enabled: boolean) => {
    const key = `tool:${tool.plugin_id}:${tool.name}`;
    setSaving(key);
    const next = tools.map((item) =>
      item.plugin_id === tool.plugin_id && item.name === tool.name
        ? { ...item, enabled }
        : item,
    );
    try {
      await persistTools(next);
      message.success(t("plugins.saved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("plugins.saveFailed"), t));
    } finally {
      setSaving(null);
    }
  };

  const openConfig = (tool: AgentPluginTool) => {
    setConfigTool(tool);
    form.setFieldsValue(tool.config);
  };

  const saveConfig = async () => {
    if (!configTool) return;
    const values = await form.validateFields();
    const key = `tool:${configTool.plugin_id}:${configTool.name}`;
    setSaving(key);
    try {
      await persistTools(
        tools.map((item) =>
          item.plugin_id === configTool.plugin_id &&
          item.name === configTool.name
            ? { ...item, config: values }
            : item,
        ),
      );
      setConfigTool(null);
      message.success(t("plugins.saved"));
    } catch (error) {
      message.error(apiErrorMessage(error, t("plugins.saveFailed"), t));
    } finally {
      setSaving(null);
    }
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
      <div className="flex min-h-[240px] items-center justify-center">
        <Spin />
      </div>
    );
  }
  if (plugins.length === 0) {
    return <EmptyState variant="mascot" description={t("plugins.noPlugins")} />;
  }

  const groupOptions = (() => {
    const present = new Set<string>();
    for (const row of plugins) {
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

  const filteredPlugins =
    activeGroup === GROUP_ALL
      ? plugins
      : plugins.filter(
          (row) => (row.group || "").trim().toLowerCase() === activeGroup,
        );

  return (
    <div className="h-full overflow-auto pt-0 pr-3 pb-1 pl-0 max-md:px-0 max-md:pt-0 max-md:pb-1">
      <div className="mt-0 mb-4 flex items-start gap-2 rounded-md border border-info/35 bg-info/10 px-3 py-2.5 text-[13px] leading-[1.6] text-muted-foreground">
        <Info size={15} className="mt-0.5 shrink-0 text-info" />
        <span>{t("plugins.agentPluginHint")}</span>
      </div>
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
      {filteredPlugins.length === 0 ? (
        <EmptyState variant="mascot" description={t("plugins.emptyGroup")} />
      ) : (
        <OctopCardGrid className={PLUGIN_CARD_GRID_CLASS}>
          {filteredPlugins.map((plugin) => {
            const desc = plugin.description || t("plugins.noDescription");
            const status = !plugin.global_enabled
              ? t("plugins.globallyDisabled")
              : plugin.enabled
              ? t("common.enabled")
              : t("common.disabled");
            const statusTone =
              plugin.global_enabled && plugin.enabled ? "success" : "neutral";
            return (
              <OctopCard
                key={plugin.id}
                clickable
                className={cn(!plugin.enabled && PLUGIN_CARD_DISABLED_CLASS)}
                onClick={() => setDetailId(plugin.id)}
              >
                <OctopCardHeader>
                  <OctopCardIcon style={{ background: "transparent" }}>
                    <PluginIconView icon={plugin.icon} size={44} />
                  </OctopCardIcon>
                  <OctopCardTitleBlock>
                    <OctopCardNameRow>
                      <OctopCardName>{plugin.name || plugin.id}</OctopCardName>
                      <OctopCardState tone={statusTone}>
                        {status}
                      </OctopCardState>
                    </OctopCardNameRow>
                    <OctopCardId
                      value={plugin.id}
                      label={t("skills.idLabel")}
                      copyTitle={t("skills.copyId")}
                    />
                  </OctopCardTitleBlock>
                  <OctopCardHeaderActions onClick={(e) => e.stopPropagation()}>
                    <Switch
                      size="small"
                      checked={plugin.enabled}
                      disabled={!plugin.global_enabled}
                      loading={saving === `plugin:${plugin.id}`}
                      onChange={(checked) => void togglePlugin(plugin, checked)}
                    />
                  </OctopCardHeaderActions>
                </OctopCardHeader>
                <OctopCardDesc title={desc}>{desc}</OctopCardDesc>
                <OctopCardFooter>
                  <OctopCardFooterStart>
                    <OctopCardHint>
                      {t("plugins.clickToViewDetails")}
                    </OctopCardHint>
                  </OctopCardFooterStart>
                </OctopCardFooter>
              </OctopCard>
            );
          })}
        </OctopCardGrid>
      )}

      <Sheet
        open={!!detail}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDetailId(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {detail?.name || detail?.id}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {detail ? (
              <>
                {!detail.global_enabled ? (
                  <Alert
                    type="warning"
                    showIcon
                    message={t("plugins.globalDisabledHint")}
                  />
                ) : null}
                <p className="my-4 text-muted-foreground">
                  {detail.description || t("plugins.noDescription")}
                </p>
                <div className="mb-6 flex items-center justify-between border-b border-border py-3">
                  <span>{t("plugins.agentEnabled")}</span>
                  <Switch
                    checked={detail.enabled}
                    disabled={!detail.global_enabled}
                    loading={saving === `plugin:${detail.id}`}
                    onChange={(checked) => void togglePlugin(detail, checked)}
                  />
                </div>
                <h4>{t("plugins.colTools")}</h4>
                {detailTools.length === 0 ? (
                  <Empty description={t("plugins.noToolsListed")} />
                ) : (
                  <div className={PLUGIN_DETAIL_TOOLS_CLASS}>
                    {detailTools.map((tool) => {
                      const key = `tool:${tool.plugin_id}:${tool.name}`;
                      const configurable =
                        (tool.config_fields?.length ?? 0) > 0;
                      return (
                        <div
                          key={key}
                          className={PLUGIN_DETAIL_TOOL_ITEM_CLASS}
                        >
                          <span
                            className={PLUGIN_DETAIL_TOOL_ICON_CLASS}
                            aria-hidden
                          >
                            <Wrench size={15} />
                          </span>
                          <div className={PLUGIN_DETAIL_TOOL_META_CLASS}>
                            <div className={PLUGIN_DETAIL_TOOL_NAME_CLASS}>
                              {tool.name}
                            </div>
                            {tool.description ? (
                              <div className={PLUGIN_DETAIL_TOOL_DESC_CLASS}>
                                {tool.description}
                              </div>
                            ) : null}
                          </div>
                          <div className={PLUGIN_DETAIL_TOOL_ACTIONS_CLASS}>
                            {configurable ? (
                              <Button
                                type="text"
                                size="small"
                                icon={<Settings2 size={15} />}
                                disabled={!detail.enabled}
                                onClick={() => openConfig(tool)}
                                aria-label={t("plugins.configure")}
                              />
                            ) : null}
                            <Switch
                              size="small"
                              checked={tool.enabled}
                              disabled={!detail.enabled}
                              loading={saving === key}
                              onChange={(checked) =>
                                void toggleTool(tool, checked)
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <Sheet
        open={!!configTool}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfigTool(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 flex-row items-center justify-between gap-3 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {configTool?.name}
            </SheetTitle>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="primary"
                loading={saving?.startsWith("tool:")}
                onClick={() => void saveConfig()}
              >
                {t("common.save")}
              </Button>
            </div>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            <Form form={form} layout="vertical">
              {configTool?.config_fields.map(configField)}
            </Form>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
