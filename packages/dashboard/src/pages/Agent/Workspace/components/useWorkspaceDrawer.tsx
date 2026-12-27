import { useCallback, useEffect, useMemo, useState } from "react";
import { App, type TreeDataNode, type TreeProps } from "@octop/ui";
import { Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request, requestBlob, requestUpload } from "@/api/request";
import { withFromWorkspace } from "@/utils/fromWorkspace";
import { workspaceApi } from "@/api/modules/workspace";
import { workspacesApi } from "@/api/modules/workspaces";
import { useAgent } from "@/context/AgentContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useHorizontalResize } from "@/hooks/useHorizontalResize";
import { useListPanelCollapsed } from "@/hooks/useListPanelCollapsed";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { isAgentChatReady } from "@/utils/agentError";
import { apiErrorMessage } from "@/utils/apiError";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { dedupeFileTreeInfos } from "@/utils/fileTreeNodes";
import { workspaceEntryPath } from "@/utils/workspacePath";
import { gitTreeBadges, useWorkspaceGit } from "./gitStatus";
import { getPreviewKind, defaultPreviewMode } from "./FilePreview";
import { getMediaKind } from "../utils/mediaKind";
import { getModelKind } from "../utils/modelKind";
import { getDocKind, isEditableDoc } from "../utils/docKind";
import { isProbablyText } from "../utils/fileKind";
import { resolveWorkspaceMoveDest } from "../utils/workspaceMove";
import {
  type WorkspaceDrawerProps,
  TREE_COLLAPSED_KEY,
  TREE_FILE_ICON_CLASS,
  TREE_NODE_NAME_CLASS,
  TREE_NODE_TITLE_CLASS,
  WORKSPACE_ROOT_PATH,
  canDeletePath,
  expandedKeysForDir,
  isProtectedPath,
  isWorkspaceRoot,
  joinPath,
  nodeKey,
  parentDir,
  pathFromKey,
  toTreeNodes,
  workspaceRootKey,
  type CreateKind,
  type FileInfo,
  type TreeKey,
} from "./workspaceDrawerModel";

export function useWorkspaceDrawer({
  agentId,
  projectWorkspaceId = null,
  agent,
  open,
  embedded = false,
}: WorkspaceDrawerProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const isMobile = useIsMobile();
  const timeZone = useServerTimezone();
  const { agents } = useAgent((state) => ({ agents: state.agents }));
  const activeAgent =
    (agent && agent.agent_id === agentId ? agent : null) ??
    agents.find((a) => a.agent_id === agentId) ??
    null;
  const isProjectMode = Boolean(projectWorkspaceId);
  const hasTarget = isProjectMode || Boolean(agentId);
  const workspaceReady = isProjectMode || isAgentChatReady(activeAgent?.state);

  const [treeData, setTreeData] = useState<TreeDataNode[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [content, setContent] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState(true);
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
  const [fileActionKey, setFileActionKey] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"tree" | "viewer">("tree");
  const [dirEntries, setDirEntries] = useState<FileInfo[]>([]);
  const [dirLoading, setDirLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState<CreateKind>("file");
  const [createParent, setCreateParent] = useState("/");
  const [createName, setCreateName] = useState("");
  const [createSaving, setCreateSaving] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([
    workspaceRootKey(),
  ]);
  const { collapsed: treeCollapsed, toggle: toggleTreeCollapsed } =
    useListPanelCollapsed(TREE_COLLAPSED_KEY, {
      // Chat dock (embedded) starts with the folder tree hidden.
      defaultCollapsed: embedded,
    });

  const rootLabel = t("workspace.root", "工作区");

  const {
    size: treeWidth,
    isResizing: treeResizing,
    onResizeStart,
  } = useHorizontalResize({
    min: 180,
    max: 420,
    defaultSize: 240,
    storageKey: "octop:workspace-drawer-tree-width",
  });

  const buildWorkspaceRootNode = useCallback(
    (children: TreeDataNode[]): TreeDataNode => ({
      key: workspaceRootKey(),
      title: (
        <span className={TREE_NODE_TITLE_CLASS}>
          <Folder size={13} className={TREE_FILE_ICON_CLASS} aria-hidden />
          <span className={TREE_NODE_NAME_CLASS}>{rootLabel}</span>
        </span>
      ),
      isLeaf: false,
      children,
    }),
    [rootLabel],
  );

  const refreshRoot = useCallback(
    async (opts?: { activateRoot?: boolean }) => {
      if (!hasTarget || !workspaceReady) return;
      setTreeLoading(true);
      try {
        const data = projectWorkspaceId
          ? ((await workspacesApi.listTree(
              projectWorkspaceId,
              "/",
            )) as FileInfo[])
          : await request<FileInfo[]>(
              withFromWorkspace(`/agents/${agentId}/workspace/tree?path=/`),
            );
        setTreeData([
          buildWorkspaceRootNode(toTreeNodes(data, WORKSPACE_ROOT_PATH)),
        ]);
        setExpandedKeys([workspaceRootKey()]);
        if (opts?.activateRoot) {
          setSelectedKey(workspaceRootKey());
          setEditMode(false);
          setPreviewMode(false);
          setContent("");
          setDirEntries(dedupeFileTreeInfos(data, WORKSPACE_ROOT_PATH));
          setDirLoading(false);
          if (isMobile) setMobilePane("viewer");
        }
      } catch (err: unknown) {
        message.error(
          (err instanceof Error ? err.message : String(err)) ||
            t("workspace.refreshFailed", "刷新失败"),
        );
      } finally {
        setTreeLoading(false);
      }
    },
    [
      agentId,
      projectWorkspaceId,
      hasTarget,
      workspaceReady,
      t,
      buildWorkspaceRootNode,
      isMobile,
    ],
  );

  useEffect(() => {
    if (!open) return;
    setTreeData([]);
    setSelectedKey(null);
    setContent("");
    setEditMode(false);
    setMobilePane("tree");
    setDirEntries([]);
    if (hasTarget && workspaceReady) {
      void refreshRoot({ activateRoot: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agentId, projectWorkspaceId, workspaceReady]);

  // Git status powers the tree badges only; the full review surface lives
  // in the standalone Git dock panel.
  const git = useWorkspaceGit(agentId, {
    enabled: open && workspaceReady,
    workspaceId: projectWorkspaceId,
  });
  const gitBadges = useMemo(() => gitTreeBadges(git.status), [git.status]);

  const onLoadData = async (node: TreeDataNode): Promise<void> => {
    if (!hasTarget || !workspaceReady) return;
    const { path, is_dir } = pathFromKey(String(node.key));
    if (!is_dir) return;
    try {
      const data = projectWorkspaceId
        ? ((await workspacesApi.listTree(
            projectWorkspaceId,
            path,
          )) as FileInfo[])
        : await request<FileInfo[]>(
            withFromWorkspace(
              `/agents/${agentId}/workspace/tree?path=${encodeURIComponent(path)}`,
            ),
          );
      const children = toTreeNodes(data, path);
      const replace = (nodes: TreeDataNode[]): TreeDataNode[] =>
        nodes.map((n) =>
          n.key === node.key
            ? { ...n, children }
            : n.children
              ? { ...n, children: replace(n.children) }
              : n,
        );
      setTreeData((d) => replace(d));
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.loadChildrenFailed", "加载子目录失败"),
      );
    }
  };

  const reloadBranch = useCallback(
    async (dirPath: string) => {
      if (!hasTarget || !workspaceReady) return;
      if (isWorkspaceRoot(dirPath)) {
        await refreshRoot();
        return;
      }
      const dirKey = nodeKey({ path: dirPath, is_dir: true });
      try {
        const data = projectWorkspaceId
          ? ((await workspacesApi.listTree(
              projectWorkspaceId,
              dirPath,
            )) as FileInfo[])
          : await request<FileInfo[]>(
              withFromWorkspace(
                `/agents/${agentId}/workspace/tree?path=${encodeURIComponent(dirPath)}`,
              ),
            );
        const children = toTreeNodes(data, dirPath);
        const replace = (nodes: TreeDataNode[]): TreeDataNode[] =>
          nodes.map((n) =>
            n.key === dirKey
              ? { ...n, children }
              : n.children
                ? { ...n, children: replace(n.children) }
                : n,
          );
        setTreeData((d) => replace(d));
      } catch (err: unknown) {
        message.error(
          (err instanceof Error ? err.message : String(err)) ||
            t("workspace.loadChildrenFailed", "加载子目录失败"),
        );
      }
    },
    [agentId, projectWorkspaceId, hasTarget, workspaceReady, t, refreshRoot],
  );

  const loadDirEntries = useCallback(
    async (dirPath: string) => {
      if (!hasTarget || !workspaceReady) return;
      setDirLoading(true);
      try {
        const data = projectWorkspaceId
          ? ((await workspacesApi.listTree(
              projectWorkspaceId,
              dirPath,
            )) as FileInfo[])
          : await request<FileInfo[]>(
              withFromWorkspace(
                `/agents/${agentId}/workspace/tree?path=${encodeURIComponent(dirPath)}`,
              ),
            );
        setDirEntries(dedupeFileTreeInfos(data, dirPath));
      } catch (err: unknown) {
        message.error(
          (err instanceof Error ? err.message : String(err)) ||
            t("workspace.loadChildrenFailed", "加载子目录失败"),
        );
        setDirEntries([]);
      } finally {
        setDirLoading(false);
      }
    },
    [agentId, projectWorkspaceId, hasTarget, workspaceReady, t],
  );

  const handleDelete = async (target: TreeKey) => {
    if (!hasTarget || !canDeletePath(target.path)) return;
    setFileActionKey(nodeKey(target));
    try {
      if (projectWorkspaceId) {
        await workspacesApi.deleteFile(projectWorkspaceId, target.path);
      } else {
        await workspaceApi.deleteWorkspaceFile(agentId, target.path);
      }
      message.success(t("workspace.deleteSuccess"));
      if (selectedKey === nodeKey(target)) {
        setSelectedKey(null);
        setContent("");
        setDirEntries([]);
      }
      await reloadBranch(parentDir(target.path));
      const parent = parentDir(target.path);
      if (
        selectedKey === nodeKey({ path: parent, is_dir: true }) &&
        pathFromKey(selectedKey).is_dir
      ) {
        await loadDirEntries(parent);
      }
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.deleteFailed"),
      );
    } finally {
      setFileActionKey(null);
    }
  };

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
    try {
      if (createKind === "folder") {
        if (projectWorkspaceId) {
          await workspacesApi.mkdir(projectWorkspaceId, dest);
        } else {
          await workspaceApi.mkdirWorkspaceDir(agentId, dest);
        }
        message.success(t("workspace.createFolderSuccess"));
      } else {
        if (projectWorkspaceId) {
          await workspacesApi.writeFile(projectWorkspaceId, dest, "");
        } else {
          await workspaceApi.createWorkspaceFile(agentId, dest, "");
        }
        message.success(t("workspace.createFileSuccess"));
      }
      setCreateOpen(false);
      await reloadBranch(createParent);
      const key = nodeKey({ path: dest, is_dir: createKind === "folder" });
      setSelectedKey(key);
      if (createKind === "folder") {
        void loadDirEntries(dest);
        if (isMobile) setMobilePane("viewer");
      } else {
        setDirEntries([]);
        setEditMode(false);
        setContent("");
        if (isMobile) setMobilePane("viewer");
        if (!getMediaKind(dest) && isProbablyText(dest)) {
          setFileLoading(true);
          try {
            const r = projectWorkspaceId
              ? await workspacesApi.readFile(projectWorkspaceId, dest)
              : await request<{ content: string }>(
                  withFromWorkspace(
                    `/agents/${agentId}/workspace/file?path=${encodeURIComponent(dest)}`,
                  ),
                );
            setContent(r.content);
          } finally {
            setFileLoading(false);
          }
        }
      }
    } catch (err: unknown) {
      message.error(
        err instanceof Error ? err.message : t("workspace.createFailed"),
      );
    } finally {
      setCreateSaving(false);
    }
  };

  const openRename = (target: TreeKey) => {
    const basename =
      target.path.split("/").filter(Boolean).pop() || target.path;
    setRenameTarget(target);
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
      const result = projectWorkspaceId
        ? await workspacesApi.move(projectWorkspaceId, renameTarget.path, dest)
        : await workspaceApi.moveWorkspaceFile(
            agentId,
            renameTarget.path,
            dest,
          );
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
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.renameFailed"),
      );
    } finally {
      setRenameSaving(false);
    }
  };

  const onDrop: TreeProps["onDrop"] = async (info) => {
    if (!hasTarget) return;
    const drag = pathFromKey(String(info.dragNode.key));
    const drop = pathFromKey(String(info.node.key));
    if (isProtectedPath(drag.path) || isProtectedPath(drop.path)) {
      message.warning(t("workspace.protectedPath"));
      return;
    }
    const dest = resolveWorkspaceMoveDest({
      dragPath: drag.path,
      dropPath: drop.path,
      dropIsDir: drop.is_dir,
      dropToGap: info.dropToGap,
    });
    if (!dest) {
      message.warning(t("workspace.cannotMoveHere"));
      return;
    }
    try {
      const result = projectWorkspaceId
        ? await workspacesApi.move(projectWorkspaceId, drag.path, dest)
        : await workspaceApi.moveWorkspaceFile(agentId, drag.path, dest);
      message.success(t("workspace.moveSuccess"));
      if (selectedKey === nodeKey(drag)) {
        setSelectedKey(nodeKey({ ...drag, path: result.path }));
      }
      await reloadBranch(parentDir(drag.path));
      await reloadBranch(parentDir(result.path));
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.moveFailed"),
      );
    }
  };

  const allowDrop: TreeProps["allowDrop"] = ({
    dragNode,
    dropNode,
    dropPosition,
  }) => {
    const drag = pathFromKey(String(dragNode.key));
    const drop = pathFromKey(String(dropNode.key));
    if (isProtectedPath(drag.path) || isProtectedPath(drop.path)) return false;
    if (!canDeletePath(drag.path)) return false;
    const dest = resolveWorkspaceMoveDest({
      dragPath: drag.path,
      dropPath: drop.path,
      dropIsDir: drop.is_dir,
      dropToGap: dropPosition !== 0,
    });
    return dest != null;
  };

  const activateSelection = async (key: string) => {
    if (!hasTarget) return;
    const { path, is_dir } = pathFromKey(key);
    setSelectedKey(key);
    setEditMode(false);
    setPreviewMode(is_dir ? false : defaultPreviewMode(path));
    setContent("");
    if (is_dir) {
      setDirEntries([]);
      if (isMobile) setMobilePane("viewer");
      await loadDirEntries(path);
      return;
    }
    setDirEntries([]);
    if (isMobile) setMobilePane("viewer");
    if (getMediaKind(path)) return;
    if (!isProbablyText(path)) return;
    setFileLoading(true);
    try {
      const r = projectWorkspaceId
        ? await workspacesApi.readFile(projectWorkspaceId, path)
        : await request<{ content: string }>(
            withFromWorkspace(
              `/agents/${agentId}/workspace/file?path=${encodeURIComponent(path)}`,
            ),
          );
      setContent(r.content);
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.readFailed", "读取失败"),
      );
    } finally {
      setFileLoading(false);
    }
  };

  const onSelect = async (keys: React.Key[]) => {
    if (!keys.length) return;
    await activateSelection(String(keys[0]));
  };

  const selectDirEntry = async (info: FileInfo) => {
    const fullPath = workspaceEntryPath(info.path);
    await activateSelection(nodeKey({ path: fullPath, is_dir: !!info.is_dir }));
  };

  const navigateToDir = async (dirPath: string) => {
    setExpandedKeys(expandedKeysForDir(dirPath));
    await activateSelection(nodeKey({ path: dirPath, is_dir: true }));
  };

  const handleEdit = async () => {
    if (!hasTarget || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    if (!isEditableDoc(path)) {
      setEditMode(true);
      return;
    }
    setFileLoading(true);
    try {
      const r = projectWorkspaceId
        ? await workspacesApi.readDoc(projectWorkspaceId, path)
        : await request<{ content: string }>(
            withFromWorkspace(
              `/agents/${agentId}/workspace/doc?path=${encodeURIComponent(path)}`,
            ),
          );
      setContent(r.content);
      setEditMode(true);
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.readFailed", "读取失败"),
      );
    } finally {
      setFileLoading(false);
    }
  };

  const save = async () => {
    if (!hasTarget || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    setSaving(true);
    try {
      if (isEditableDoc(path)) {
        if (projectWorkspaceId) {
          await workspacesApi.writeDoc(projectWorkspaceId, path, content);
        } else {
          await request(
            withFromWorkspace(
              `/agents/${agentId}/workspace/doc?path=${encodeURIComponent(path)}`,
            ),
            {
              method: "PUT",
              body: JSON.stringify({ content }),
            },
          );
        }
      } else {
        if (projectWorkspaceId) {
          await workspacesApi.writeFile(projectWorkspaceId, path, content);
        } else {
          await request(
            withFromWorkspace(
              `/agents/${agentId}/workspace/file?path=${encodeURIComponent(path)}`,
            ),
            {
              method: "PUT",
              body: JSON.stringify({ content }),
            },
          );
        }
      }
      message.success(t("workspace.saved", "已保存"));
      setEditMode(false);
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.saveFailed", "保存失败"),
      );
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    if (!hasTarget || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    try {
      const blob = projectWorkspaceId
        ? await workspacesApi.downloadBlob(projectWorkspaceId, path)
        : await requestBlob(
            withFromWorkspace(
              `/agents/${agentId}/workspace/download?path=${encodeURIComponent(path)}`,
            ),
          );
      await saveBlobAsFile(blob, path.split("/").pop() || "download");
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.downloadFailed", "下载失败"),
      );
    }
  };

  const upload = async (file: File) => {
    if (!hasTarget) return false;
    const uploadDir = selected?.is_dir
      ? selected.path
      : selected && !selected.is_dir
        ? parentDir(selected.path)
        : WORKSPACE_ROOT_PATH;
    try {
      if (projectWorkspaceId) {
        await workspacesApi.upload(projectWorkspaceId, file, {
          dir: uploadDir,
        });
      } else {
        const fd = new FormData();
        fd.append("file", file);
        const uploadPath = joinPath(uploadDir, file.name);
        const url = withFromWorkspace(
          `/agents/${agentId}/workspace/upload?path=${encodeURIComponent(uploadPath)}`,
        );
        await requestUpload(url, fd);
      }
      message.success(
        t("workspace.uploaded", {
          name: file.name,
          defaultValue: `已上传 ${file.name}`,
        }),
      );
      await reloadBranch(uploadDir);
      if (selectedKey === nodeKey({ path: uploadDir, is_dir: true })) {
        await loadDirEntries(uploadDir);
      }
    } catch (err: unknown) {
      message.error(
        apiErrorMessage(err, t("workspace.uploadFailed", "上传失败"), t),
      );
    }
    return false;
  };

  const exportArchive = async () => {
    setArchiveExporting(true);
    try {
      const blob = await workspaceApi.downloadWorkspaceArchive(agentId);
      await saveBlobAsFile(blob, `workspace-${agentId}.zip`);
      message.success(t("workspace.archiveExportSuccess"));
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.archiveExportFailed"),
      );
    } finally {
      setArchiveExporting(false);
    }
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
      if (result.warnings?.length) message.warning(result.warnings.join(" "));
      setArchiveImportOpen(false);
      setPendingArchive(null);
      void refreshRoot();
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.archiveImportFailed"),
      );
    } finally {
      setArchiveImporting(false);
    }
  };

  const selected = selectedKey ? pathFromKey(selectedKey) : null;
  const previewKind =
    selected && !selected.is_dir ? getPreviewKind(selected.path) : null;
  const docKind =
    selected && !selected.is_dir ? getDocKind(selected.path) : null;
  const modelKind =
    selected && !selected.is_dir ? getModelKind(selected.path) : null;
  const showEditButton =
    selected &&
    !selected.is_dir &&
    (isProbablyText(selected.path) || isEditableDoc(selected.path));
  const showPreviewToggle = previewKind !== null && !editMode && content !== "";

  return {
    embedded,
    isMobile,
    isProjectMode,
    projectWorkspaceId,
    refreshRoot,
    archiveExporting,
    exportArchive,
    setPendingArchive,
    setArchiveImportOpen,
    upload,
    agentId,
    activeAgent,
    allowDrop,
    archiveImportMode,
    archiveImportOpen,
    archiveImporting,
    confirmArchiveImport,
    confirmCreate,
    confirmRename,
    content,
    createKind,
    createName,
    createOpen,
    createSaving,
    dirEntries,
    dirLoading,
    docKind,
    download,
    expandedKeys,
    fileActionKey,
    fileLoading,
    gitBadges,
    handleDelete,
    handleEdit,
    loadDirEntries,
    mobilePane,
    modal,
    modelKind,
    navigateToDir,
    onDrop,
    onLoadData,
    onResizeStart,
    onSelect,
    openCreate,
    openRename,
    pendingArchive,
    previewKind,
    previewMode,
    renameOpen,
    renameSaving,
    renameValue,
    rootLabel,
    save,
    saving,
    selectDirEntry,
    selected,
    selectedKey,
    setArchiveImportMode,
    setContent,
    setCreateName,
    setCreateOpen,
    setExpandedKeys,
    setMobilePane,
    setPreviewMode,
    setRenameOpen,
    setRenameValue,
    showEditButton,
    editMode,
    showPreviewToggle,
    timeZone,
    toggleTreeCollapsed,
    treeCollapsed,
    treeData,
    treeLoading,
    treeResizing,
    treeWidth,
    workspaceReady,
  };
}

export type WorkspaceDrawerModel = ReturnType<typeof useWorkspaceDrawer>;
