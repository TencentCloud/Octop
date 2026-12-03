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
  Drawer,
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
} from "antd";
import { message } from "@/utils/antdMessage";
import { modal } from "@/utils/antdModal";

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
import cx from "classnames";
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
import styles from "./index.module.less";
import { PluginIconView } from "./PluginIconView";
import { PluginGroupTag } from "./PluginGroupTag";
import { PluginCardMeta } from "./PluginCardMeta";
import { notifyPluginsChanged, PLUGINS_CHANGED_EVENT } from "./pluginsEvents";

const { Text, Paragraph } = Typography;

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
  const style = row.error
    ? { color: "#ff4d4f", background: "rgba(255, 77, 79, 0.1)" }
    : row.enabled !== false && row.loaded
    ? { color: "#52c41a", background: "rgba(82, 196, 26, 0.12)" }
    : undefined;
  return <OctopCardState style={style}>{label}</OctopCardState>;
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
        <span className={styles.tableNameCell}>
          <PluginIconView icon={row.icon} size={28} />
          <span className={styles.tableNameText}>{row.name || row.id}</span>
        </span>
      ),
    },
    {
      title: t("plugins.colId"),
      dataIndex: "id",
      key: "id",
      width: 160,
      ellipsis: true,
      render: (id: string) => <span className={styles.tableMono}>{id}</span>,
    },
    {
      title: t("plugins.colVersion"),
      dataIndex: "version",
      key: "version",
      width: 96,
      render: (version: string | undefined) => (
        <span className={styles.tableCellSingle}>{version || "—"}</span>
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
        <div className={styles.tableActions}>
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
              className={styles.iconBtn}
              icon={<Trash2 size={15} />}
              aria-label={t("plugins.uninstall")}
            />
          </Popconfirm>
        </div>
      ),
    },
  ];

  return (
    <div className={styles.panel}>
      <Collapse
        className={styles.guide}
        items={[
          {
            key: "guide",
            label: (
              <span className={styles.guideLabel}>
                <BookOpen size={15} />
                {t("plugins.guideTitle")}
              </span>
            ),
            children: (
              <div className={styles.guideBody}>
                <div className={styles.guideSection}>
                  <Text strong>{t("plugins.guideDevelopTitle")}</Text>
                  <Paragraph className={styles.guideText}>
                    {t("plugins.guideDevelopBody")}
                  </Paragraph>
                </div>
                <div className={styles.guideSection}>
                  <Text strong>{t("plugins.guidePackageTitle")}</Text>
                  <Paragraph className={styles.guideText}>
                    {t("plugins.guidePackageBody")}
                  </Paragraph>
                </div>
                <div className={styles.guideSection}>
                  <Text strong>{t("plugins.guideImportTitle")}</Text>
                  <Paragraph className={styles.guideText}>
                    {t("plugins.guideImportBody")}
                  </Paragraph>
                </div>
                <div className={styles.guideSection}>
                  <Text strong>{t("plugins.guideExampleTitle")}</Text>
                  <pre className={styles.codeBlock}>
                    {t("plugins.guideExampleYaml")}
                  </pre>
                </div>
              </div>
            ),
          },
        ]}
      />

      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <span className={styles.toolbarCount}>
            {t("plugins.totalPlugins", { count: plugins.length })}
          </span>
        </div>
        <div className={styles.toolbarRight}>
          <Segmented
            size="small"
            value={viewMode}
            onChange={(v) => setViewMode(v as "card" | "table")}
            options={[
              {
                value: "card",
                label: (
                  <span className={styles.viewModeLabel}>
                    <LayoutGrid size={14} />
                    {t("plugins.viewCard")}
                  </span>
                ),
              },
              {
                value: "table",
                label: (
                  <span className={styles.viewModeLabel}>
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

      {showCardView ? (
        loading ? (
          <div className={styles.loadingSkeleton}>
            <CardSkeleton count={3} />
          </div>
        ) : plugins.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <div className={styles.emptyWithAction}>
                <div>{t("plugins.empty")}</div>
                <div className={styles.emptyHint}>{t("plugins.emptyHint")}</div>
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
          <OctopCardGrid className={styles.cardGrid}>
            {plugins.map((row) => {
              const enabled = row.enabled !== false;
              const desc =
                row.error || row.description || t("plugins.noDescription");
              return (
                <OctopCard
                  key={row.id}
                  clickable
                  className={cx(!enabled && styles.cardDisabled)}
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
                      <OctopCardHint>
                        {t("plugins.clickToViewDetails")}
                      </OctopCardHint>
                    </OctopCardFooterStart>
                    <OctopCardFooterRight onClick={(e) => e.stopPropagation()}>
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
          className={styles.table}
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
                  <div className={styles.emptyWithAction}>
                    <div>{t("plugins.empty")}</div>
                    <div className={styles.emptyHint}>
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

      <Drawer
        title={
          detail ? (
            <div className={styles.drawerTitleBar}>
              <PluginIconView icon={detail.icon} size={32} />
              <div className={styles.drawerTitleMeta}>
                <div className={styles.drawerTitleText}>
                  {detail.name || detail.id}
                </div>
                <div className={styles.drawerTitleId}>{detail.id}</div>
              </div>
            </div>
          ) : (
            t("plugins.detailTitle")
          )
        }
        open={!!detail}
        onClose={() => setDetail(null)}
        width={520}
        destroyOnHidden
        styles={{ body: { paddingTop: 12, paddingBottom: 24 } }}
      >
        {detail ? (
          <div className={styles.drawerContent}>
            {detail.error ? (
              <Alert
                type="error"
                showIcon
                message={detail.error}
                className={styles.drawerAlert}
              />
            ) : null}

            <p className={styles.drawerDesc}>
              {detail.description || t("plugins.noDescription")}
            </p>

            <PluginCardMeta
              kind={detail.kind}
              group={detail.group}
              version={detail.version}
              trailing={
                <>
                  {statusTag(detail, t)}
                  {detail.ui?.entry ? (
                    <Tag color="blue" bordered={false}>
                      {t("plugins.hasUi")}
                    </Tag>
                  ) : null}
                </>
              }
            />

            <div className={styles.drawerEnableRow}>
              <div className={styles.drawerEnableText}>
                <span className={styles.drawerEnableLabel}>
                  {t("plugins.colEnabled")}
                </span>
                <span className={styles.drawerEnableHint}>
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

            <ResourceVisibilityCollapse
              allowOwner={false}
              visibility={detail.visibility === "groups" ? "groups" : "all"}
              groupIds={detail.group_ids ?? []}
              hint={t("resourceVisibility.groupAccessHint")}
              defaultOpen={detail.visibility === "groups"}
              onChange={(next) => {
                const nextVisibility: ResourceVisibilityMode =
                  next.visibility === "groups" ? "groups" : "all";
                if (nextVisibility === "groups" && next.groupIds.length === 0) {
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
                    group_ids: nextVisibility === "groups" ? next.groupIds : [],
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
                      apiErrorMessage(err, t("plugins.visibilityFailed"), t),
                    );
                  });
              }}
            />

            <section className={styles.drawerSection}>
              <h4 className={styles.drawerSectionTitle}>
                {t("plugins.detailInfo")}
              </h4>
              <div className={styles.detailList}>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>
                    {t("plugins.colPath")}
                  </span>
                  <span className={cx(styles.detailValue, styles.detailMono)}>
                    {detail.path || "—"}
                  </span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>
                    {t("plugins.colUi")}
                  </span>
                  <span className={cx(styles.detailValue, styles.detailMono)}>
                    {detail.ui?.entry || "—"}
                  </span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>
                    {t("plugins.colRequires")}
                  </span>
                  <span className={styles.detailValue}>
                    {(detail.requires || []).length > 0 ? (
                      <span className={styles.requiresTags}>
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
            </section>
          </div>
        ) : null}
      </Drawer>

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
                  className={styles.zipPicker}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={22} />
                  <span className={styles.zipPickerTitle}>
                    {selectedFile
                      ? selectedFile.name
                      : t("plugins.selectZipFile")}
                  </span>
                  <span className={styles.zipPickerHint}>
                    {t("plugins.selectZipHint")}
                  </span>
                </button>
              ),
            },
          ]}
        />
        <div className={styles.installOverwriteRow}>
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
