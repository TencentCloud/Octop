import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  useBackupOperationStore,
  type BackupOpKind,
  type BackupOperationContextValue,
} from "../stores/backupOperationStore";

export type { BackupOpKind };

const selectAllBackupOperation = (
  s: BackupOperationContextValue,
): BackupOperationContextValue => ({
  kind: s.kind,
  restoreTarget: s.restoreTarget,
  uploadPercent: s.uploadPercent,
  busy: s.busy,
  creating: s.creating,
  restoring: s.restoring,
  autoRunning: s.autoRunning,
  createBackup: s.createBackup,
  runAutoBackup: s.runAutoBackup,
  restoreBackup: s.restoreBackup,
  uploadBackup: s.uploadBackup,
  syncFromServer: s.syncFromServer,
  setOnSettled: s.setOnSettled,
});

export function BackupOperationProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useBackupOperation<T = BackupOperationContextValue>(
  selector: (
    state: BackupOperationContextValue,
  ) => T = selectAllBackupOperation as (
    state: BackupOperationContextValue,
  ) => T,
): T {
  return useBackupOperationStore(useShallow(selector));
}
