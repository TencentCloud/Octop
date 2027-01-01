import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Spin } from "@octop/ui";
import { message } from "@/utils/message";
import { Plug, Plus, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams, useNavigate } from "react-router-dom";
import PageShell from "@/layouts/PageShell";
import PillScroller from "@/components/PillScroller";
import TabBar, { type TabBarItem } from "@/components/TabLabel/TabBar";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { OctopEmptyMascot } from "@/components/EmptyState/OctopEmptyMascot";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { CONNECTOR_TAB_PERMISSIONS, userCan } from "@/utils/permissions";
import {
  connectorsApi,
  type ConnectorCatalogEntry,
  type ConnectorInstance,
} from "@/api/modules/connectors";
import { OctopCardGrid } from "@/components/OctopCard";
import { ConnectorCard } from "./ConnectorCard";
import { ConnectorInstanceCard } from "./ConnectorInstanceCard";
import { CustomMcpDrawer } from "./CustomMcpDrawer";
import {
  CONNECTOR_CATEGORY_ALL,
  connectorCategoryOptions,
  matchesConnectorCategory,
} from "./connectorCategories";
import { notifyConnectorsChanged } from "./customMcpUtils";
import { useConnectorInstances } from "./useConnectors";
import { ResourceAudienceFilter } from "@/components/ResourceAudienceFilter";
import {
  matchesResourceAudience,
  type ResourceAudience,
} from "@/utils/resourceAudience";
import { LOADING_STATE_CLASS } from "./connectorStyles";
import {
  FILTER_EMPTY_CLASS,
  LIST_TOOLBAR_CLASS,
  LIST_TOOLBAR_META_CLASS,
  TYPE_GRID_CLASS,
} from "./connectorConfigModel";
import { ConnectorConfigDrawer } from "./ConnectorConfigDrawer";

type ConnectorTab = "enabled" | "builtin";

const CONNECTOR_TABS: TabBarItem<ConnectorTab>[] = [
  { key: "enabled", labelKey: "connectors.tabEnabled" },
  { key: "builtin", labelKey: "connectors.tabBuiltin" },
];

export default function ConnectorsPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<ConnectorTab>("enabled");
  const [activeCategory, setActiveCategory] = useState(CONNECTOR_CATEGORY_ALL);
  const [drawerEntry, setDrawerEntry] = useState<ConnectorCatalogEntry | null>(
    null,
  );
  const [drawerInstance, setDrawerInstance] =
    useState<ConnectorInstance | null>(null);
  const [customDrawer, setCustomDrawer] = useState<{
    open: boolean;
    serverName: string | null;
    avatarUrl: string | null;
  }>({ open: false, serverName: null, avatarUrl: null });
  const { catalog, instances, loading, refresh } = useConnectorInstances();
  const user = useCurrentUser();
  const navigate = useNavigate();
  const canAddCustom = userCan(user, "connector_custom");
  const visibleConnectorTabs = useMemo(
    () =>
      CONNECTOR_TABS.filter((tab) =>
        userCan(user, CONNECTOR_TAB_PERMISSIONS[tab.key]),
      ),
    [user],
  );
  const resolvedConnectorTab = visibleConnectorTabs.some(
    (tab) => tab.key === activeTab,
  )
    ? activeTab
    : (visibleConnectorTabs[0]?.key ?? "enabled");
  const [audience, setAudience] = useState<ResourceAudience>("all");
  const visibleInstances = useMemo(
    () =>
      instances.filter((instance) =>
        matchesResourceAudience(audience, {
          owned: user != null && instance.owner_user_id === user.id,
          shared: instance.shared,
        }),
      ),
    [audience, instances, user],
  );

  const configuredCount = useMemo(() => {
    return instances.filter((instance) => instance.has_credentials).length;
  }, [instances]);

  const categoryOptions = useMemo(
    () =>
      connectorCategoryOptions(
        catalog.map((entry) => entry.category),
        (category) => t(`connectors.category.${category}`, category),
        t("connectors.categoryAll"),
      ),
    [catalog, t],
  );
  const showCategoryPills = categoryOptions.length > 1;

  useEffect(() => {
    if (
      activeCategory &&
      !categoryOptions.some((option) => option.value === activeCategory)
    ) {
      setActiveCategory(CONNECTOR_CATEGORY_ALL);
    }
  }, [activeCategory, categoryOptions]);

  const catalogByKind = useMemo(() => {
    const byKind = new Map<string, ConnectorCatalogEntry>();
    for (const entry of catalog) byKind.set(entry.kind, entry);
    return byKind;
  }, [catalog]);

  const visibleCatalog = useMemo(
    () =>
      catalog.filter((entry) =>
        matchesConnectorCategory(entry.category, activeCategory),
      ),
    [activeCategory, catalog],
  );
  const categoryInstances = useMemo(
    () =>
      visibleInstances.filter((instance) =>
        matchesConnectorCategory(
          catalogByKind.get(instance.kind)?.category,
          activeCategory,
        ),
      ),
    [activeCategory, catalogByKind, visibleInstances],
  );
  const visibleConfiguredCount = useMemo(() => {
    if (!activeCategory) return configuredCount;
    const kinds = new Set(visibleCatalog.map((entry) => entry.kind));
    return instances.filter(
      (instance) => instance.has_credentials && kinds.has(instance.kind),
    ).length;
  }, [activeCategory, configuredCount, instances, visibleCatalog]);

  const connectedByKind = useMemo(() => {
    const map = new Map<
      string,
      { count: number; editableInstance: ConnectorInstance | null }
    >();
    for (const item of instances) {
      if (!item.has_credentials) continue;
      let bucket = map.get(item.kind);
      if (!bucket) {
        bucket = { count: 0, editableInstance: null };
        map.set(item.kind, bucket);
      }
      bucket.count += 1;
      if (item.can_manage) {
        if (
          !bucket.editableInstance ||
          (bucket.editableInstance.shared && !item.shared)
        ) {
          bucket.editableInstance = item;
        }
      }
    }
    return map;
  }, [instances]);

  const existingDisplayNames = useMemo(() => {
    const names = new Set<string>();
    for (const item of instances) {
      const normalized = item.display_name.trim().toLowerCase();
      if (normalized) names.add(normalized);
    }
    return names;
  }, [instances]);

  const categoryPills = showCategoryPills ? (
    <PillScroller
      className="mb-2.5"
      options={categoryOptions}
      active={activeCategory}
      onSelect={setActiveCategory}
      prevLabel={t("experts.marketScenePrev")}
      nextLabel={t("experts.marketSceneNext")}
    />
  ) : null;

  useEffect(() => {
    const oauthState = searchParams.get("oauth_state");
    if (!oauthState) return;
    void (async () => {
      try {
        const pending = await connectorsApi.oauthPending(oauthState);
        const kind = String(pending.kind || "");
        const entry = catalog.find((c) => c.kind === kind);
        const tokens = pending.tokens ?? {};
        if (!entry || !tokens.access_token) {
          message.error(t("connectors.oauthFailed", "获取授权结果失败"));
          return;
        }
        const credentials: Record<string, unknown> = {
          access_token: tokens.access_token,
        };
        if (tokens.refresh_token)
          credentials.refresh_token = tokens.refresh_token;
        if (tokens.expires_at) credentials.expires_at = tokens.expires_at;
        if (tokens.oauth_client_id)
          credentials.oauth_client_id = tokens.oauth_client_id;
        if (tokens.oauth_client_secret)
          credentials.oauth_client_secret = tokens.oauth_client_secret;
        if (tokens.openid) credentials.openid = tokens.openid;

        await connectorsApi.createInstance({
          kind: entry.kind,
          display_name: entry.name,
          description: entry.description,
          credentials,
          default_open: false,
        });
        await refresh();
        notifyConnectorsChanged();
        message.success(t("connectors.createSuccess", "连接器已创建"));
      } catch {
        message.error(t("connectors.oauthFailed", "获取授权结果失败"));
      }
      searchParams.delete("oauth_state");
      setSearchParams(searchParams, { replace: true });
    })();
  }, [searchParams, setSearchParams, catalog, refresh, t]);

  const handleConfigure = useCallback(
    (entry: ConnectorCatalogEntry, instance: ConnectorInstance | null) => {
      setDrawerEntry(entry);
      setDrawerInstance(instance);
    },
    [],
  );

  const handleSaved = useCallback(async () => {
    await refresh();
    notifyConnectorsChanged();
  }, [refresh]);

  const handleCloseDrawer = useCallback(() => {
    setDrawerEntry(null);
    setDrawerInstance(null);
  }, []);

  return (
    <PageShell.Tabbed
      title={t("pageShell.connectors.title")}
      subtitle={t("pageShell.connectors.subtitle")}
      tabBar={
        <TabBar<ConnectorTab | "a2a">
          plain
          tabs={
            canAddCustom && userCan(user, "experts")
              ? [
                  ...visibleConnectorTabs,
                  { key: "a2a", labelKey: "a2a.remoteTab" },
                ]
              : visibleConnectorTabs
          }
          activeKey={resolvedConnectorTab}
          onChange={(key) =>
            key === "a2a"
              ? navigate("/experts?tab=a2a&view=peers")
              : setActiveTab(key)
          }
        />
      }
    >
      {resolvedConnectorTab === "enabled" ? (
        loading ? (
          <div className={LOADING_STATE_CLASS}>
            <Spin />
          </div>
        ) : (
          <>
            {instances.length === 0 ? (
              <div className="flex h-full min-h-0 flex-col overflow-auto">
                <StreamSetupGuide
                  className="flex-1"
                  wide
                  plain
                  icon={<OctopEmptyMascot />}
                  title={t("connectors.emptyGuideTitle")}
                  description={t("connectors.emptyGuideDesc")}
                  steps={[
                    {
                      label: t("connectors.emptyGuideStepWhat"),
                      detail: t("connectors.emptyGuideStepWhatDetail"),
                    },
                    {
                      label: t("connectors.emptyGuideStepHow"),
                      detail: t("connectors.emptyGuideStepHowDetail"),
                    },
                    {
                      label: t("connectors.emptyGuideStepShare"),
                      detail: t("connectors.emptyGuideStepShareDetail"),
                    },
                  ]}
                  primaryAction={{
                    label: t("connectors.emptyGuideBrowseBuiltin"),
                    onClick: () => setActiveTab("builtin"),
                    icon: <Plug size={14} />,
                  }}
                  secondaryAction={
                    canAddCustom
                      ? {
                          label: t("connectors.addCustom", "添加自定义连接器"),
                          onClick: () =>
                            setCustomDrawer({
                              open: true,
                              serverName: null,
                              avatarUrl: null,
                            }),
                          icon: <Plus size={14} />,
                          type: "default",
                        }
                      : undefined
                  }
                />
              </div>
            ) : (
              <>
                <div className={LIST_TOOLBAR_CLASS}>
                  <div className="flex min-w-0 flex-wrap items-center gap-3">
                    <span className={LIST_TOOLBAR_META_CLASS}>
                      {t("connectors.enabledSummary", {
                        count: categoryInstances.length,
                        defaultValue: "已启用 {{count}} 个连接器实例",
                      })}
                    </span>
                    <ResourceAudienceFilter
                      value={audience}
                      onChange={(value) =>
                        setAudience(value as ResourceAudience)
                      }
                    />
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    {canAddCustom ? (
                      <Button
                        type="primary"
                        icon={<Plus size={14} />}
                        onClick={() =>
                          setCustomDrawer({
                            open: true,
                            serverName: null,
                            avatarUrl: null,
                          })
                        }
                      >
                        {t("connectors.addCustom", "添加自定义连接器")}
                      </Button>
                    ) : null}
                    <Button
                      icon={<RefreshCw size={14} />}
                      loading={loading}
                      onClick={() => void refresh()}
                    >
                      {t("common.refresh")}
                    </Button>
                  </div>
                </div>
                {categoryPills}
                {visibleInstances.length === 0 ? (
                  <div className={FILTER_EMPTY_CLASS}>
                    {t("resourceAudience.empty")}
                  </div>
                ) : categoryInstances.length === 0 ? (
                  <div className={FILTER_EMPTY_CLASS}>
                    {t("connectors.categoryEmpty")}
                  </div>
                ) : (
                  <OctopCardGrid className={TYPE_GRID_CLASS}>
                    {categoryInstances.map((instance) => (
                      <ConnectorInstanceCard
                        key={instance.instance_id}
                        instance={instance}
                        catalogEntry={catalog.find(
                          (entry) => entry.kind === instance.kind,
                        )}
                        onEdit={(item) => {
                          if (item.kind === "custom-mcp") {
                            setCustomDrawer({
                              open: true,
                              serverName: item.mcp_server_name,
                              avatarUrl: item.avatar_url ?? null,
                            });
                            return;
                          }
                          const entry = catalog.find(
                            (row) => row.kind === item.kind,
                          );
                          if (entry) handleConfigure(entry, item);
                        }}
                        onChanged={handleSaved}
                      />
                    ))}
                  </OctopCardGrid>
                )}
              </>
            )}
          </>
        )
      ) : (
        <>
          <div className={LIST_TOOLBAR_CLASS}>
            <span className={LIST_TOOLBAR_META_CLASS}>
              {t("connectors.listSummary", {
                total: visibleCatalog.length,
                configured: visibleConfiguredCount,
                defaultValue:
                  "当前支持 {{total}} 个连接器，已配置 {{configured}} 个",
              })}
            </span>
            <Button
              icon={<RefreshCw size={14} />}
              loading={loading}
              onClick={() => void refresh()}
            >
              {t("common.refresh")}
            </Button>
          </div>
          {categoryPills}
          {loading ? (
            <div className={LOADING_STATE_CLASS}>
              <Spin />
            </div>
          ) : activeCategory && visibleCatalog.length === 0 ? (
            <div className={FILTER_EMPTY_CLASS}>
              {t("connectors.categoryEmpty")}
            </div>
          ) : (
            <OctopCardGrid className={TYPE_GRID_CLASS}>
              {visibleCatalog.map((entry) => {
                const connected = connectedByKind.get(entry.kind);
                return (
                  <ConnectorCard
                    key={entry.kind}
                    entry={entry}
                    connectedCount={connected?.count ?? 0}
                    connectedInstance={connected?.editableInstance ?? null}
                    onConfigure={handleConfigure}
                  />
                );
              })}
            </OctopCardGrid>
          )}
        </>
      )}

      <ConnectorConfigDrawer
        open={drawerEntry !== null}
        entry={drawerEntry}
        instance={drawerInstance}
        existingDisplayNames={existingDisplayNames}
        onClose={handleCloseDrawer}
        onSaved={(created) => {
          if (created) setDrawerInstance(created);
          void handleSaved();
        }}
      />
      <CustomMcpDrawer
        open={customDrawer.open}
        serverName={customDrawer.serverName}
        avatarUrl={customDrawer.avatarUrl}
        onClose={() =>
          setCustomDrawer({
            open: false,
            serverName: null,
            avatarUrl: null,
          })
        }
        onSaved={handleSaved}
      />
    </PageShell.Tabbed>
  );
}
