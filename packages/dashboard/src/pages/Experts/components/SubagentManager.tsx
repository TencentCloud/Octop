/**
 * SubagentManager — reusable subagent management content.
 * Used inside SubagentCatalogDrawer (Drawer) and Subagents page.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import { Alert, App, Empty, Form, Input, Spin, Tabs } from "@/ui";

import {
  Download,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import TabLabel from "../../../components/TabLabel";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import {
  installSubagent,
  listAgentSubagents,
  listSubagentCatalog,
  listSubagentDivisions,
  type AgentSubagentSummary,
  type SubagentCatalogDivision,
  type SubagentCatalogItem,
} from "../../../api/modules/subagents";
import { request } from "../../../api/request";
import { workspaceApi } from "../../../api/modules/workspace";
import { apiErrorMessage } from "../../../utils/apiError";
import { isAgentChatReady } from "../../../utils/agentError";
import {
  resolveSubagentAccent,
  subagentAccentIconStyle,
} from "../../../utils/expertColor";
import { withFromWorkspace } from "../../../utils/fromWorkspace";
import { normalizeUiLocale } from "../../../utils/locale";
import { pickLocale } from "../../../utils/localizedText";
import type { LocalizedText } from "../../../utils/localizedText";
import {
  SubagentDrawer,
  type EditingSubagent,
  type SubagentFormValues,
} from "./SubagentDrawer";
import SubagentPreviewDrawer from "./SubagentPreviewDrawer";
import { TOOLBAR_BTN_PRIMARY_CLASS } from "../expertStyles";

const CATALOG_LOADING_CLASS = "flex justify-center py-12";
const CATALOG_GRID_CLASS =
  "grid w-full min-w-0 grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-x-3 gap-y-4 pt-1 max-md:grid-cols-[minmax(0,1fr)] max-md:gap-2.5";

const INSTALLED_TAB = "installed";
const ALL_TAB = "all";

function subagentFilePath(path: string): string {
  return path.startsWith("/") ? path : `/${path}`;
}

export interface SubagentManagerProps {
  agentId: string;
  agentState?: string;
  /** Optional set of initially known installed slugs (used by Drawer). */
  installedSlugs?: Set<string>;
  /** Callback after install/uninstall. */
  onInstalled?: () => void;
  /** Fill parent height with internal scroll (mobile subagents page). */
  fillHeight?: boolean;
  /** Opening tab: installed list or the full catalog. */
  initialTab?: string;
}

export default function SubagentManager({
  agentId,
  agentState = "stopped",
  installedSlugs: initialInstalled,
  onInstalled,
  fillHeight = false,
  initialTab = INSTALLED_TAB,
}: SubagentManagerProps) {
  const { t, i18n } = useTranslation();
  const { modal, message } = App.useApp();
  const lang = normalizeUiLocale(i18n.language);
  const [divisions, setDivisions] = useState<SubagentCatalogDivision[]>([]);
  const [allItems, setAllItems] = useState<SubagentCatalogItem[]>([]);
  const [installedSubagents, setInstalledSubagents] = useState<
    AgentSubagentSummary[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [loadingInstalled, setLoadingInstalled] = useState(false);
  const [activeTab, setActiveTab] = useState(initialTab);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [installedSlugs, setInstalledSlugs] = useState<Set<string>>(
    () => new Set(initialInstalled ?? []),
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingSubagent, setEditingSubagent] =
    useState<EditingSubagent | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerSaving, setDrawerSaving] = useState(false);
  const [form] = Form.useForm<SubagentFormValues>();
  const [previewItem, setPreviewItem] = useState<SubagentCatalogItem | null>(
    null,
  );

  const agentReady = isAgentChatReady(agentState);

  const installedKey = useMemo(
    () => [...(initialInstalled ?? [])].sort().join("\0"),
    [initialInstalled],
  );

  useEffect(() => {
    if (initialInstalled) setInstalledSlugs(new Set(initialInstalled));
  }, [installedKey, initialInstalled]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const loadInstalled = useCallback(async () => {
    if (!agentReady) {
      setInstalledSubagents([]);
      setInstalledSlugs(new Set());
      return;
    }
    setLoadingInstalled(true);
    try {
      const rows = await listAgentSubagents(agentId);
      setInstalledSubagents(rows);
      setInstalledSlugs(new Set(rows.map((r) => r.slug)));
    } catch (err) {
      message.error(apiErrorMessage(err, t("subagents.loadFailed")));
      setInstalledSubagents([]);
    } finally {
      setLoadingInstalled(false);
    }
  }, [agentId, agentReady, t]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const [divs, rows] = await Promise.all([
        listSubagentDivisions(agentId),
        listSubagentCatalog(undefined, agentId),
      ]);
      setDivisions(divs);
      setAllItems(rows);
    } catch (err) {
      message.error(apiErrorMessage(err, t("subagents.loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [agentId, t]);

  useEffect(() => {
    setActiveTab(initialTab);
    setSearch("");
    setDebouncedSearch("");
    void loadCatalog();
    void loadInstalled();
  }, [agentId, initialTab, loadCatalog, loadInstalled]);

  const itemName = useCallback(
    (item: SubagentCatalogItem) => pickLocale(item.name, lang),
    [lang],
  );
  const itemDescription = useCallback(
    (item: SubagentCatalogItem) => pickLocale(item.description, lang),
    [lang],
  );
  const divisionLabel = useCallback(
    (id: string, fallback?: string, labels?: LocalizedText) =>
      pickLocale(labels, lang) ||
      t(`subagents.divisions.${id}`, { defaultValue: fallback ?? id }),
    [lang, t],
  );

  const filteredCatalogItems = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    let rows = allItems;
    if (q) {
      rows = rows.filter((item) => {
        const name = itemName(item);
        const desc = itemDescription(item);
        return (
          name.toLowerCase().includes(q) ||
          desc.toLowerCase().includes(q) ||
          item.slug.toLowerCase().includes(q) ||
          divisionLabel(item.division).toLowerCase().includes(q)
        );
      });
    } else if (activeTab !== ALL_TAB && activeTab !== INSTALLED_TAB) {
      rows = rows.filter((item) => item.division === activeTab);
    }
    return rows.slice().sort((a, b) => itemName(a).localeCompare(itemName(b)));
  }, [
    allItems,
    activeTab,
    debouncedSearch,
    divisionLabel,
    itemName,
    itemDescription,
  ]);

  const filteredInstalled = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    let rows = installedSubagents;
    if (q) {
      rows = rows.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          (item.description ?? "").toLowerCase().includes(q) ||
          item.slug.toLowerCase().includes(q),
      );
    }
    return rows.slice().sort((a, b) => a.name.localeCompare(b.name));
  }, [installedSubagents, debouncedSearch]);

  const tabItems = useMemo(
    () => [
      {
        key: INSTALLED_TAB,
        label: <TabLabel>{t("subagents.installedTab")}</TabLabel>,
      },
      {
        key: ALL_TAB,
        label: <TabLabel>{t("subagents.allDivisions")}</TabLabel>,
      },
      ...divisions.map((d) => ({
        key: d.id,
        label: (
          <TabLabel>
            {`${divisionLabel(d.id, d.label, d.labels)} (${d.count})`}
          </TabLabel>
        ),
      })),
    ],
    [divisions, divisionLabel, t],
  );

  const syncAfterChange = useCallback(async () => {
    await loadInstalled();
    onInstalled?.();
  }, [loadInstalled, onInstalled]);

  const handleInstall = async (item: SubagentCatalogItem) => {
    if (!agentReady) {
      message.warning(t("subagents.agentNotReady"));
      return;
    }
    setInstallingSlug(item.slug);
    try {
      await installSubagent(agentId, item.slug);
      await syncAfterChange();
      message.success(t("subagents.installSuccess", { name: itemName(item) }));
    } catch (err) {
      message.error(apiErrorMessage(err, t("subagents.installFailed")));
    } finally {
      setInstallingSlug(null);
    }
  };

  const handleCreate = () => {
    if (!agentReady) {
      message.warning(t("subagents.agentNotReady"));
      return;
    }
    setEditingSubagent(null);
    form.resetFields();
    setDrawerOpen(true);
  };

  const openFileEditor = async (subagent: AgentSubagentSummary) => {
    const path = subagentFilePath(subagent.path);
    setEditingSubagent({
      slug: subagent.slug,
      path,
      content: "",
    });
    setDrawerLoading(true);
    setDrawerOpen(true);
    try {
      const data = await request<{ content: string }>(
        withFromWorkspace(
          `/agents/${agentId}/workspace/file?path=${encodeURIComponent(path)}`,
        ),
      );
      setEditingSubagent({
        slug: subagent.slug,
        path,
        content: data.content ?? "",
      });
    } catch (err) {
      message.error(apiErrorMessage(err, t("subagents.loadDetailFailed")));
      setDrawerOpen(false);
      setEditingSubagent(null);
    } finally {
      setDrawerLoading(false);
    }
  };

  const handleDrawerClose = () => {
    setDrawerOpen(false);
    setEditingSubagent(null);
    setDrawerLoading(false);
    setDrawerSaving(false);
  };

  const handleDrawerSubmit = async (values: SubagentFormValues) => {
    const content = (values.content ?? "").trim();
    if (!content) {
      message.warning(t("subagents.sourceEmpty"));
      return;
    }
    const slug = (editingSubagent?.slug || values.slug || "").trim();
    if (!slug) {
      message.warning(t("subagents.pleaseInputSlug"));
      return;
    }
    if (!editingSubagent && installedSlugs.has(slug)) {
      message.warning(t("subagents.slugExists", { slug }));
      return;
    }
    const path = editingSubagent?.path ?? `/agents/${slug}.md`;
    setDrawerSaving(true);
    try {
      await workspaceApi.createWorkspaceFile(agentId, path, content);
      await request(`/agents/${agentId}/reload`, { method: "POST" });
      message.success(
        editingSubagent
          ? t("subagents.updateSuccess")
          : t("subagents.createSuccess"),
      );
      handleDrawerClose();
      await syncAfterChange();
    } catch (err) {
      message.error(
        apiErrorMessage(
          err,
          editingSubagent
            ? t("subagents.updateFailed")
            : t("subagents.createFailed"),
        ),
      );
    } finally {
      setDrawerSaving(false);
    }
  };

  const confirmDeleteSubagent = (subagent: AgentSubagentSummary) => {
    modal.confirm({
      title: t("workspace.deleteConfirm"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        await workspaceApi.deleteWorkspaceFile(
          agentId,
          subagentFilePath(subagent.path),
        );
        message.success(t("workspace.deleteSuccess"));
        await syncAfterChange();
      },
    });
  };

  const renderCatalogGrid = () => {
    if (loading) {
      return (
        <div className={CATALOG_LOADING_CLASS}>
          <Spin />
        </div>
      );
    }
    if (filteredCatalogItems.length === 0) {
      return <Empty description={t("subagents.noResults")} />;
    }
    return (
      <div className={CATALOG_GRID_CLASS}>
        {filteredCatalogItems.map((item) => {
          const installed = installedSlugs.has(item.slug);
          const accent = resolveSubagentAccent(item.color);
          return (
            <OctopCard
              key={item.slug}
              style={{ "--agent-accent": accent } as CSSProperties}
            >
              <OctopCardHeader>
                <OctopCardIcon style={subagentAccentIconStyle(accent)}>
                  <span style={{ fontSize: 26, lineHeight: 1 }}>
                    {item.emoji ?? "🤖"}
                  </span>
                </OctopCardIcon>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{itemName(item)}</OctopCardName>
                    {installed ? (
                      <OctopCardState
                        style={{
                          color: "#52c41a",
                          background: "rgba(82, 196, 26, 0.12)",
                        }}
                      >
                        {t("subagents.installed")}
                      </OctopCardState>
                    ) : null}
                  </OctopCardNameRow>
                  <OctopCardId
                    value={item.slug}
                    label={t("subagents.idLabel")}
                    copyTitle={t("subagents.copyId")}
                  />
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc>
                {itemDescription(item) || t("subagents.noDescription")}
              </OctopCardDesc>
              <OctopCardFooter>
                <OctopCardFooterRight>
                  <OctopCardOutlineBtn onClick={() => setPreviewItem(item)}>
                    <Eye size={13} />
                    {t("common.view")}
                  </OctopCardOutlineBtn>
                  <OctopCardOutlineBtn
                    disabled={!agentReady || installingSlug === item.slug}
                    onClick={() => void handleInstall(item)}
                  >
                    {installingSlug === item.slug ? (
                      t("subagents.installing")
                    ) : (
                      <>
                        {installed ? (
                          <RefreshCw size={13} />
                        ) : (
                          <Download size={13} />
                        )}
                        {installed
                          ? t("subagents.reinstall")
                          : t("subagents.install")}
                      </>
                    )}
                  </OctopCardOutlineBtn>
                </OctopCardFooterRight>
              </OctopCardFooter>
            </OctopCard>
          );
        })}
      </div>
    );
  };

  const renderInstalledGrid = () => {
    if (!agentReady) {
      return <Empty description={t("subagents.agentNotReady")} />;
    }
    if (loadingInstalled) {
      return (
        <div className={CATALOG_LOADING_CLASS}>
          <Spin />
        </div>
      );
    }
    if (filteredInstalled.length === 0) {
      return (
        <Empty
          description={t("subagents.noInstalled")}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        >
          {agentReady ? (
            <button
              type="button"
              className={TOOLBAR_BTN_PRIMARY_CLASS}
              onClick={handleCreate}
            >
              <Plus size={14} />
              {t("subagents.createSubagent")}
            </button>
          ) : null}
        </Empty>
      );
    }
    return (
      <div className={CATALOG_GRID_CLASS}>
        {filteredInstalled.map((subagent) => {
          const accent = resolveSubagentAccent(subagent.color);
          return (
            <OctopCard
              key={subagent.slug}
              style={{ "--agent-accent": accent } as CSSProperties}
            >
              <OctopCardHeader>
                <OctopCardIcon style={subagentAccentIconStyle(accent)}>
                  <span style={{ fontSize: 26, lineHeight: 1 }}>
                    {subagent.emoji ?? "🤖"}
                  </span>
                </OctopCardIcon>
                <OctopCardTitleBlock>
                  <OctopCardNameRow>
                    <OctopCardName>{subagent.name}</OctopCardName>
                    <OctopCardState
                      style={{
                        color: "#52c41a",
                        background: "rgba(82, 196, 26, 0.12)",
                      }}
                    >
                      {t("subagents.installed")}
                    </OctopCardState>
                  </OctopCardNameRow>
                  <OctopCardId
                    value={subagent.slug}
                    label={t("subagents.idLabel")}
                    copyTitle={t("subagents.copyId")}
                  />
                </OctopCardTitleBlock>
              </OctopCardHeader>
              <OctopCardDesc>
                {subagent.description || t("subagents.noDescription")}
              </OctopCardDesc>
              <OctopCardFooter>
                <OctopCardFooterRight>
                  <OctopCardOutlineBtn
                    onClick={() => void openFileEditor(subagent)}
                  >
                    <Pencil size={13} />
                    {t("common.edit")}
                  </OctopCardOutlineBtn>
                  <OctopCardOutlineBtn
                    danger
                    onClick={() => confirmDeleteSubagent(subagent)}
                  >
                    <Trash2 size={13} />
                    {t("common.delete")}
                  </OctopCardOutlineBtn>
                </OctopCardFooterRight>
              </OctopCardFooter>
            </OctopCard>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <div
        className={cn(
          "flex min-h-[200px] min-w-0 flex-col gap-3 max-md:gap-2.5",
          fillHeight &&
            "min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] [-webkit-overflow-scrolling:touch]",
        )}
      >
        {!agentReady && activeTab !== INSTALLED_TAB && (
          <Alert
            type="warning"
            showIcon
            message={t("subagents.agentNotReady")}
            style={{ marginBottom: 12 }}
          />
        )}

        <div className="mb-1 flex flex-wrap items-center gap-3">
          <Input
            allowClear
            prefix={<Search size={14} />}
            placeholder={t("subagents.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-[480px] flex-auto max-md:w-full max-md:max-w-none"
          />
          {activeTab === INSTALLED_TAB ? (
            <button
              type="button"
              className={TOOLBAR_BTN_PRIMARY_CLASS}
              onClick={handleCreate}
              disabled={!agentReady}
            >
              <Plus size={14} />
              {t("subagents.createSubagent")}
            </button>
          ) : null}
        </div>

        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
          className="min-w-0"
        />

        {activeTab === INSTALLED_TAB
          ? renderInstalledGrid()
          : renderCatalogGrid()}
      </div>

      <SubagentDrawer
        open={drawerOpen}
        editing={editingSubagent}
        loading={drawerLoading}
        saving={drawerSaving}
        form={form}
        onClose={handleDrawerClose}
        onSubmit={handleDrawerSubmit}
      />

      <SubagentPreviewDrawer
        open={previewItem !== null}
        slug={previewItem?.slug ?? null}
        title={previewItem ? itemName(previewItem) : ""}
        agentId={agentId}
        onClose={() => setPreviewItem(null)}
      />
    </>
  );
}
