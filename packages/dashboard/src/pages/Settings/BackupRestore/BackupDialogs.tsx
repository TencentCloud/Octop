import type { Dispatch, SetStateAction } from "react";
import { Checkbox, Modal } from "@/ui";
import { useTranslation } from "react-i18next";
import type { BackupFileItem } from "../../../api/modules/backup";

const RESTORE_NOTE_CLASS =
  "mt-0 mb-3 text-[13px] leading-normal text-muted-foreground";

export function BackupDialogs({
  creating,
  createOpen,
  setCreateOpen,
  busy,
  onCreate,
  includeConfig,
  setIncludeConfig,
  includeWorkspaces,
  setIncludeWorkspaces,
  includeSkillPackages,
  setIncludeSkillPackages,
  includePlugins,
  setIncludePlugins,
  includeKnowledge,
  setIncludeKnowledge,
  includeChats,
  setIncludeChats,
  restoring,
  restoreOpen,
  setRestoreOpen,
  confirmRestore,
  pendingRestore,
  setPendingRestore,
  restoreTarget,
  restoreConfig,
  setRestoreConfig,
}: {
  creating: boolean;
  createOpen: boolean;
  setCreateOpen: Dispatch<SetStateAction<boolean>>;
  busy: boolean;
  onCreate: () => void | Promise<void>;
  includeConfig: boolean;
  setIncludeConfig: Dispatch<SetStateAction<boolean>>;
  includeWorkspaces: boolean;
  setIncludeWorkspaces: Dispatch<SetStateAction<boolean>>;
  includeSkillPackages: boolean;
  setIncludeSkillPackages: Dispatch<SetStateAction<boolean>>;
  includePlugins: boolean;
  setIncludePlugins: Dispatch<SetStateAction<boolean>>;
  includeKnowledge: boolean;
  setIncludeKnowledge: Dispatch<SetStateAction<boolean>>;
  includeChats: boolean;
  setIncludeChats: Dispatch<SetStateAction<boolean>>;
  restoring: boolean;
  restoreOpen: boolean;
  setRestoreOpen: Dispatch<SetStateAction<boolean>>;
  confirmRestore: () => void | Promise<void>;
  pendingRestore: BackupFileItem | null;
  setPendingRestore: Dispatch<SetStateAction<BackupFileItem | null>>;
  restoreTarget: string | null;
  restoreConfig: boolean;
  setRestoreConfig: Dispatch<SetStateAction<boolean>>;
}) {
  const { t } = useTranslation();
  return (
    <>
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
    </>
  );
}
