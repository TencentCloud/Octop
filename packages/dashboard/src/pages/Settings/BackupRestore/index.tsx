import { useCallback, useEffect, useState } from "react";
import { Divider, Empty, Spin, Table, message, Modal } from "@octop/ui";

import { Archive } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  backupApi,
  type AutoBackupSettings,
  type BackupDestinationOption,
  type BackupFileItem,
  type RemoteBackupSummary,
} from "@/api/modules/backup";
import { useBackupOperation } from "@/context/BackupOperationContext";
import { useServiceRestartContext } from "@/context/ServiceRestartContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { apiErrorMessage } from "@/utils/apiError";
import { PANEL_BODY_CLASS } from "@/layouts/tabPanelLayout";
import { TabPanelHeader } from "../AdvancedSettings/TabPanelHeader";
import { RemoteBackupSection } from "./RemoteBackupSection";
import { BackupFileCard, triggerDownload } from "./backupFiles";
import { BackupDialogs } from "./BackupDialogs";
import {
  BackupAutoScheduleSection,
  BackupStoredToolbar,
  PRESET_SCHEDULES,
  SCHEDULE_DAILY,
  buildBackupColumns,
} from "./BackupAutoScheduleSection";

const SECTION_CLASS = "mb-3";

export default function BackupRestorePanel() {
  const { t } = useTranslation();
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
  }, [t]);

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
  }, [applyAutoSettings, t]);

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
    Modal.confirm({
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

  const columns = buildBackupColumns({
    t,
    serverTimezone,
    cloudDestination,
    downloading,
    restoringThisName,
    busy,
    onDownload: (row) => void onDownload(row),
    onOpenRestore: (row) => {
      setPendingRestore(row);
      setRestoreConfig(row.includes_config !== false);
      setRestoreOpen(true);
    },
    onDelete,
  });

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
        <BackupStoredToolbar
          creating={creating}
          busy={busy}
          uploadPercent={uploadPercent}
          restoring={restoring}
          backingUp={backingUp}
          onOpenCreate={() => setCreateOpen(true)}
          onUpload={(file) => void uploadBackup(file)}
          onRefresh={() => void refresh()}
        />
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
        <div className="mt-2.5 rounded-lg border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)] px-3.5 py-2.25 text-xs leading-normal text-muted-foreground">
          <Archive
            size={14}
            style={{ verticalAlign: "middle", marginRight: 6 }}
          />
          {t("backup.importWarning")}
        </div>
      </section>

      <Divider className="my-3.5" />

      <BackupAutoScheduleSection
        autoLoading={autoLoading}
        autoEnabled={autoEnabled}
        setAutoEnabled={setAutoEnabled}
        schedulePreset={schedulePreset}
        setSchedulePreset={setSchedulePreset}
        autoSchedule={autoSchedule}
        setAutoSchedule={setAutoSchedule}
        autoRetention={autoRetention}
        setAutoRetention={setAutoRetention}
        autoIncludeConfig={autoIncludeConfig}
        setAutoIncludeConfig={setAutoIncludeConfig}
        autoIncludeWorkspaces={autoIncludeWorkspaces}
        setAutoIncludeWorkspaces={setAutoIncludeWorkspaces}
        autoIncludeSkillPackages={autoIncludeSkillPackages}
        setAutoIncludeSkillPackages={setAutoIncludeSkillPackages}
        autoIncludePlugins={autoIncludePlugins}
        setAutoIncludePlugins={setAutoIncludePlugins}
        autoIncludeKnowledge={autoIncludeKnowledge}
        setAutoIncludeKnowledge={setAutoIncludeKnowledge}
        autoIncludeChats={autoIncludeChats}
        setAutoIncludeChats={setAutoIncludeChats}
        autoScheduled={autoScheduled}
        autoSaving={autoSaving}
        autoRunning={autoRunning}
        busy={busy}
        onSaveAuto={() => void onSaveAuto()}
        onRunAuto={() => void onRunAuto()}
      />

      <BackupDialogs
        creating={creating}
        createOpen={createOpen}
        setCreateOpen={setCreateOpen}
        busy={busy}
        onCreate={onCreate}
        includeConfig={includeConfig}
        setIncludeConfig={setIncludeConfig}
        includeWorkspaces={includeWorkspaces}
        setIncludeWorkspaces={setIncludeWorkspaces}
        includeSkillPackages={includeSkillPackages}
        setIncludeSkillPackages={setIncludeSkillPackages}
        includePlugins={includePlugins}
        setIncludePlugins={setIncludePlugins}
        includeKnowledge={includeKnowledge}
        setIncludeKnowledge={setIncludeKnowledge}
        includeChats={includeChats}
        setIncludeChats={setIncludeChats}
        restoring={restoring}
        restoreOpen={restoreOpen}
        setRestoreOpen={setRestoreOpen}
        confirmRestore={confirmRestore}
        pendingRestore={pendingRestore}
        setPendingRestore={setPendingRestore}
        restoreTarget={restoreTarget}
        restoreConfig={restoreConfig}
        setRestoreConfig={setRestoreConfig}
      />
    </div>
  );
}
