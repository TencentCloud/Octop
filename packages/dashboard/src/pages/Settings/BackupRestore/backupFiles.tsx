import { Button, Tag } from "@octop/ui";
import { Download, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BackupFileItem } from "@/api/modules/backup";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { formatServerIsoDateTime } from "@/utils/formatMessageTime";
import { MirrorStatusTag } from "./RemoteBackupSection";

export function triggerDownload(blob: Blob, filename: string) {
  return saveBlobAsFile(blob, filename);
}

export function BackupContentsTags({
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

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Seconds when the spec is `interval:<n>`, otherwise null. */
export function parseIntervalSeconds(spec: string): number | null {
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

export function BackupFileCard({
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
