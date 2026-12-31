import { useState, type Dispatch, type SetStateAction } from "react";
import { message } from "@octop/ui";
import type { TFunction } from "i18next";
import { workspaceApi } from "@/api/modules/workspace";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { getMediaKind } from "../utils/mediaKind";
import { isProbablyText } from "../utils/fileKind";
import {
  isProtectedPath,
  joinPath,
  nodeKey,
  parentDir,
  type CreateKind,
  type FileInfo,
  type TreeKey,
} from "./workspaceDrawerModel";
import {
  createWorkspaceEntryFile,
  mkdirWorkspaceEntryDir,
  moveWorkspaceEntry,
  readWorkspaceFile,
  type WorkspaceTarget,
} from "./workspaceDrawerApi";

interface UseWorkspaceDrawerDialogsParams {
  agentId: string;
  projectWorkspaceId: string | null;
  hasTarget: boolean;
  isMobile: boolean;
  selectedKey: string | null;
  setSelectedKey: Dispatch<SetStateAction<string | null>>;
  setContent: Dispatch<SetStateAction<string>>;
  setEditMode: Dispatch<SetStateAction<boolean>>;
  setDirEntries: Dispatch<SetStateAction<FileInfo[]>>;
  setFileLoading: Dispatch<SetStateAction<boolean>>;
  setMobilePane: Dispatch<SetStateAction<"tree" | "viewer">>;
  reloadBranch: (dirPath: string) => Promise<void>;
  refreshRoot: (opts?: { activateRoot?: boolean }) => Promise<void>;
  t: TFunction;
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  const text = String(err);
  return text || fallback;
}

function formatArchiveWarnings(warnings?: string[]): string {
  return warnings && warnings.length > 0 ? warnings.join(" ") : "";
}

export function useWorkspaceDrawerDialogs({
  agentId,
  projectWorkspaceId,
  hasTarget,
  isMobile,
  selectedKey,
  setSelectedKey,
  setContent,
  setEditMode,
  setDirEntries,
  setFileLoading,
  setMobilePane,
  reloadBranch,
  refreshRoot,
  t,
}: UseWorkspaceDrawerDialogsParams) {
  const [archiveExporting, setArchiveExporting] = useState(false);
  const [archiveImportOpen, setArchiveImportOpen] = useState(false);
  const [archiveImportMode, setArchiveImportMode] = useState<
    "merge" | "replace"
  >("merge");
  const [pendingArchive, setPendingArchive] = useState<File | null>(null);
  const [archiveImporting, setArchiveImporting] = useState(false);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<TreeKey | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState<CreateKind>("file");
  const [createParent, setCreateParent] = useState("/");
  const [createName, setCreateName] = useState("");
  const [createSaving, setCreateSaving] = useState(false);

  const target: WorkspaceTarget = { agentId, projectWorkspaceId };

  const openCreate = (kind: CreateKind, parentPath: string) => {
    setCreateKind(kind);
    setCreateParent(parentPath);
    setCreateName("");
    setCreateOpen(true);
  };

  const confirmCreate = async () => {
    if (!hasTarget || !createName.trim()) return;
    const name = createName.trim();
    if (
      name.includes("/") ||
      name.includes("\\") ||
      name === "." ||
      name === ".."
    ) {
      message.warning(t("workspace.createFailed"));
      return;
    }
    const dest = joinPath(createParent, name);
    if (isProtectedPath(dest)) {
      message.warning(t("workspace.protectedPath"));
      return;
    }
    setCreateSaving(true);
    const shouldReadText = !getMediaKind(dest) && isProbablyText(dest);
    try {
      if (createKind === "folder") {
        await mkdirWorkspaceEntryDir(target, dest);
        message.success(t("workspace.createFolderSuccess"));
      } else {
        await createWorkspaceEntryFile(target, dest);
        message.success(t("workspace.createFileSuccess"));
      }
      setCreateOpen(false);
      await reloadBranch(createParent);
      const key = nodeKey({ path: dest, is_dir: createKind === "folder" });
      setSelectedKey(key);
      if (createKind === "folder") {
        if (isMobile) setMobilePane("viewer");
        setCreateSaving(false);
        setFileLoading(false);
        return;
      }
      setDirEntries([]);
      setEditMode(false);
      setContent("");
      if (isMobile) setMobilePane("viewer");
      if (shouldReadText) {
        setFileLoading(true);
        const r = await readWorkspaceFile(target, dest);
        setContent(r.content);
        setFileLoading(false);
      }
    } catch (err: unknown) {
      setFileLoading(false);
      message.error(errorText(err, t("workspace.createFailed")));
    }
    setCreateSaving(false);
  };

  const openRename = (entry: TreeKey) => {
    const basename = entry.path.split("/").filter(Boolean).pop() || entry.path;
    setRenameTarget(entry);
    setRenameValue(basename);
    setRenameOpen(true);
  };

  const confirmRename = async () => {
    if (!hasTarget || !renameTarget || !renameValue.trim()) return;
    const parent = parentDir(renameTarget.path);
    const dest = joinPath(parent, renameValue.trim());
    if (dest === renameTarget.path) {
      setRenameOpen(false);
      return;
    }
    setRenameSaving(true);
    try {
      const result = await moveWorkspaceEntry(target, renameTarget.path, dest);
      message.success(t("workspace.renameSuccess"));
      setRenameOpen(false);
      if (selectedKey === nodeKey(renameTarget)) {
        setSelectedKey(nodeKey({ ...renameTarget, path: result.path }));
      }
      await reloadBranch(parent);
      if (parent !== parentDir(result.path)) {
        await reloadBranch(parentDir(result.path));
      }
    } catch (err: unknown) {
      message.error(errorText(err, t("workspace.renameFailed")));
    }
    setRenameSaving(false);
  };

  const exportArchive = async () => {
    setArchiveExporting(true);
    try {
      const blob = await workspaceApi.downloadWorkspaceArchive(agentId);
      await saveBlobAsFile(blob, `workspace-${agentId}.zip`);
      message.success(t("workspace.archiveExportSuccess"));
    } catch (err: unknown) {
      message.error(errorText(err, t("workspace.archiveExportFailed")));
    }
    setArchiveExporting(false);
  };

  const confirmArchiveImport = async () => {
    if (!pendingArchive) return;
    setArchiveImporting(true);
    try {
      const result = await workspaceApi.importWorkspaceArchive(
        agentId,
        pendingArchive,
        archiveImportMode,
      );
      message.success(
        t("workspace.archiveImportSuccess", { count: result.imported }),
      );
      const warningText = formatArchiveWarnings(result.warnings);
      if (warningText) {
        message.warning(warningText);
      }
      setArchiveImportOpen(false);
      setPendingArchive(null);
      void refreshRoot();
    } catch (err: unknown) {
      message.error(errorText(err, t("workspace.archiveImportFailed")));
    }
    setArchiveImporting(false);
  };

  return {
    archiveExporting,
    archiveImportMode,
    archiveImportOpen,
    archiveImporting,
    confirmArchiveImport,
    confirmCreate,
    confirmRename,
    createKind,
    createName,
    createOpen,
    createSaving,
    exportArchive,
    openCreate,
    openRename,
    pendingArchive,
    renameOpen,
    renameSaving,
    renameValue,
    setArchiveImportMode,
    setArchiveImportOpen,
    setCreateName,
    setCreateOpen,
    setPendingArchive,
    setRenameOpen,
    setRenameValue,
  };
}
