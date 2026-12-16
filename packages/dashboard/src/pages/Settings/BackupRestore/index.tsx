import { useCallback, useEffect, useState } from "react";
import {
  App,
  Button,
  Checkbox,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Progress,
  Select,
  Spin,
  Switch,
  Tag,
  Table,
  Upload,
} from "@/ui";

import type { ColumnsType } from "@/ui";
import {
  Archive,
  CalendarClock,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload as UploadIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  backupApi,
  type AutoBackupSettings,
  type BackupDestinationOption,
  type BackupFileItem,
  type RemoteBackupSummary,
} from "../../../api/modules/backup";
import { useBackupOperation } from "../../../context/BackupOperationContext";
import { useServiceRestartContext } from "../../../context/ServiceRestartContext";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { apiErrorMessage } from "../../../utils/apiError";
import { saveBlobAsFile } from "../../../utils/saveBlobAsFile";
import { formatServerIsoDateTime } from "../../../utils/formatMessageTime";
import { TabPanelHeader } from "../AdvancedSettings/TabPanelHeader";
import { PANEL_BODY_CLASS } from "../../../layouts/tabPanelLayout";
import { MirrorStatusTag, RemoteBackupSection } from "./RemoteBackupSection";

const SECTION_CLASS = "mb-3";
const PROGRESS_LABEL_CLASS = "mb-1.5 text-[13px] text-muted-foreground";
const AUTO_ROW_CLASS =
  "m-0 grid grid-cols-[minmax(130px,160px)_minmax(0,1fr)] items-center gap-3 text-[13px] text-foreground max-md:grid-cols-1 max-md:gap-2";
const AUTO_CONTROL_CLASS = "w-full max-w-[320px]";
const AUTO_HINT_CLASS = "text-xs leading-[1.4] text-muted-foreground";
const ACTIONS_CLASS =
  "flex flex-wrap items-center gap-3 max-md:mb-4 max-md:flex-col max-md:items-stretch max-md:gap-4 max-md:[&_.octop-btn]:w-full max-md:[&_.octop-upload]:block max-md:[&_.octop-upload]:w-full";
const RESTORE_NOTE_CLASS =
  "mt-0 mb-3 text-[13px] leading-[1.5] text-muted-foreground";

const SCHEDULE_DAILY = "cron:0 4 * * *";
const SCHEDULE_WEEKLY = "cron:0 4 * * 0";
const SCHEDULE_12H = "interval:43200";

const PRESET_SCHEDULES = new Set([
  SCHEDULE_DAILY,
  SCHEDULE_WEEKLY,
  SCHEDULE_12H,
]);

function triggerDownload(blob: Blob, filename: string) {
  return saveBlobAsFile(blob, filename);
}

function BackupContentsTags({
  row,
  inTable = false,
}: {
  row: BackupFileItem;
  inTable?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={
        inTable ? "mb-0 flex flex-wrap gap-1" : "mb-2.5 flex flex-wrap gap-1.5"
      }
    >
      {row.includes_config ? <Tag>{t("backup.tagConfig")}</Tag> : null}
      {row.includes_workspaces ? <Tag>{t("backup.tagWorkspaces")}</Tag> : null}
      {row.includes_skill_packages ? (
        <Tag>{t("backup.tagSkillPackages")}</Tag>
      ) : null}
      {row.includes_plugins ? <Tag>{t("backup.tagPlugins")}</Tag> : null}
      {row.includes_knowledge ? <Tag>{t("backup.tagKnowledge")}</Tag> : null}
      {row.includes_chats ? <Tag>{t("backup.tagChatsYes")}</Tag> : null}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Seconds when the spec is `interval:<n>`, otherwise null. */
function parseIntervalSeconds(spec: string): number | null {
  const matched = /^interval:(\d+)$/.exec(spec.trim());
  return matched ? Number(matched[1]) : null;
}

interface BackupFileCardProps {
  row: BackupFileItem;
  downloading: boolean;
  restoringThis: boolean;
  busy: boolean;
  timeZone: string;
  cloudDestination: boolean;
  onDownload: (row: BackupFileItem) => void;
  onRestore: (row: BackupFileItem) => void;
  onDelete: (row: BackupFileItem) => void;
}

function BackupFileCard({
  row,
  downloading,
  restoringThis,
  busy,
  timeZone,
  cloudDestination,
  onDownload,
  onRestore,
  onDelete,
}: BackupFileCardProps) {
  const { t } = useTranslation();

  return (
    <div className="rounded-lg border border-border bg-background p-3 shadow-xs">
      <div className="mb-2 text-[13px] leading-[1.4] font-semibold break-all text-foreground">
        {row.name}
      </div>
      <div className="mb-2.5 flex flex-col gap-1 text-xs text-muted-foreground">
        <span>
          {t("backup.colSize")}: {formatSize(row.size)}
        </span>
        <span>
          {t("backup.colCreated")}:{" "}
          {formatServerIsoDateTime(row.created_at, timeZone)}
        </span>
        <span>
          {t("backup.colModified")}:{" "}
          {formatServerIsoDateTime(row.modified_at, timeZone)}
        </span>
        {!cloudDestination ? (
          <MirrorStatusTag status={row.remote_status} />
        ) : null}
      </div>
      <BackupContentsTags row={row} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-2">
        <Button
          size="small"
          icon={<Download size={14} />}
          loading={downloading}
          disabled={busy}
          onClick={() => void onDownload(row)}
        >
          {t("common.download")}
        </Button>
        <Button
          size="small"
          icon={<RotateCcw size={14} />}
          loading={restoringThis}
          disabled={busy}
          onClick={() => onRestore(row)}
        >
          {restoringThis ? t("backup.restoring") : t("backup.restoreAction")}
        </Button>
        <Button
          size="small"
          danger
          icon={<Trash2 size={14} />}
          disabled={busy}
          onClick={() => onDelete(row)}
        >
          {t("common.delete")}
        </Button>
      </div>
    </div>
  );
}

export default function BackupRestorePanel() {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const isMobile = useIsMobile();
  const serverTimezone = useServerTimezone();
  const { isRestarting } = useServiceRestartContext();
  const {
    kind,
    restoreTarget,
    uploadPercent,
    busy: opBusy,
    creating,
    restoring,
    autoRunning,
    createBackup,
    runAutoBackup,
    restoreBackup,
    uploadBackup,
    syncFromServer,
    setOnSettled,
  } = useBackupOperation();

  const [items, setItems] = useState<BackupFileItem[]>([]);
  const [dir, setDir] = useState("");
  const [listSource, setListSource] = useState<"local" | "remote">("local");
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [includeConfig, setIncludeConfig] = useState(true);
  const [includeWorkspaces, setIncludeWorkspaces] = useState(true);
  const [includeSkillPackages, setIncludeSkillPackages] = useState(true);
  const [includePlugins, setIncludePlugins] = useState(true);
  const [includeKnowledge, setIncludeKnowledge] = useState(true);
  const [includeChats, setIncludeChats] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreConfig, setRestoreConfig] = useState(true);
  const [pendingRestore, setPendingRestore] = useState<BackupFileItem | null>(
    null,
  );
  const [downloading, setDownloading] = useState<string | null>(null);

  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoSchedule, setAutoSchedule] = useState(SCHEDULE_DAILY);
  const [schedulePreset, setSchedulePreset] = useState<string>(SCHEDULE_DAILY);
  const [autoRetention, setAutoRetention] = useState(7);
  const [autoIncludeConfig, setAutoIncludeConfig] = useState(true);
  const [autoIncludeWorkspaces, setAutoIncludeWorkspaces] = useState(true);
  const [autoIncludeSkillPackages, setAutoIncludeSkillPackages] =
    useState(true);
  const [autoIncludePlugins, setAutoIncludePlugins] = useState(true);
  const [autoIncludeKnowledge, setAutoIncludeKnowledge] = useState(true);
  const [autoIncludeChats, setAutoIncludeChats] = useState(false);
  const [autoScheduled, setAutoScheduled] = useState(false);
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [remoteEnabled, setRemoteEnabled] = useState(false);
  const [remoteBackendId, setRemoteBackendId] = useState<number | null>(null);
  const [remoteSummary, setRemoteSummary] =
    useState<RemoteBackupSummary | null>(null);
  const [destinations, setDestinations] = useState<BackupDestinationOption[]>(
    [],
  );
  const [remoteToggling, setRemoteToggling] = useState(false);

  const cloudDestination = listSource === "remote" || remoteEnabled;
  const busy = opBusy || isRestarting || autoSaving || remoteToggling;
  const backingUp = creating || autoRunning || kind === "export";
  const restoringThisName = restoring ? restoreTarget : null;

  const customIntervalSeconds = parseIntervalSeconds(autoSchedule);

  const applyAutoSettings = useCallback((data: AutoBackupSettings) => {
    setAutoEnabled(data.auto_enabled);
    setAutoSchedule(data.schedule);
    setAutoRetention(data.retention_count);
    setAutoIncludeConfig(data.include_config);
    setAutoIncludeWorkspaces(data.include_workspaces);
    setAutoIncludeSkillPackages(data.include_skill_packages);
    setAutoIncludePlugins(data.include_plugins);
    setAutoIncludeKnowledge(data.include_knowledge);
    setAutoIncludeChats(data.include_chats);
    setAutoScheduled(Boolean(data.scheduled));
    setRemoteEnabled(Boolean(data.remote_enabled));
    setRemoteBackendId(data.remote_backend_id ?? null);
    setRemoteSummary(data.remote ?? null);
    setDestinations(Array.isArray(data.destinations) ? data.destinations : []);
    setSchedulePreset(
      PRESET_SCHEDULES.has(data.schedule) ? data.schedule : "custom",
    );
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await backupApi.listBackups();
      setItems(data.items);
      setDir(data.dir);
      setListSource(data.source === "remote" ? "remote" : "local");
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("backup.listFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [message, t]);

  const refreshAuto = useCallback(async () => {
    setAutoLoading(true);
    try {
      const data = await backupApi.getAutoSettings();
      applyAutoSettings(data);
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("backup.autoLoadFailed"), t));
    } finally {
      setAutoLoading(false);
    }
  }, [applyAutoSettings, message, t]);

  useEffect(() => {
    void refresh();
    void refreshAuto();
  }, [refresh, refreshAuto]);

  useEffect(() => {
    setOnSettled(() => {
      void refresh();
    });
    return () => setOnSettled(null);
  }, [refresh, setOnSettled]);

  // Re-attach to in-flight server ops after remount / hard refresh.
  useEffect(() => {
    void syncFromServer();
    const id = window.setInterval(() => {
      void syncFromServer();
    }, 2000);
    return () => window.clearInterval(id);
  }, [syncFromServer]);

  // Keep modal open while a restore for this selection is running (incl. after remount).
  useEffect(() => {
    if (restoring && restoreTarget) {
      setRestoreOpen(true);
      setPendingRestore((prev) =>
        prev?.name === restoreTarget
          ? prev
          : ({ name: restoreTarget } as BackupFileItem),
      );
    }
  }, [restoring, restoreTarget]);

  const onCreate = async () => {
    const ok = await createBackup({
      include_config: includeConfig,
      include_workspaces: includeWorkspaces,
      include_skill_packages: includeSkillPackages,
      include_plugins: includePlugins,
      include_knowledge: includeKnowledge,
      include_chats: includeChats,
    });
    if (ok) setCreateOpen(false);
  };

  const onSaveAuto = async () => {
    setAutoSaving(true);
    try {
      const data = await backupApi.updateAutoSettings({
        auto_enabled: autoEnabled,
        schedule: autoSchedule.trim() || SCHEDULE_DAILY,
        retention_count: autoRetention,
        include_config: autoIncludeConfig,
        include_workspaces: autoIncludeWorkspaces,
        include_skill_packages: autoIncludeSkillPackages,
        include_plugins: autoIncludePlugins,
        include_knowledge: autoIncludeKnowledge,
        include_chats: autoIncludeChats,
        remote_enabled: remoteEnabled,
        remote_backend_id: remoteBackendId,
      });
      applyAutoSettings(data);
      message.success(t("backup.autoSaveSuccess"));
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("backup.autoSaveFailed"), t));
    } finally {
      setAutoSaving(false);
    }
  };

  const onRunAuto = async () => {
    await runAutoBackup();
  };

  const onDownload = async (row: BackupFileItem) => {
    setDownloading(row.name);
    try {
      const blob = await backupApi.downloadBackup(row.name);
      await triggerDownload(blob, row.name);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(detail || t("backup.exportFailed"));
    } finally {
      setDownloading(null);
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestore) return;
    const name = pendingRestore.name;
    const ok = await restoreBackup(name, restoreConfig);
    if (ok) {
      setRestoreOpen(false);
      setPendingRestore(null);
    }
  };

  const onDelete = (row: BackupFileItem) => {
    if (busy) return;
    modal.confirm({
      title: t("backup.deleteConfirmTitle"),
      content: t("backup.deleteConfirmBody", { name: row.name }),
      okText: t("common.delete"),
      okType: "danger",
      cancelText: t("common.cancel"),
      onOk: async () => {
        await backupApi.deleteBackup(row.name);
        message.success(t("backup.deleteSuccess"));
        await refresh();
      },
    });
  };

  const onSelectDestination = async (backendId: number | null) => {
    setRemoteToggling(true);
    try {
      const nextEnabled = backendId != null;
      const selected = nextEnabled
        ? destinations.find((d) => d.id === backendId)
        : null;
      const selectedName =
        selected?.label?.trim() ||
        selected?.name ||
        t("backup.destinationRemote");
      const data = await backupApi.updateAutoSettings({
        auto_enabled: autoEnabled,
        schedule: autoSchedule.trim() || SCHEDULE_DAILY,
        retention_count: autoRetention,
        include_config: autoIncludeConfig,
        include_workspaces: autoIncludeWorkspaces,
        include_skill_packages: autoIncludeSkillPackages,
        include_plugins: autoIncludePlugins,
        include_knowledge: autoIncludeKnowledge,
        include_chats: autoIncludeChats,
        remote_enabled: nextEnabled,
        remote_backend_id: nextEnabled ? backendId : remoteBackendId,
      });
      applyAutoSettings(data);
      message.success(
        nextEnabled
          ? t("backup.remoteEnabledOn", { name: selectedName })
          : t("backup.remoteEnabledOff"),
      );
      // Destination is already saved; remote list may still fail independently.
      await refresh();
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("backup.remoteEnableFailed"), t));
    } finally {
      setRemoteToggling(false);
    }
  };

  const columns: ColumnsType<BackupFileItem> = [
    {
      title: t("backup.colName"),
      dataIndex: "name",
      key: "name",
      width: 220,
      ellipsis: true,
    },
    {
      title: t("backup.colSize"),
      dataIndex: "size",
      key: "size",
      width: 100,
      render: (size: number) => formatSize(size),
    },
    {
      title: t("backup.colCreated"),
      dataIndex: "created_at",
      key: "created_at",
      width: 200,
      render: (v: string) => (
        <span className="text-xs whitespace-nowrap tabular-nums text-muted-foreground">
          {formatServerIsoDateTime(v, serverTimezone)}
        </span>
      ),
    },
    {
      title: t("backup.colModified"),
      dataIndex: "modified_at",
      key: "modified_at",
      width: 200,
      render: (v: string) => (
        <span className="text-xs whitespace-nowrap tabular-nums text-muted-foreground">
          {formatServerIsoDateTime(v, serverTimezone)}
        </span>
      ),
    },
    ...(cloudDestination
      ? []
      : [
          {
            title: t("backup.colRemote"),
            key: "remote_status",
            width: 110,
            render: (_: unknown, row: BackupFileItem) => (
              <MirrorStatusTag status={row.remote_status} />
            ),
          } as ColumnsType<BackupFileItem>[number],
        ]),
    {
      title: t("backup.colContents"),
      key: "contents",
      width: 260,
      render: (_: unknown, row: BackupFileItem) => (
        <BackupContentsTags row={row} inTable />
      ),
    },
    {
      title: t("backup.colActions"),
      key: "actions",
      width: 225,
      render: (_: unknown, row) => (
        <div className="flex flex-nowrap gap-1 whitespace-nowrap">
          <Button
            type="link"
            size="small"
            icon={<Download size={14} />}
            loading={downloading === row.name}
            disabled={busy}
            onClick={() => void onDownload(row)}
          >
            {t("common.download")}
          </Button>
          <Button
            type="link"
            size="small"
            icon={<RotateCcw size={14} />}
            loading={restoringThisName === row.name}
            disabled={busy}
            onClick={() => {
              setPendingRestore(row);
              setRestoreConfig(row.includes_config !== false);
              setRestoreOpen(true);
            }}
          >
            {restoringThisName === row.name
              ? t("backup.restoring")
              : t("backup.restoreAction")}
          </Button>
          <Button
            type="link"
            size="small"
            danger
            icon={<Trash2 size={14} />}
            disabled={busy}
            onClick={() => onDelete(row)}
          >
            {t("common.delete")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className={PANEL_BODY_CLASS}>
      <RemoteBackupSection
        summary={remoteSummary}
        destinations={destinations}
        busy={busy}
        timeZone={serverTimezone}
        onSelectDestination={onSelectDestination}
        selectingDestination={remoteToggling}
      />

      <Divider className="my-3.5" />

      <TabPanelHeader
        icon={<Archive size={22} />}
        title={t(
          cloudDestination ? "backup.storedTitleRemote" : "backup.storedTitle",
        )}
        description={
          <>
            {t(
              cloudDestination
                ? "backup.storedDescRemote"
                : "backup.storedDesc",
            )}
            {!cloudDestination && dir ? (
              <>
                <br />
                <code className="mt-1 inline-block rounded bg-muted px-2 py-0.5 text-xs">
                  {dir}
                </code>
              </>
            ) : null}
          </>
        }
      />
      <section className={SECTION_CLASS}>
        <div className={ACTIONS_CLASS}>
          <Button
            type="primary"
            icon={<Plus size={14} />}
            loading={creating}
            disabled={busy && !creating}
            onClick={() => setCreateOpen(true)}
          >
            {creating ? t("backup.creating") : t("backup.createButton")}
          </Button>
          <Upload
            accept=".tar.gz,.tgz,application/gzip,application/x-gzip"
            showUploadList={false}
            disabled={busy}
            beforeUpload={(file) => {
              void uploadBackup(file);
              return false;
            }}
          >
            <Button icon={<UploadIcon size={14} />} disabled={busy}>
              {t("backup.uploadButton")}
            </Button>
          </Upload>
          <Button
            icon={<RefreshCw size={14} />}
            disabled={busy}
            onClick={() => void refresh()}
          >
            {t("common.refresh")}
          </Button>
        </div>
        {(uploadPercent !== null || restoring || backingUp) && (
          <div className="mt-3 max-w-[480px]">
            {uploadPercent !== null ? (
              <>
                <div className={PROGRESS_LABEL_CLASS}>
                  {t("backup.uploading", { percent: uploadPercent })}
                </div>
                <Progress percent={uploadPercent} status="active" />
              </>
            ) : restoring ? (
              <>
                <div className={PROGRESS_LABEL_CLASS}>
                  {t("backup.restoring")}
                </div>
                <Progress percent={100} status="active" showInfo={false} />
              </>
            ) : (
              <>
                <div className={PROGRESS_LABEL_CLASS}>
                  {t("backup.creating")}
                </div>
                <Progress percent={100} status="active" showInfo={false} />
              </>
            )}
          </div>
        )}
        {isMobile ? (
          loading && items.length === 0 ? (
            <div className="mt-4 flex justify-center py-12 max-md:mt-0">
              <Spin />
            </div>
          ) : items.length === 0 ? (
            <Empty
              className="mt-4 max-md:mt-0"
              description={t("backup.emptyList")}
            />
          ) : (
            <Spin spinning={loading} className="mt-4 block max-md:mt-0">
              <div className="flex flex-col gap-2.5">
                {items.map((row) => (
                  <BackupFileCard
                    key={row.name}
                    row={row}
                    downloading={downloading === row.name}
                    restoringThis={restoringThisName === row.name}
                    busy={busy}
                    timeZone={serverTimezone}
                    cloudDestination={cloudDestination}
                    onDownload={onDownload}
                    onRestore={(item) => {
                      setPendingRestore(item);
                      setRestoreConfig(item.includes_config !== false);
                      setRestoreOpen(true);
                    }}
                    onDelete={onDelete}
                  />
                ))}
              </div>
            </Spin>
          )
        ) : (
          <Table
            className="mt-2.5"
            rowKey="name"
            size="small"
            scroll={{ x: "max-content" }}
            loading={loading}
            columns={columns}
            dataSource={items}
            pagination={false}
            locale={{ emptyText: t("backup.emptyList") }}
          />
        )}
        <div className="mt-2.5 rounded-lg border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)] px-3 py-[9px] text-xs leading-[1.5] text-muted-foreground">
          <Archive
            size={14}
            style={{ verticalAlign: "middle", marginRight: 6 }}
          />
          {t("backup.importWarning")}
        </div>
      </section>

      <Divider className="my-3.5" />

      <TabPanelHeader
        icon={<CalendarClock size={22} />}
        title={t("backup.autoTitle")}
        description={t("backup.autoDesc")}
      />
      <section className={SECTION_CLASS}>
        <Spin spinning={autoLoading}>
          <div className="flex max-w-[720px] flex-col gap-2.5">
            <label className={AUTO_ROW_CLASS}>
              <span>{t("backup.autoEnabled")}</span>
              <Switch
                className="justify-self-start"
                checked={autoEnabled}
                disabled={busy}
                onChange={setAutoEnabled}
              />
            </label>
            <label className={AUTO_ROW_CLASS}>
              <span>{t("backup.autoSchedule")}</span>
              <Select
                className={AUTO_CONTROL_CLASS}
                value={schedulePreset}
                disabled={busy}
                options={[
                  {
                    value: SCHEDULE_DAILY,
                    label: t("backup.autoScheduleDaily"),
                  },
                  {
                    value: SCHEDULE_WEEKLY,
                    label: t("backup.autoScheduleWeekly"),
                  },
                  {
                    value: SCHEDULE_12H,
                    label: t("backup.autoSchedule12h"),
                  },
                  {
                    value: "custom",
                    label: t("backup.autoScheduleCustom"),
                  },
                ]}
                onChange={(value) => {
                  setSchedulePreset(value);
                  if (value !== "custom") {
                    setAutoSchedule(value);
                  }
                }}
              />
            </label>
            {schedulePreset === "custom" ? (
              <label className={AUTO_ROW_CLASS}>
                <span />
                <div className="flex w-full max-w-[320px] flex-col gap-1.5">
                  <Input
                    value={autoSchedule}
                    disabled={busy}
                    onChange={(e) => setAutoSchedule(e.target.value)}
                    placeholder={SCHEDULE_DAILY}
                  />
                  <span className={AUTO_HINT_CLASS}>
                    {t("backup.autoScheduleHint")}
                  </span>
                  {customIntervalSeconds !== null ? (
                    <span className={AUTO_HINT_CLASS}>
                      {t("backup.autoIntervalPreview", {
                        seconds: customIntervalSeconds,
                        hours: (customIntervalSeconds / 3600).toFixed(1),
                      })}
                    </span>
                  ) : null}
                </div>
              </label>
            ) : null}
            <label className={AUTO_ROW_CLASS}>
              <span>{t("backup.autoRetention")}</span>
              <InputNumber
                className={AUTO_CONTROL_CLASS}
                min={1}
                max={365}
                value={autoRetention}
                disabled={busy}
                onChange={(v) =>
                  setAutoRetention(typeof v === "number" ? v : 7)
                }
              />
            </label>
            <div className={AUTO_ROW_CLASS}>
              <span>{t("backup.autoContent")}</span>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(175px,1fr))] items-center gap-x-3 gap-y-1.5">
                <Checkbox checked disabled>
                  {t("backup.includeDatabase")}
                </Checkbox>
                <Checkbox
                  checked={autoIncludeConfig}
                  disabled={busy}
                  onChange={(e) => setAutoIncludeConfig(e.target.checked)}
                >
                  {t("backup.includeConfig")}
                </Checkbox>
                <Checkbox
                  checked={autoIncludeWorkspaces}
                  disabled={busy}
                  onChange={(e) => setAutoIncludeWorkspaces(e.target.checked)}
                >
                  {t("backup.includeWorkspaces")}
                </Checkbox>
                <Checkbox
                  checked={autoIncludeSkillPackages}
                  disabled={busy}
                  onChange={(e) =>
                    setAutoIncludeSkillPackages(e.target.checked)
                  }
                >
                  {t("backup.includeSkillPackages")}
                </Checkbox>
                <Checkbox
                  checked={autoIncludePlugins}
                  disabled={busy}
                  onChange={(e) => setAutoIncludePlugins(e.target.checked)}
                >
                  {t("backup.includePlugins")}
                </Checkbox>
                <Checkbox
                  checked={autoIncludeKnowledge}
                  disabled={busy}
                  onChange={(e) => setAutoIncludeKnowledge(e.target.checked)}
                >
                  {t("backup.includeKnowledge")}
                </Checkbox>
                <Checkbox
                  checked={autoIncludeChats}
                  disabled={busy}
                  onChange={(e) => setAutoIncludeChats(e.target.checked)}
                >
                  {t("backup.includeChats")}
                </Checkbox>
              </div>
            </div>
            <div className="text-xs text-muted-foreground">
              {autoScheduled
                ? t("backup.autoScheduled")
                : t("backup.autoNotScheduled")}
            </div>
            <div className={ACTIONS_CLASS}>
              <Button
                type="primary"
                loading={autoSaving}
                disabled={busy && !autoSaving}
                onClick={() => void onSaveAuto()}
              >
                {t("backup.autoSave")}
              </Button>
              <Button
                loading={autoRunning}
                disabled={busy && !autoRunning}
                onClick={() => void onRunAuto()}
              >
                {autoRunning ? t("backup.creating") : t("backup.autoRunNow")}
              </Button>
            </div>
          </div>
        </Spin>
      </section>

      <Modal
        title={t("backup.createModalTitle")}
        open={createOpen}
        onCancel={() => {
          if (!creating) setCreateOpen(false);
        }}
        onOk={() => void onCreate()}
        okText={creating ? t("backup.creating") : t("backup.createButton")}
        cancelText={t("common.cancel")}
        confirmLoading={creating}
        okButtonProps={{ disabled: busy && !creating }}
        cancelButtonProps={{ disabled: creating }}
      >
        <p>{t("backup.createModalDesc")}</p>
        <div className="mt-4 flex flex-col gap-3">
          <Checkbox checked disabled>
            {t("backup.includeDatabase")}
          </Checkbox>
          <Checkbox
            checked={includeConfig}
            disabled={creating}
            onChange={(e) => setIncludeConfig(e.target.checked)}
          >
            {t("backup.includeConfig")}
          </Checkbox>
          <Checkbox
            checked={includeWorkspaces}
            disabled={creating}
            onChange={(e) => setIncludeWorkspaces(e.target.checked)}
          >
            {t("backup.includeWorkspaces")}
          </Checkbox>
          <Checkbox
            checked={includeSkillPackages}
            disabled={creating}
            onChange={(e) => setIncludeSkillPackages(e.target.checked)}
          >
            {t("backup.includeSkillPackages")}
          </Checkbox>
          <Checkbox
            checked={includePlugins}
            disabled={creating}
            onChange={(e) => setIncludePlugins(e.target.checked)}
          >
            {t("backup.includePlugins")}
          </Checkbox>
          <Checkbox
            checked={includeKnowledge}
            disabled={creating}
            onChange={(e) => setIncludeKnowledge(e.target.checked)}
          >
            {t("backup.includeKnowledge")}
          </Checkbox>
          <Checkbox
            checked={includeChats}
            disabled={creating}
            onChange={(e) => setIncludeChats(e.target.checked)}
          >
            {t("backup.includeChats")}
          </Checkbox>
          <span className="pl-6 text-xs leading-[1.4] text-muted-foreground">
            {t("backup.includeChatsHint")}
          </span>
        </div>
      </Modal>

      <Modal
        title={t("backup.importConfirmTitle")}
        open={restoreOpen}
        onCancel={() => {
          if (!restoring) {
            setRestoreOpen(false);
            setPendingRestore(null);
          }
        }}
        onOk={() => void confirmRestore()}
        okText={restoring ? t("backup.restoring") : t("backup.importConfirmOk")}
        cancelText={t("common.cancel")}
        confirmLoading={restoring}
        okButtonProps={{ danger: true, disabled: busy && !restoring }}
        cancelButtonProps={{ disabled: restoring }}
      >
        <p>
          {t("backup.importConfirmBody", {
            name: pendingRestore?.name ?? restoreTarget ?? "",
          })}
        </p>
        {pendingRestore?.includes_chats === false ? (
          <p className={RESTORE_NOTE_CLASS}>{t("backup.restoreKeepChats")}</p>
        ) : null}
        {pendingRestore?.includes_workspaces === false ? (
          <p className={RESTORE_NOTE_CLASS}>
            {t("backup.restoreNoWorkspaces")}
          </p>
        ) : null}
        {pendingRestore?.includes_skill_packages === false ? (
          <p className={RESTORE_NOTE_CLASS}>
            {t("backup.restoreNoSkillPackages")}
          </p>
        ) : null}
        {pendingRestore?.includes_plugins === false ? (
          <p className={RESTORE_NOTE_CLASS}>{t("backup.restoreNoPlugins")}</p>
        ) : null}
        {pendingRestore?.includes_knowledge === false ? (
          <p className={RESTORE_NOTE_CLASS}>{t("backup.restoreNoKnowledge")}</p>
        ) : null}
        <div className="mt-3">
          <Checkbox
            checked={restoreConfig}
            disabled={restoring || pendingRestore?.includes_config === false}
            onChange={(e) => setRestoreConfig(e.target.checked)}
          >
            {t("backup.restoreConfig")}
          </Checkbox>
        </div>
        {pendingRestore?.includes_config === false ? (
          <p className={RESTORE_NOTE_CLASS}>{t("backup.restoreNoConfig")}</p>
        ) : null}
      </Modal>
    </div>
  );
}
