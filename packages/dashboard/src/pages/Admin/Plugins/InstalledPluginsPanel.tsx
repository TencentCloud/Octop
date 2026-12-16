import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Switch,
  Tabs,
  Tag,
  Typography,
} from "@/ui";
import { message } from "@/utils/message";
import { modal } from "@/utils/modal";

import {
  BookOpen,
  LayoutGrid,
  List,
  Package,
  Plus,
  Store,
  Trash2,
  Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Sheet, SheetContent, SheetHeader, SheetTitle, cn } from "@octop/ui";
import { pluginsApi, type InstalledPlugin } from "../../../api/modules/plugins";
import type { ResourceVisibilityMode } from "../../../api/modules/userGroups";
import { ResourceVisibilityCollapse } from "../../../components/ResourceVisibilityFields";
import { ResizableTable } from "../../../components/ResizableTable";
import { CardSkeleton } from "../../../components/Skeleton";
import { useCardTableView } from "../../../hooks/useCardTableView";
import {
  ensureBuiltinToolRenderers,
  reloadPluginToolUis,
} from "../../../plugins/toolRenderers";
import { updateToolPluginIndex } from "../../../plugins/toolRenderers/toolPluginIndex";
import { apiErrorMessage, parseApiError } from "../../../utils/apiError";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import {
  PLUGIN_CARD_DISABLED_CLASS,
  PLUGIN_CARD_GRID_CLASS,
  PLUGIN_DRAWER_CONTENT_CLASS,
  PLUGIN_DRAWER_SECTION_CLASS,
  PLUGIN_DRAWER_SECTION_TITLE_CLASS,
  PLUGIN_LIST_SCROLL_CLASS,
  PLUGIN_PANEL_CLASS,
  PLUGIN_REQUIRES_TAGS_CLASS,
  PLUGIN_TOOLBAR_CLASS,
  PLUGIN_TOOLBAR_COUNT_CLASS,
  PLUGIN_TOOLBAR_LEFT_CLASS,
  PLUGIN_TOOLBAR_RIGHT_CLASS,
} from "./pluginStyles";
import { PluginIconView } from "./PluginIconView";
import { PluginGroupTag } from "./PluginGroupTag";
import { PluginCapabilities } from "./PluginCapabilities";
import { PluginDetailIdentity } from "./PluginDetailIdentity";
import { formatPluginCounts } from "./pluginCounts";
import { notifyPluginsChanged, PLUGINS_CHANGED_EVENT } from "./pluginsEvents";

const { Text, Paragraph } = Typography;

const GUIDE_SECTION_CLASS = "flex flex-col gap-1";
const GUIDE_TEXT_CLASS = "!m-0 text-[13px] leading-[1.6] text-muted-foreground";
const VIEW_MODE_LABEL_CLASS = "inline-flex items-center gap-1";
const EMPTY_WITH_ACTION_CLASS = "flex flex-col items-center gap-2.5";
const EMPTY_HINT_CLASS =
  "max-w-[360px] text-[13px] leading-[1.5] text-muted-foreground";
const DETAIL_ROW_CLASS = "flex min-w-0 flex-col gap-0.5";
const DETAIL_LABEL_CLASS = "text-xs leading-[1.4] text-muted-foreground";
const DETAIL_VALUE_CLASS =
  "min-w-0 text-[13px] leading-[1.5] break-words text-foreground";
const DETAIL_MONO_CLASS =
  "[font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-xs text-muted-foreground";

async function syncPluginUis(rows: InstalledPlugin[]): Promise<void> {
  ensureBuiltinToolRenderers();
  updateToolPluginIndex(rows);
  await reloadPluginToolUis(rows);
}

function statusLabel(row: InstalledPlugin, t: (key: string) => string) {
  if (row.error) return t("plugins.statusError");
  if (row.enabled === false) return t("plugins.statusDisabled");
  return row.loaded ? t("plugins.statusLoaded") : t("plugins.statusIdle");
}

function statusTag(row: InstalledPlugin, t: (key: string) => string) {
  if (row.error)
    return (
      <Tag color="error" bordered={false}>
        {t("plugins.statusError")}
      </Tag>
    );
  if (row.enabled === false)
    return (
      <Tag color="default" bordered={false}>
        {t("plugins.statusDisabled")}
      </Tag>
    );
  return (
    <Tag color={row.loaded ? "success" : "default"} bordered={false}>
      {row.loaded ? t("plugins.statusLoaded") : t("plugins.statusIdle")}
    </Tag>
  );
}

function statusPill(row: InstalledPlugin, t: (key: string) => string) {
  const label = statusLabel(row, t);
  const tone = row.error
    ? "danger"
    : row.enabled !== false && row.loaded
    ? "success"
    : "neutral";
  return <OctopCardState tone={tone}>{label}</OctopCardState>;
}

/** Server-wide plugin install, reload, enable, detail, and uninstall surface. */
export function InstalledPluginsPanel() {
  const { t } = useTranslation();
  const [, setSearchParams] = useSearchParams();
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [installOpen, setInstallOpen] = useState(false);
  const [installTab, setInstallTab] = useState<"url" | "zip">("url");
  const [installUrl, setInstallUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [installing, setInstalling] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<InstalledPlugin | null>(null);
  const { viewMode, setViewMode, showCardView } = useCardTableView("card");

  const fetchPlugins = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await pluginsApi.list();
      setPlugins(rows);
      void syncPluginUis(rows).catch((err) =>
        console.warn("[plugin-ui] sync after list failed:", err),
      );
    } catch (err) {
      message.error(t("plugins.loadError"));
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchPlugins();
  }, [fetchPlugins]);

  useEffect(() => {
    const onChanged = () => {
      void fetchPlugins();
    };
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
  }, [fetchPlugins]);

  const closeInstallModal = () => {
    setInstallOpen(false);
    setInstallUrl("");
    setSelectedFile(null);
    setOverwrite(false);
  };

  const runInstall = async (force: boolean) => {
    const url = installUrl.trim();
    if (installTab === "url" && !url) return;
    if (installTab === "zip" && !selectedFile) return;

    setInstalling(true);
    try {
      if (installTab === "url") {
        await pluginsApi.install(url, force);
      } else if (selectedFile) {
        await pluginsApi.upload(selectedFile, force);
      }
      message.success(t("plugins.installSuccess"));
      closeInstallModal();
      notifyPluginsChanged();
      await fetchPlugins();
    } catch (err) {
      const parsed = parseApiError(err);
      if (parsed?.code === "PLUGIN_ALREADY_EXISTS" && !force) {
        const pluginId =
          typeof parsed.details?.id === "string" ? parsed.details.id : "";
        modal.confirm({
          title: t("plugins.overwriteConfirmTitle"),
          content: t("plugins.overwriteConfirmDesc", { id: pluginId }),
          okText: t("plugins.overwriteConfirmOk"),
          onOk: () => runInstall(true),
        });
        return;
      }
      message.error(apiErrorMessage(err, t("plugins.installFailed"), t));
    } finally {
      setInstalling(false);
    }
  };

  const handleFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!next) return;
    if (!next.name.toLowerCase().endsWith(".zip")) {
      message.error(t("plugins.zipOnly"));
      return;
    }
    setSelectedFile(next);
  };

  const handleReload = async () => {
    setReloading(true);
    try {
      await pluginsApi.reload();
      message.success(t("plugins.reloadSuccess"));
      await fetchPlugins();
    } catch (err) {
      message.error(apiErrorMessage(err, t("plugins.reloadFailed"), t));
    } finally {
      setReloading(false);
    }
  };

  const handleUninstall = async (pluginId: string) => {
    try {
      await pluginsApi.uninstall(pluginId);
      message.success(t("plugins.uninstallSuccess"));
      if (detail?.id === pluginId) setDetail(null);
      notifyPluginsChanged();
      await fetchPlugins();
    } catch (err) {
      message.error(apiErrorMessage(err, t("plugins.uninstallFailed"), t));
    }
  };

  const handleToggleEnabled = async (
    row: InstalledPlugin,
    enabled: boolean,
  ) => {
    setTogglingId(row.id);
    try {
      const updated = await pluginsApi.setEnabled(row.id, enabled);
      setPlugins((prev) =>
        prev.map((item) =>
          item.id === row.id ? { ...item, ...updated } : item,
        ),
      );
      setDetail((prev) =>
        prev?.id === row.id ? { ...prev, ...updated } : prev,
      );
      message.success(
        enabled ? t("plugins.enabledSuccess") : t("plugins.disabledSuccess"),
      );
      await fetchPlugins();
    } catch (err) {
      message.error(apiErrorMessage(err, t("plugins.enableFailed"), t));
    } finally {
      setTogglingId(null);
    }
  };

  const columns = [
    {
      title: t("plugins.colName"),
      key: "name",
      width: 220,
      ellipsis: true,
      render: (_: unknown, row: InstalledPlugin) => (
        <span className="inline-flex max-w-full min-w-0 items-center gap-2.5">
          <PluginIconView icon={row.icon} size={28} />
          <span className="truncate font-medium text-foreground">
            {row.name || row.id}
          </span>
        </span>
      ),
    },
    {
      title: t("plugins.colId"),
      dataIndex: "id",
      key: "id",
      width: 160,
      ellipsis: true,
      render: (id: string) => <span className={DETAIL_MONO_CLASS}>{id}</span>,
    },
    {
      title: t("plugins.colVersion"),
      dataIndex: "version",
      key: "version",
      width: 96,
      render: (version: string | undefined) => (
        <span className="truncate">{version || "—"}</span>
      ),
    },
    {
      title: t("plugins.colKind"),
      dataIndex: "kind",
      key: "kind",
      width: 100,
      render: (kind: string | undefined) => <Tag>{kind || "—"}</Tag>,
    },
    {
      title: t("plugins.colGroup"),
      dataIndex: "group",
      key: "group",
      width: 100,
      render: (group: string | null | undefined) =>
        group ? <PluginGroupTag group={group} /> : "—",
    },
    {
      title: t("plugins.colStatus"),
      key: "status",
      width: 110,
      render: (_: unknown, row: InstalledPlugin) => statusTag(row, t),
    },
    {
      title: t("plugins.colEnabled"),
      key: "enabled",
      width: 88,
      render: (_: unknown, row: InstalledPlugin) => (
        <Switch
          size="small"
          checked={row.enabled !== false}
          loading={togglingId === row.id}
          disabled={!!row.error}
          onChange={(checked) => void handleToggleEnabled(row, checked)}
        />
      ),
    },
    {
      title: t("plugins.colActions"),
      key: "actions",
      width: 128,
      render: (_: unknown, row: InstalledPlugin) => (
        <div className="inline-flex items-center justify-end gap-1">
          <Button type="link" size="small" onClick={() => setDetail(row)}>
            {t("plugins.viewDetails")}
          </Button>
          <Popconfirm
            title={t("plugins.uninstallConfirm", { id: row.id })}
            onConfirm={() => void handleUninstall(row.id)}
          >
            <Button
              type="text"
              danger
              size="small"
              className="inline-flex items-center justify-center"
              icon={<Trash2 size={15} />}
              aria-label={t("plugins.uninstall")}
            />
          </Popconfirm>
        </div>
      ),
    },
  ];

  return (
    <div className={PLUGIN_PANEL_CLASS}>
      <Collapse
        className="mb-3 shrink-0 rounded-md border border-border bg-muted"
        items={[
          {
            key: "guide",
            label: (
              <span className="inline-flex h-[22px] items-center gap-2 leading-none font-medium [&_svg]:block [&_svg]:shrink-0">
                <BookOpen size={15} />
                {t("plugins.guideTitle")}
              </span>
            ),
            children: (
              <div className="flex flex-col gap-3.5">
                <div className={GUIDE_SECTION_CLASS}>
                  <Text strong>{t("plugins.guideDevelopTitle")}</Text>
                  <Paragraph className={GUIDE_TEXT_CLASS}>
                    {t("plugins.guideDevelopBody")}
                  </Paragraph>
                </div>
                <div className={GUIDE_SECTION_CLASS}>
                  <Text strong>{t("plugins.guidePackageTitle")}</Text>
                  <Paragraph className={GUIDE_TEXT_CLASS}>
                    {t("plugins.guidePackageBody")}
                  </Paragraph>
                </div>
                <div className={GUIDE_SECTION_CLASS}>
                  <Text strong>{t("plugins.guideImportTitle")}</Text>
                  <Paragraph className={GUIDE_TEXT_CLASS}>
                    {t("plugins.guideImportBody")}
                  </Paragraph>
                </div>
                <div className={GUIDE_SECTION_CLASS}>
                  <Text strong>{t("plugins.guideExampleTitle")}</Text>
                  <pre className="mt-1 mb-0 overflow-x-auto rounded-md border border-border bg-muted px-3.5 py-3 [font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-xs leading-[1.55] whitespace-pre-wrap text-foreground">
                    {t("plugins.guideExampleYaml")}
                  </pre>
                </div>
              </div>
            ),
          },
        ]}
      />

      <div className={PLUGIN_TOOLBAR_CLASS}>
        <div className={PLUGIN_TOOLBAR_LEFT_CLASS}>
          <span className={PLUGIN_TOOLBAR_COUNT_CLASS}>
            {t("plugins.totalPlugins", { count: plugins.length })}
          </span>
        </div>
        <div className={PLUGIN_TOOLBAR_RIGHT_CLASS}>
          <Segmented
            size="small"
            value={viewMode}
            onChange={(v) => setViewMode(v as "card" | "table")}
            options={[
              {
                value: "card",
                label: (
                  <span className={VIEW_MODE_LABEL_CLASS}>
                    <LayoutGrid size={14} />
                    {t("plugins.viewCard")}
                  </span>
                ),
              },
              {
                value: "table",
                label: (
                  <span className={VIEW_MODE_LABEL_CLASS}>
                    <List size={14} />
                    {t("plugins.viewTable")}
                  </span>
                ),
              },
            ]}
          />
          <Button loading={reloading} onClick={() => void handleReload()}>
            {t("plugins.reload")}
          </Button>
          <Button
            type="primary"
            icon={<Plus size={16} />}
            onClick={() => setInstallOpen(true)}
          >
            {t("plugins.install")}
          </Button>
        </div>
      </div>

      <div className={PLUGIN_LIST_SCROLL_CLASS}>
        {showCardView ? (
          loading ? (
            <CardSkeleton count={3} />
          ) : plugins.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className={EMPTY_WITH_ACTION_CLASS}>
                  <div>{t("plugins.empty")}</div>
                  <div className={EMPTY_HINT_CLASS}>
                    {t("plugins.emptyHint")}
                  </div>
                  <Button
                    type="primary"
                    icon={<Store size={16} />}
                    onClick={() =>
                      setSearchParams({ tab: "market" }, { replace: true })
                    }
                  >
                    {t("plugins.goToMarket")}
                  </Button>
                </div>
              }
            />
          ) : (
            <OctopCardGrid className={PLUGIN_CARD_GRID_CLASS}>
              {plugins.map((row) => {
                const enabled = row.enabled !== false;
                const desc =
                  row.error || row.description || t("plugins.noDescription");
                const counts = formatPluginCounts(row, t);
                return (
                  <OctopCard
                    key={row.id}
                    clickable
                    className={cn(!enabled && PLUGIN_CARD_DISABLED_CLASS)}
                    onClick={() => setDetail(row)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && setDetail(row)}
                  >
                    <OctopCardHeader>
                      <OctopCardIcon style={{ background: "transparent" }}>
                        <PluginIconView icon={row.icon} size={44} />
                      </OctopCardIcon>
                      <OctopCardTitleBlock>
                        <OctopCardNameRow>
                          <OctopCardName>{row.name || row.id}</OctopCardName>
                          {statusPill(row, t)}
                        </OctopCardNameRow>
                        <OctopCardId
                          value={row.id}
                          label={t("skills.idLabel")}
                          copyTitle={t("skills.copyId")}
                        />
                      </OctopCardTitleBlock>
                      <OctopCardHeaderActions
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Switch
                          size="small"
                          checked={enabled}
                          loading={togglingId === row.id}
                          disabled={!!row.error}
                          onChange={(checked) =>
                            void handleToggleEnabled(row, checked)
                          }
                        />
                      </OctopCardHeaderActions>
                    </OctopCardHeader>
                    <OctopCardDesc title={desc}>{desc}</OctopCardDesc>
                    <OctopCardFooter>
                      <OctopCardFooterStart>
                        {counts ? (
                          <OctopCardHint title={counts}>{counts}</OctopCardHint>
                        ) : null}
                      </OctopCardFooterStart>
                      <OctopCardFooterRight
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Popconfirm
                          title={t("plugins.uninstallConfirm", { id: row.id })}
                          onConfirm={() => void handleUninstall(row.id)}
                        >
                          <OctopCardIconBtn aria-label={t("plugins.uninstall")}>
                            <Trash2 size={14} />
                          </OctopCardIconBtn>
                        </Popconfirm>
                      </OctopCardFooterRight>
                    </OctopCardFooter>
                  </OctopCard>
                );
              })}
            </OctopCardGrid>
          )
        ) : (
          <ResizableTable
            storageKey="admin-plugins"
            className="w-full"
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={plugins}
            pagination={false}
            scroll={{ x: 960 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    <div className={EMPTY_WITH_ACTION_CLASS}>
                      <div>{t("plugins.empty")}</div>
                      <div className={EMPTY_HINT_CLASS}>
                        {t("plugins.emptyHint")}
                      </div>
                      <Button
                        type="primary"
                        icon={<Store size={16} />}
                        onClick={() =>
                          setSearchParams({ tab: "market" }, { replace: true })
                        }
                      >
                        {t("plugins.goToMarket")}
                      </Button>
                    </div>
                  }
                />
              ),
            }}
          />
        )}
      </div>

      <Sheet
        open={!!detail}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDetail(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("plugins.detailTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {detail ? (
              <div className={PLUGIN_DRAWER_CONTENT_CLASS}>
                {detail.error ? (
                  <Alert
                    type="error"
                    showIcon
                    message={detail.error}
                    className="mt-0 mb-4"
                  />
                ) : null}

                <PluginDetailIdentity
                  icon={detail.icon}
                  name={detail.name}
                  id={detail.id}
                  description={detail.description}
                  version={detail.version}
                  trailing={statusTag(detail, t)}
                >
                  <div className="flex flex-col gap-2.5">
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        {t("plugins.colPath")}
                      </span>
                      <span
                        className={cn(DETAIL_VALUE_CLASS, DETAIL_MONO_CLASS)}
                      >
                        {detail.path || "—"}
                      </span>
                    </div>
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        {t("plugins.colUi")}
                      </span>
                      <span
                        className={cn(DETAIL_VALUE_CLASS, DETAIL_MONO_CLASS)}
                      >
                        {detail.ui?.entry || "—"}
                      </span>
                    </div>
                    <div className={DETAIL_ROW_CLASS}>
                      <span className={DETAIL_LABEL_CLASS}>
                        {t("plugins.colRequires")}
                      </span>
                      <span className={DETAIL_VALUE_CLASS}>
                        {(detail.requires || []).length > 0 ? (
                          <span className={PLUGIN_REQUIRES_TAGS_CLASS}>
                            {detail.requires!.map((req) => (
                              <Tag key={req}>{req}</Tag>
                            ))}
                          </span>
                        ) : (
                          "—"
                        )}
                      </span>
                    </div>
                  </div>
                </PluginDetailIdentity>

                <PluginCapabilities
                  tools={detail.tools}
                  skills={detail.skills}
                  hooks={detail.hooks}
                  uiWindows={detail.ui_windows}
                  apps={detail.apps}
                />

                <section className={PLUGIN_DRAWER_SECTION_CLASS}>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className={PLUGIN_DRAWER_SECTION_TITLE_CLASS}>
                        {t("plugins.colEnabled")}
                      </span>
                      <span className="text-xs leading-[1.5] text-muted-foreground">
                        {t("plugins.detailEnableHint")}
                      </span>
                    </div>
                    <Switch
                      checked={detail.enabled !== false}
                      loading={togglingId === detail.id}
                      disabled={!!detail.error}
                      onChange={(checked) =>
                        void handleToggleEnabled(detail, checked)
                      }
                    />
                  </div>
                </section>

                <ResourceVisibilityCollapse
                  allowOwner={false}
                  visibility={detail.visibility === "groups" ? "groups" : "all"}
                  groupIds={detail.group_ids ?? []}
                  hint={t("resourceVisibility.groupAccessHint")}
                  defaultOpen={detail.visibility === "groups"}
                  onChange={(next) => {
                    const nextVisibility: ResourceVisibilityMode =
                      next.visibility === "groups" ? "groups" : "all";
                    if (
                      nextVisibility === "groups" &&
                      next.groupIds.length === 0
                    ) {
                      setDetail({
                        ...detail,
                        visibility: "groups",
                        group_ids: [],
                      });
                      return;
                    }
                    void pluginsApi
                      .setVisibility(detail.id, {
                        visibility: nextVisibility,
                        group_ids:
                          nextVisibility === "groups" ? next.groupIds : [],
                      })
                      .then((updated) => {
                        setDetail(updated);
                        setPlugins((prev) =>
                          prev.map((row) =>
                            row.id === updated.id ? updated : row,
                          ),
                        );
                        message.success(t("plugins.visibilitySaved"));
                      })
                      .catch((err: unknown) => {
                        message.error(
                          apiErrorMessage(
                            err,
                            t("plugins.visibilityFailed"),
                            t,
                          ),
                        );
                      });
                  }}
                />
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <Modal
        title={t("plugins.installTitle")}
        open={installOpen}
        onCancel={closeInstallModal}
        onOk={() => void runInstall(overwrite)}
        confirmLoading={installing}
        okText={t("plugins.install")}
        okButtonProps={{
          disabled: installTab === "url" ? !installUrl.trim() : !selectedFile,
        }}
      >
        <Tabs
          activeKey={installTab}
          onChange={(key) => setInstallTab(key as "url" | "zip")}
          items={[
            {
              key: "url",
              label: t("plugins.installTabUrl"),
              children: (
                <Space
                  direction="vertical"
                  style={{ width: "100%" }}
                  size="middle"
                >
                  <Alert
                    type="info"
                    showIcon
                    message={t("plugins.installUrlHint")}
                  />
                  <Input
                    prefix={<Package size={16} />}
                    placeholder={t("plugins.installUrlPlaceholder")}
                    value={installUrl}
                    onChange={(e) => setInstallUrl(e.target.value)}
                    onPressEnter={() => void runInstall(overwrite)}
                  />
                </Space>
              ),
            },
            {
              key: "zip",
              label: t("plugins.installTabZip"),
              children: (
                <button
                  type="button"
                  className="flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted px-4 py-6 text-muted-foreground transition-[border-color,color] duration-200 hover:border-primary hover:text-foreground"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={22} />
                  <span className="text-center text-sm font-medium break-all text-foreground">
                    {selectedFile
                      ? selectedFile.name
                      : t("plugins.selectZipFile")}
                  </span>
                  <span className="text-center text-xs text-muted-foreground">
                    {t("plugins.selectZipHint")}
                  </span>
                </button>
              ),
            },
          ]}
        />
        <div className="mt-3">
          <Checkbox
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
          >
            {t("plugins.overwriteInstall")}
          </Checkbox>
        </div>
      </Modal>

      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,application/zip"
        style={{ display: "none" }}
        onChange={handleFileSelected}
      />
    </div>
  );
}
