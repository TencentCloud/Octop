import { create } from "zustand";
import i18n from "../i18n";
import {
  backupApi,
  type BackupOperationKind,
  type BackupStatusResponse,
  type CreateBackupOptions,
} from "../api/modules/backup";
import { apiErrorMessage } from "../utils/apiError";
import { message } from "@/utils/message";

export type BackupOpKind = BackupOperationKind | "upload" | null;

export interface BackupOperationContextValue {
  kind: BackupOpKind;
  restoreTarget: string | null;
  uploadPercent: number | null;
  /** True while create / restore / auto / export / upload is in flight. */
  busy: boolean;
  creating: boolean;
  restoring: boolean;
  autoRunning: boolean;
  createBackup: (options: CreateBackupOptions) => Promise<boolean>;
  runAutoBackup: () => Promise<boolean>;
  restoreBackup: (name: string, restoreConfig: boolean) => Promise<boolean>;
  uploadBackup: (file: File) => Promise<boolean>;
  /** Align UI with server lock (call from backup panel while mounted). */
  syncFromServer: () => Promise<void>;
  /** Called by the backup panel so list refresh can run after remote ops finish. */
  setOnSettled: (fn: (() => void) | null) => void;
}

function mapServerOperation(
  op: BackupStatusResponse["operation"],
): BackupOpKind {
  if (op === "create" || op === "auto" || op === "export") return op;
  if (op === "restore") return "restore";
  return "create";
}

function kindPatch(kind: BackupOpKind) {
  return {
    kind,
    busy: kind !== null,
    creating: kind === "create" || kind === "export",
    restoring: kind === "restore",
    autoRunning: kind === "auto",
  };
}

/** Local request owns the kind; server poll must not clear it mid-flight. */
let localOwned = false;
let onSettled: (() => void) | null = null;

function notifySettled() {
  onSettled?.();
}

export const useBackupOperationStore = create<BackupOperationContextValue>()((
  set,
  get,
) => {
  const beginLocal = (next: BackupOpKind) => {
    if (localOwned || get().kind !== null) {
      return false;
    }
    localOwned = true;
    set(kindPatch(next));
    return true;
  };

  const syncFromServer = async () => {
    try {
      const status = await backupApi.getStatus();
      if (localOwned) {
        return;
      }
      if (status.busy) {
        const prev = get().kind;
        set(kindPatch(prev ?? mapServerOperation(status.operation)));
      } else {
        const prev = get().kind;
        set({
          ...kindPatch(prev === "upload" ? prev : null),
          restoreTarget: null,
        });
      }
    } catch {
      // Status is best-effort; ignore transient / permission errors.
    }
  };

  return {
    ...kindPatch(null),
    restoreTarget: null,
    uploadPercent: null,

    setOnSettled: (fn) => {
      onSettled = fn;
    },

    syncFromServer,

    createBackup: async (options) => {
      if (!beginLocal("create")) return false;
      try {
        await backupApi.createBackup(options);
        message.success(i18n.t("backup.createSuccess"));
        notifySettled();
        return true;
      } catch (err: unknown) {
        message.error(
          apiErrorMessage(err, i18n.t("backup.createFailed"), i18n.t),
        );
        return false;
      } finally {
        localOwned = false;
        set(kindPatch(null));
        void syncFromServer();
      }
    },

    runAutoBackup: async () => {
      if (!beginLocal("auto")) return false;
      try {
        await backupApi.runAutoBackup();
        message.success(i18n.t("backup.autoRunSuccess"));
        notifySettled();
        return true;
      } catch (err: unknown) {
        message.error(
          apiErrorMessage(err, i18n.t("backup.autoRunFailed"), i18n.t),
        );
        return false;
      } finally {
        localOwned = false;
        set(kindPatch(null));
        void syncFromServer();
      }
    },

    restoreBackup: async (name, restoreConfig) => {
      if (!beginLocal("restore")) return false;
      set({ restoreTarget: name });
      try {
        const result = await backupApi.restoreBackup(name, restoreConfig);
        message.success(
          i18n.t("backup.importSuccess", {
            agents: result.agents,
            files: result.workspace_files,
          }),
        );
        notifySettled();
        return true;
      } catch (err: unknown) {
        message.error(
          apiErrorMessage(err, i18n.t("backup.importFailed"), i18n.t),
        );
        return false;
      } finally {
        localOwned = false;
        set({ ...kindPatch(null), restoreTarget: null });
        void syncFromServer();
      }
    },

    uploadBackup: async (file) => {
      if (!beginLocal("upload")) return false;
      set({ uploadPercent: 0 });
      try {
        await backupApi.uploadBackup(file, (p) => set({ uploadPercent: p }));
        set({ uploadPercent: 100 });
        message.success(i18n.t("backup.uploadSuccess", { name: file.name }));
        notifySettled();
        return true;
      } catch (err: unknown) {
        const detail = err instanceof Error ? err.message : String(err);
        message.error(detail || i18n.t("backup.uploadFailed"));
        return false;
      } finally {
        localOwned = false;
        set({ ...kindPatch(null), uploadPercent: null });
      }
    },
  };
});
