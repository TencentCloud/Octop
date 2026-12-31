import {
  Button,
  Checkbox,
  Input,
  InputNumber,
  Progress,
  Select,
  Spin,
  Switch,
  Upload,
  type ColumnsType,
} from "@octop/ui";
import {
  CalendarClock,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload as UploadIcon,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { BackupFileItem } from "@/api/modules/backup";
import { formatServerIsoDateTime } from "@/utils/formatMessageTime";
import { TabPanelHeader } from "../AdvancedSettings/TabPanelHeader";
import { MirrorStatusTag } from "./RemoteBackupSection";
import {
  BackupContentsTags,
  formatSize,
  parseIntervalSeconds,
} from "./backupFiles";

export const SCHEDULE_DAILY = "cron:0 4 * * *";
export const SCHEDULE_WEEKLY = "cron:0 4 * * 0";
export const SCHEDULE_12H = "interval:43200";
export const PRESET_SCHEDULES = new Set([
  SCHEDULE_DAILY,
  SCHEDULE_WEEKLY,
  SCHEDULE_12H,
]);

const SECTION_CLASS = "mb-3";
const AUTO_ROW_CLASS =
  "m-0 grid grid-cols-[minmax(130px,160px)_minmax(0,1fr)] items-center gap-3 text-[13px] text-foreground max-md:grid-cols-1 max-md:gap-2";
const AUTO_CONTROL_CLASS = "w-full max-w-[320px]";
const AUTO_HINT_CLASS = "text-xs leading-[1.4] text-muted-foreground";
const ACTIONS_CLASS =
  "flex flex-wrap items-center gap-3 max-md:mb-4 max-md:flex-col max-md:items-stretch max-md:gap-4 max-md:[&_.octop-btn]:w-full max-md:[&_.octop-upload]:block max-md:[&_.octop-upload]:w-full";

const PROGRESS_LABEL_CLASS = "mb-1.5 text-[13px] text-muted-foreground";

export function BackupStoredToolbar({
  creating,
  busy,
  uploadPercent,
  restoring,
  backingUp,
  onOpenCreate,
  onUpload,
  onRefresh,
}: {
  creating: boolean;
  busy: boolean;
  uploadPercent: number | null;
  restoring: boolean;
  backingUp: boolean;
  onOpenCreate: () => void;
  onUpload: (file: File) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className={ACTIONS_CLASS}>
        <Button
          type="primary"
          icon={<Plus size={14} />}
          loading={creating}
          disabled={busy && !creating}
          onClick={onOpenCreate}
        >
          {creating ? t("backup.creating") : t("backup.createButton")}
        </Button>
        <Upload
          accept=".tar.gz,.tgz,application/gzip,application/x-gzip"
          showUploadList={false}
          disabled={busy}
          beforeUpload={(file) => {
            onUpload(file);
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
          onClick={onRefresh}
        >
          {t("common.refresh")}
        </Button>
      </div>
      {(uploadPercent !== null || restoring || backingUp) && (
        <div className="mt-3 max-w-120">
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
              <div className={PROGRESS_LABEL_CLASS}>{t("backup.creating")}</div>
              <Progress percent={100} status="active" showInfo={false} />
            </>
          )}
        </div>
      )}
    </>
  );
}

export function buildBackupColumns({
  t,
  serverTimezone,
  cloudDestination,
  downloading,
  restoringThisName,
  busy,
  onDownload,
  onOpenRestore,
  onDelete,
}: {
  t: TFunction;
  serverTimezone: string;
  cloudDestination: boolean;
  downloading: string | null;
  restoringThisName: string | null;
  busy: boolean;
  onDownload: (row: BackupFileItem) => void;
  onOpenRestore: (row: BackupFileItem) => void;
  onDelete: (row: BackupFileItem) => void;
}): ColumnsType<BackupFileItem> {
  return [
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
            onClick={() => onDownload(row)}
          >
            {t("common.download")}
          </Button>
          <Button
            type="link"
            size="small"
            icon={<RotateCcw size={14} />}
            loading={restoringThisName === row.name}
            disabled={busy}
            onClick={() => onOpenRestore(row)}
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
}

export function BackupAutoScheduleSection({
  autoLoading,
  autoEnabled,
  setAutoEnabled,
  schedulePreset,
  setSchedulePreset,
  autoSchedule,
  setAutoSchedule,
  autoRetention,
  setAutoRetention,
  autoIncludeConfig,
  setAutoIncludeConfig,
  autoIncludeWorkspaces,
  setAutoIncludeWorkspaces,
  autoIncludeSkillPackages,
  setAutoIncludeSkillPackages,
  autoIncludePlugins,
  setAutoIncludePlugins,
  autoIncludeKnowledge,
  setAutoIncludeKnowledge,
  autoIncludeChats,
  setAutoIncludeChats,
  autoScheduled,
  autoSaving,
  autoRunning,
  busy,
  onSaveAuto,
  onRunAuto,
}: {
  autoLoading: boolean;
  autoEnabled: boolean;
  setAutoEnabled: (v: boolean) => void;
  schedulePreset: string;
  setSchedulePreset: (v: string) => void;
  autoSchedule: string;
  setAutoSchedule: (v: string) => void;
  autoRetention: number;
  setAutoRetention: (v: number) => void;
  autoIncludeConfig: boolean;
  setAutoIncludeConfig: (v: boolean) => void;
  autoIncludeWorkspaces: boolean;
  setAutoIncludeWorkspaces: (v: boolean) => void;
  autoIncludeSkillPackages: boolean;
  setAutoIncludeSkillPackages: (v: boolean) => void;
  autoIncludePlugins: boolean;
  setAutoIncludePlugins: (v: boolean) => void;
  autoIncludeKnowledge: boolean;
  setAutoIncludeKnowledge: (v: boolean) => void;
  autoIncludeChats: boolean;
  setAutoIncludeChats: (v: boolean) => void;
  autoScheduled: boolean;
  autoSaving: boolean;
  autoRunning: boolean;
  busy: boolean;
  onSaveAuto: () => void;
  onRunAuto: () => void;
}) {
  const { t } = useTranslation();
  const customIntervalSeconds = parseIntervalSeconds(autoSchedule);

  return (
    <>
      <TabPanelHeader
        icon={<CalendarClock size={22} />}
        title={t("backup.autoTitle")}
        description={t("backup.autoDesc")}
      />
      <section className={SECTION_CLASS}>
        <Spin spinning={autoLoading}>
          <div className="flex max-w-180 flex-col gap-2.5">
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
                onClick={onSaveAuto}
              >
                {t("backup.autoSave")}
              </Button>
              <Button
                loading={autoRunning}
                disabled={busy && !autoRunning}
                onClick={onRunAuto}
              >
                {autoRunning ? t("backup.creating") : t("backup.autoRunNow")}
              </Button>
            </div>
          </div>
        </Spin>
      </section>
    </>
  );
}
