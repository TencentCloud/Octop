import { useCallback, useEffect, useMemo, useState } from "react";
import { type TreeDataNode, type TreeProps, message } from "@octop/ui";
import { Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAgent } from "@/context/AgentContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useHorizontalResize } from "@/hooks/useHorizontalResize";
import { useListPanelCollapsed } from "@/hooks/useListPanelCollapsed";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { isAgentChatReady } from "@/utils/agentError";
import { apiErrorMessage } from "@/utils/apiError";
import { dedupeFileTreeInfos } from "@/utils/fileTreeNodes";
import { workspaceEntryPath } from "@/utils/workspacePath";
import { gitTreeBadges, useWorkspaceGit } from "./gitStatus";
import { defaultPreviewMode } from "./FilePreview";
import { getMediaKind } from "../utils/mediaKind";
import { isEditableDoc } from "../utils/docKind";
import { isProbablyText } from "../utils/fileKind";
import {
  type WorkspaceDrawerProps,
  TREE_COLLAPSED_KEY,
  TREE_FILE_ICON_CLASS,
  TREE_NODE_NAME_CLASS,
  TREE_NODE_TITLE_CLASS,
  WORKSPACE_ROOT_PATH,
  canDeletePath,
  expandedKeysForDir,
  isWorkspaceRoot,
  nodeKey,
  parentDir,
  pathFromKey,
  toTreeNodes,
  workspaceRootKey,
  type FileInfo,
  type TreeKey,
} from "./workspaceDrawerModel";
import {
  allowWorkspaceDrop,
  deleteWorkspaceEntry,
  deriveWorkspaceSelection,
  downloadWorkspaceFile,
  listWorkspaceTree,
  moveWorkspaceEntry,
  readWorkspaceDoc,
  readWorkspaceFile,
  replaceTreeChildren,
  resolveUploadDir,
  resolveWorkspaceDropDest,
  saveWorkspaceEntry,
  uploadWorkspaceFile,
  workspaceErrorText,
  type WorkspaceTarget,
} from "./workspaceDrawerApi";
import { useWorkspaceDrawerDialogs } from "./useWorkspaceDrawerDialogs";

export function useWorkspaceDrawer({
  agentId,
  projectWorkspaceId = null,
  agent,
  open,
  embedded = false,
}: WorkspaceDrawerProps) {
  const { t } = useTranslation();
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
  const target: WorkspaceTarget = useMemo(
    () => ({ agentId, projectWorkspaceId }),
    [agentId, projectWorkspaceId],
  );

  const [treeData, setTreeData] = useState<TreeDataNode[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [content, setContent] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState(true);
  const [fileActionKey, setFileActionKey] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"tree" | "viewer">("tree");
  const [dirEntries, setDirEntries] = useState<FileInfo[]>([]);
  const [dirLoading, setDirLoading] = useState(false);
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
        const data = await listWorkspaceTree(target, "/");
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
          workspaceErrorText(err, t("workspace.refreshFailed", "刷新失败")),
        );
      } finally {
        setTreeLoading(false);
      }
    },
    [target, hasTarget, workspaceReady, t, buildWorkspaceRootNode, isMobile],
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
      const data = await listWorkspaceTree(target, path);
      const children = toTreeNodes(data, path);
      setTreeData((d) => replaceTreeChildren(d, String(node.key), children));
    } catch (err: unknown) {
      message.error(
        workspaceErrorText(
          err,
          t("workspace.loadChildrenFailed", "加载子目录失败"),
        ),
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
        const data = await listWorkspaceTree(target, dirPath);
        const children = toTreeNodes(data, dirPath);
        setTreeData((d) => replaceTreeChildren(d, dirKey, children));
      } catch (err: unknown) {
        message.error(
          workspaceErrorText(
            err,
            t("workspace.loadChildrenFailed", "加载子目录失败"),
          ),
        );
      }
    },
    [target, hasTarget, workspaceReady, t, refreshRoot],
  );

  const loadDirEntries = useCallback(
    async (dirPath: string) => {
      if (!hasTarget || !workspaceReady) return;
      setDirLoading(true);
      try {
        const data = await listWorkspaceTree(target, dirPath);
        setDirEntries(dedupeFileTreeInfos(data, dirPath));
      } catch (err: unknown) {
        message.error(
          workspaceErrorText(
            err,
            t("workspace.loadChildrenFailed", "加载子目录失败"),
          ),
        );
        setDirEntries([]);
      } finally {
        setDirLoading(false);
      }
    },
    [target, hasTarget, workspaceReady, t],
  );

  const dialogs = useWorkspaceDrawerDialogs({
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
  });

  const handleDelete = async (entry: TreeKey) => {
    if (!hasTarget || !canDeletePath(entry.path)) return;
    setFileActionKey(nodeKey(entry));
    try {
      await deleteWorkspaceEntry(target, entry.path);
      message.success(t("workspace.deleteSuccess"));
      if (selectedKey === nodeKey(entry)) {
        setSelectedKey(null);
        setContent("");
        setDirEntries([]);
      }
      await reloadBranch(parentDir(entry.path));
      const parent = parentDir(entry.path);
      if (
        selectedKey === nodeKey({ path: parent, is_dir: true }) &&
        pathFromKey(selectedKey).is_dir
      ) {
        await loadDirEntries(parent);
      }
    } catch (err: unknown) {
      message.error(workspaceErrorText(err, t("workspace.deleteFailed")));
    } finally {
      setFileActionKey(null);
    }
  };

  const onDrop: TreeProps["onDrop"] = async (info) => {
    if (!hasTarget) return;
    const resolved = resolveWorkspaceDropDest(
      info.dragNode.key,
      info.node.key,
      info.dropToGap,
    );
    if (resolved === "protected") {
      message.warning(t("workspace.protectedPath"));
      return;
    }
    if (!resolved) {
      message.warning(t("workspace.cannotMoveHere"));
      return;
    }
    const { drag, dest } = resolved;
    try {
      const result = await moveWorkspaceEntry(target, drag.path, dest);
      message.success(t("workspace.moveSuccess"));
      if (selectedKey === nodeKey(drag)) {
        setSelectedKey(nodeKey({ ...drag, path: result.path }));
      }
      await reloadBranch(parentDir(drag.path));
      await reloadBranch(parentDir(result.path));
    } catch (err: unknown) {
      message.error(workspaceErrorText(err, t("workspace.moveFailed")));
    }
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
      const r = await readWorkspaceFile(target, path);
      setContent(r.content);
    } catch (err: unknown) {
      message.error(
        workspaceErrorText(err, t("workspace.readFailed", "读取失败")),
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
      const r = await readWorkspaceDoc(target, path);
      setContent(r.content);
      setEditMode(true);
    } catch (err: unknown) {
      message.error(
        workspaceErrorText(err, t("workspace.readFailed", "读取失败")),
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
      await saveWorkspaceEntry(target, path, content);
      message.success(t("workspace.saved", "已保存"));
      setEditMode(false);
    } catch (err: unknown) {
      message.error(
        workspaceErrorText(err, t("workspace.saveFailed", "保存失败")),
      );
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    if (!hasTarget || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    try {
      await downloadWorkspaceFile(target, path);
    } catch (err: unknown) {
      message.error(
        workspaceErrorText(err, t("workspace.downloadFailed", "下载失败")),
      );
    }
  };

  const upload = async (file: File) => {
    if (!hasTarget) return false;
    const uploadDir = resolveUploadDir(selected);
    try {
      await uploadWorkspaceFile(target, file, uploadDir);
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

  const {
    selected,
    previewKind,
    docKind,
    modelKind,
    showEditButton,
    showPreviewToggle,
  } = deriveWorkspaceSelection(selectedKey, editMode, content);

  return {
    ...dialogs,
    embedded,
    isMobile,
    isProjectMode,
    projectWorkspaceId,
    refreshRoot,
    upload,
    agentId,
    activeAgent,
    allowDrop: allowWorkspaceDrop,
    content,
    dirEntries,
    dirLoading,
    docKind,
    download,
    editMode,
    expandedKeys,
    fileActionKey,
    fileLoading,
    gitBadges,
    handleDelete,
    handleEdit,
    loadDirEntries,
    mobilePane,
    modelKind,
    navigateToDir,
    onDrop,
    onLoadData,
    onResizeStart,
    onSelect,
    previewKind,
    previewMode,
    rootLabel,
    save,
    saving,
    selectDirEntry,
    selected,
    selectedKey,
    setContent,
    setExpandedKeys,
    setMobilePane,
    setPreviewMode,
    showEditButton,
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
