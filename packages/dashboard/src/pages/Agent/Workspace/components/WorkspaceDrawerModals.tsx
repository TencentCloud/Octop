import { Input, Modal, Radio } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { isImeComposing } from "@/utils/ime";
import type { CreateKind } from "./workspaceDrawerModel";

interface WorkspaceDrawerModalsProps {
  archiveImportOpen: boolean;
  archiveImportMode: "merge" | "replace";
  archiveImporting: boolean;
  pendingArchive: File | null;
  setArchiveImportOpen: (open: boolean) => void;
  setArchiveImportMode: (mode: "merge" | "replace") => void;
  setPendingArchive: (file: File | null) => void;
  confirmArchiveImport: () => Promise<void>;
  createKind: CreateKind;
  createOpen: boolean;
  createName: string;
  createSaving: boolean;
  setCreateOpen: (open: boolean) => void;
  setCreateName: (name: string) => void;
  confirmCreate: () => Promise<void>;
  renameOpen: boolean;
  renameValue: string;
  renameSaving: boolean;
  setRenameOpen: (open: boolean) => void;
  setRenameValue: (value: string) => void;
  confirmRename: () => Promise<void>;
}

export function WorkspaceDrawerModals({
  archiveImportOpen,
  archiveImportMode,
  archiveImporting,
  pendingArchive,
  setArchiveImportOpen,
  setArchiveImportMode,
  setPendingArchive,
  confirmArchiveImport,
  createKind,
  createOpen,
  createName,
  createSaving,
  setCreateOpen,
  setCreateName,
  confirmCreate,
  renameOpen,
  renameValue,
  renameSaving,
  setRenameOpen,
  setRenameValue,
  confirmRename,
}: WorkspaceDrawerModalsProps) {
  const { t } = useTranslation();

  return (
    <>
      <Modal
        title={t("workspace.archiveImportTitle")}
        open={archiveImportOpen}
        onCancel={() => {
          if (!archiveImporting) {
            setArchiveImportOpen(false);
            setPendingArchive(null);
          }
        }}
        onOk={() => void confirmArchiveImport()}
        okText={t("workspace.archiveImportConfirm")}
        cancelText={t("common.cancel")}
        confirmLoading={archiveImporting}
        okButtonProps={{ danger: archiveImportMode === "replace" }}
      >
        <p>
          {t("workspace.archiveImportBody", {
            name: pendingArchive?.name ?? "",
          })}
        </p>
        <Radio.Group
          value={archiveImportMode}
          onChange={(e) => setArchiveImportMode(e.target.value)}
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <Radio value="merge">{t("workspace.archiveModeMerge")}</Radio>
          <Radio value="replace">{t("workspace.archiveModeReplace")}</Radio>
        </Radio.Group>
      </Modal>

      <Modal
        title={
          createKind === "folder"
            ? t("workspace.createFolder")
            : t("workspace.createFile")
        }
        open={createOpen}
        onCancel={() => {
          if (!createSaving) setCreateOpen(false);
        }}
        onOk={() => void confirmCreate()}
        okText={t("common.create")}
        cancelText={t("common.cancel")}
        confirmLoading={createSaving}
      >
        <Input
          value={createName}
          onChange={(e) => setCreateName(e.target.value)}
          onPressEnter={(e) => {
            if (!isImeComposing(e)) void confirmCreate();
          }}
          placeholder={
            createKind === "folder"
              ? t("workspace.newFolderName")
              : t("workspace.newFileName")
          }
          autoFocus
        />
      </Modal>

      <Modal
        title={t("workspace.rename")}
        open={renameOpen}
        onCancel={() => {
          if (!renameSaving) setRenameOpen(false);
        }}
        onOk={() => void confirmRename()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        confirmLoading={renameSaving}
      >
        <Input
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onPressEnter={(e) => {
            if (!isImeComposing(e)) void confirmRename();
          }}
          autoFocus
        />
      </Modal>
    </>
  );
}
