/**
 * WorkspaceDrawer — full workspace browser inside an Ant Design Drawer.
 * Accepts `agentId` as a prop so it can be embedded from any context
 * without modifying the global active-agent selection.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Tree,
  Empty,
  Spin,
  Button,
  Space,
  Upload,
  Tooltip,
  Modal,
  Radio,
  Segmented,
  Dropdown,
  Popconfirm,
  Input,
} from "@/ui";

import type { TreeDataNode, TreeProps } from "@/ui";
import {
  Folder,
  RefreshCw,
  Save,
  Upload as UploadIcon,
  ArrowDownToLine,
  Pencil,
  Archive,
  Download,
  Trash2,
  MoreHorizontal,
  ChevronLeft,
  FolderPlus,
  FilePlus,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn, Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { request, requestBlob, requestUpload } from "../../../../api/request";
import { withFromWorkspace } from "../../../../utils/fromWorkspace";
import { workspaceApi } from "../../../../api/modules/workspace";
import { useAgent, type OctopAgent } from "../../../../context/AgentContext";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { useHorizontalResize } from "../../../../hooks/useHorizontalResize";
import { useListPanelCollapsed } from "../../../../hooks/useListPanelCollapsed";
import { useServerTimezone } from "../../../../hooks/useServerTimezone";
import { formatServerIsoDateTime } from "../../../../utils/formatMessageTime";
import { isAgentChatReady } from "../../../../utils/agentError";
import { apiErrorMessage } from "../../../../utils/apiError";
import { saveBlobAsFile } from "../../../../utils/saveBlobAsFile";
import { isImeComposing } from "../../../../utils/ime";
import AgentNotReadyScreen from "../../../Chat/components/AgentNotReadyScreen";
import { fileTreeIcon } from "../../../../utils/fileTreeIcon";
import { dedupeFileTreeInfos } from "../../../../utils/fileTreeNodes";
import { workspaceEntryPath } from "../../../../utils/workspacePath";
import FileViewer from "./FileViewer";
import { gitTreeBadges, useWorkspaceGit } from "./gitStatus";
import {
  getPreviewKind,
  previewNeedsFillLayout,
  defaultPreviewMode,
} from "./FilePreview";
import { getMediaKind } from "../utils/mediaKind";
import { getModelKind } from "../utils/modelKind";
import { getDocKind, isEditableDoc } from "../utils/docKind";
import { isProbablyText } from "../utils/fileKind";
import { resolveWorkspaceMoveDest } from "../utils/workspaceMove";

const TREE_NODE_TITLE_CLASS = "inline-flex w-full min-w-0 items-center gap-1.5";
const TREE_FILE_ICON_CLASS = "inline-flex shrink-0 items-center leading-none";
const TREE_NODE_NAME_CLASS = "min-w-0 flex-1 truncate";
const TREE_GIT_BADGE_CLASS =
  "ml-auto shrink-0 text-[10px] font-bold text-[#9a6700]";
const TREE_GIT_BADGE_TONE_CLASS: Record<string, string> = {
  M: "text-[#9a6700]",
  T: "text-[#9a6700]",
  A: "text-[#1a7f37]",
  D: "text-[#cf222e]",
  X: "text-[#cf222e]",
  R: "text-[#0969da]",
  C: "text-[#0969da]",
  U: "text-[#8250df]",
};
const VIEWER_HEADER_CLASS =
  "flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-3.5 py-2.5 max-md:gap-2 max-md:px-2.5 max-md:py-2";
const MOBILE_BACK_BTN_CLASS =
  "mr-1 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground";
const TOOLBAR_CLASS =
  "flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-md:gap-1";
const TOOL_BTN_CLASS =
  "inline-flex h-[30px] cursor-pointer items-center justify-center gap-[5px] rounded-[6px] border border-border bg-muted px-2.5 text-xs text-muted-foreground transition-[color,border-color,background] duration-150 hover:border-border hover:bg-card hover:text-foreground";
const TOOL_BTN_PRIMARY_CLASS = cn(
  TOOL_BTN_CLASS,
  "border-[color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_16%,transparent)]",
);
const TOOL_BTN_ICON_CLASS = cn(TOOL_BTN_CLASS, "w-[30px] px-0");
const VIEWER_LOADING_CLASS = "flex justify-center p-8";
const VIEWER_EMPTY_CLASS = "flex min-h-0 flex-1 items-center justify-center";
const VIEWER_BODY_CLASS = "min-h-0 flex-1 overflow-auto overscroll-contain";
const DIR_LISTING_GRID_CLASS =
  "grid w-full min-w-0 grid-cols-[minmax(0,2fr)_72px_72px_minmax(0,1fr)] items-center gap-2 px-3.5 py-2 text-left [&>*]:min-w-0 [&>*]:truncate max-md:grid-cols-[minmax(0,1fr)_64px] max-md:[&>*:nth-child(3)]:hidden max-md:[&>*:nth-child(4)]:hidden @max-[420px]/workspace-embed:grid-cols-[minmax(0,1fr)_64px_56px] @max-[420px]/workspace-embed:[&>*:nth-child(4)]:hidden";
const DIR_LISTING_META_CLASS = "truncate text-xs text-muted-foreground";

interface FileInfo {
  path: string;
  is_dir?: boolean;
  size?: number;
  modified_at?: string;
}

interface TreeKey {
  path: string;
  is_dir: boolean;
}

function nodeKey(t: TreeKey): string {
  return `${t.is_dir ? "d" : "f"}:${t.path}`;
}

function pathFromKey(key: string): TreeKey {
  const sep = key.indexOf(":");
  return { is_dir: key[0] === "d", path: key.slice(sep + 1) };
}

function formatModified(ts: string | undefined, timeZone: string): string {
  if (!ts) return "—";
  return formatServerIsoDateTime(ts, timeZone);
}

function sortFileInfos(infos: FileInfo[]): FileInfo[] {
  return [...infos].sort((a, b) => {
    const ad = a.is_dir ? 0 : 1;
    const bd = b.is_dir ? 0 : 1;
    if (ad !== bd) return ad - bd;
    const an = (
      workspaceEntryPath(a.path).split("/").filter(Boolean).pop() || a.path
    ).toLowerCase();
    const bn = (
      workspaceEntryPath(b.path).split("/").filter(Boolean).pop() || b.path
    ).toLowerCase();
    return an.localeCompare(bn);
  });
}

type CreateKind = "file" | "folder";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function isProtectedPath(path: string): boolean {
  return (
    path === "/_builtin_skills" ||
    path.startsWith("/_builtin_skills/") ||
    path === "/.octop/_builtin_skills" ||
    path.startsWith("/.octop/_builtin_skills/")
  );
}

const WORKSPACE_ROOT_PATH = "/";

function workspaceRootKey(): string {
  return nodeKey({ path: WORKSPACE_ROOT_PATH, is_dir: true });
}

function isWorkspaceRoot(path: string): boolean {
  return path === "/" || path === ".";
}

function canCreateIn(path: string): boolean {
  return !isProtectedPath(path);
}

function canDeletePath(path: string): boolean {
  return !isWorkspaceRoot(path) && !isProtectedPath(path);
}

interface BreadcrumbSegment {
  label: string;
  path: string;
  isDir: boolean;
}

function buildBreadcrumbSegments(
  path: string,
  rootLabel: string,
  isDir: boolean,
): BreadcrumbSegment[] {
  const segments: BreadcrumbSegment[] = [
    { label: rootLabel, path: WORKSPACE_ROOT_PATH, isDir: true },
  ];
  if (isWorkspaceRoot(path)) return segments;

  const parts = path.split("/").filter(Boolean);
  let acc = "";
  for (let i = 0; i < parts.length; i += 1) {
    acc += `/${parts[i]}`;
    const isLast = i === parts.length - 1;
    segments.push({
      label: parts[i],
      path: acc,
      isDir: !isLast || isDir,
    });
  }
  return segments;
}

function expandedKeysForDir(dirPath: string): string[] {
  if (isWorkspaceRoot(dirPath)) return [workspaceRootKey()];

  const keys = [workspaceRootKey()];
  const parts = dirPath.split("/").filter(Boolean);
  let acc = "";
  for (const part of parts) {
    acc = joinPath(acc || WORKSPACE_ROOT_PATH, part);
    keys.push(nodeKey({ path: acc, is_dir: true }));
  }
  return keys;
}

const TREE_COLLAPSED_KEY = "octop:workspace-drawer-tree-collapsed";

function parentDir(path: string): string {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? `/${parts.join("/")}` : "/";
}

function joinPath(dir: string, name: string): string {
  const base = dir.endsWith("/") ? dir.slice(0, -1) : dir;
  if (!base || base === "/") return `/${name}`;
  return `${base}/${name}`;
}

function toTreeNodes(infos: FileInfo[], listedPath?: string): TreeDataNode[] {
  return dedupeFileTreeInfos(infos, listedPath).map((info) => {
    const fullPath = workspaceEntryPath(info.path);
    const fname = fullPath.split("/").filter(Boolean).pop() || fullPath;
    const key = nodeKey({ path: fullPath, is_dir: !!info.is_dir });
    return {
      key,
      title: (
        <span className={TREE_NODE_TITLE_CLASS}>
          {info.is_dir ? (
            <Folder size={13} className={TREE_FILE_ICON_CLASS} aria-hidden />
          ) : (
            <span className={TREE_FILE_ICON_CLASS}>
              {fileTreeIcon(fullPath)}
            </span>
          )}
          <span>{fname}</span>
          {info.size != null && !info.is_dir && (
            <span
              style={{
                marginLeft: 4,
                fontSize: 10,
                color: "var(--muted-foreground)",
              }}
            >
              {formatSize(info.size)}
            </span>
          )}
        </span>
      ),
      isLeaf: !info.is_dir,
      children: info.is_dir ? [] : undefined,
    } as TreeDataNode;
  });
}

function gitTreeBadge(
  target: TreeKey,
  badges: ReturnType<typeof gitTreeBadges>,
): React.ReactNode {
  if (!badges) return null;
  if (target.is_dir) {
    if (
      !badges.changedDirs.has(target.path) &&
      !badges.fileStatus.has(target.path)
    ) {
      return null;
    }
    return (
      <span
        className={cn(TREE_GIT_BADGE_CLASS, "text-[8px] text-[#1a7f37]")}
        aria-hidden
      >
        ●
      </span>
    );
  }
  const letter = badges.fileStatus.get(target.path);
  if (!letter) return null;
  const modifier = letter === "!" ? "X" : letter;
  return (
    <span
      className={cn(TREE_GIT_BADGE_CLASS, TREE_GIT_BADGE_TONE_CLASS[modifier])}
      aria-hidden
    >
      {letter}
    </span>
  );
}

interface WorkspaceDrawerProps {
  agentId: string;
  /** Optional explicit agent record (e.g. admin viewing another user's agent not in useAgent().agents). */
  agent?: OctopAgent | null;
  open: boolean;
  onClose: () => void;
  /** Render as a dock/tab body instead of a standalone Ant Design Drawer. */
  embedded?: boolean;
}

export default function WorkspaceDrawer({
  agentId,
  agent,
  open,
  onClose,
  embedded = false,
}: WorkspaceDrawerProps) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const isMobile = useIsMobile();
  const timeZone = useServerTimezone();
  const { agents } = useAgent();
  const activeAgent =
    (agent && agent.agent_id === agentId ? agent : null) ??
    agents.find((a) => a.agent_id === agentId) ??
    null;
  const workspaceReady = isAgentChatReady(activeAgent?.state);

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
      if (!agentId || !workspaceReady) return;
      setTreeLoading(true);
      try {
        const data = await request<FileInfo[]>(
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
    [agentId, workspaceReady, t, buildWorkspaceRootNode, isMobile],
  );

  useEffect(() => {
    if (!open) return;
    setTreeData([]);
    setSelectedKey(null);
    setContent("");
    setEditMode(false);
    setMobilePane("tree");
    setDirEntries([]);
    if (agentId && workspaceReady) {
      void refreshRoot({ activateRoot: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agentId, workspaceReady]);

  // Git status powers the tree badges only; the full review surface lives
  // in the standalone Git dock panel.
  const git = useWorkspaceGit(agentId, { enabled: open && workspaceReady });
  const gitBadges = useMemo(() => gitTreeBadges(git.status), [git.status]);

  const onLoadData = async (node: TreeDataNode): Promise<void> => {
    if (!agentId || !workspaceReady) return;
    const { path, is_dir } = pathFromKey(String(node.key));
    if (!is_dir) return;
    try {
      const data = await request<FileInfo[]>(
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
      if (!agentId || !workspaceReady) return;
      if (isWorkspaceRoot(dirPath)) {
        await refreshRoot();
        return;
      }
      const dirKey = nodeKey({ path: dirPath, is_dir: true });
      try {
        const data = await request<FileInfo[]>(
          withFromWorkspace(
            `/agents/${agentId}/workspace/tree?path=${encodeURIComponent(
              dirPath,
            )}`,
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
    [agentId, workspaceReady, t, refreshRoot],
  );

  const loadDirEntries = useCallback(
    async (dirPath: string) => {
      if (!agentId || !workspaceReady) return;
      setDirLoading(true);
      try {
        const data = await request<FileInfo[]>(
          withFromWorkspace(
            `/agents/${agentId}/workspace/tree?path=${encodeURIComponent(
              dirPath,
            )}`,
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
    [agentId, workspaceReady, t],
  );

  const handleDelete = async (target: TreeKey) => {
    if (!agentId || !canDeletePath(target.path)) return;
    setFileActionKey(nodeKey(target));
    try {
      await workspaceApi.deleteWorkspaceFile(agentId, target.path);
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
    if (!agentId || !createName.trim()) return;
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
        await workspaceApi.mkdirWorkspaceDir(agentId, dest);
        message.success(t("workspace.createFolderSuccess"));
      } else {
        await workspaceApi.createWorkspaceFile(agentId, dest, "");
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
            const r = await request<{ content: string }>(
              withFromWorkspace(
                `/agents/${agentId}/workspace/file?path=${encodeURIComponent(
                  dest,
                )}`,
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
    if (!agentId || !renameTarget || !renameValue.trim()) return;
    const parent = parentDir(renameTarget.path);
    const dest = joinPath(parent, renameValue.trim());
    if (dest === renameTarget.path) {
      setRenameOpen(false);
      return;
    }
    setRenameSaving(true);
    try {
      const result = await workspaceApi.moveWorkspaceFile(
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
    if (!agentId) return;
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
      const result = await workspaceApi.moveWorkspaceFile(
        agentId,
        drag.path,
        dest,
      );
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

  const renderTreeTitle: TreeProps["titleRender"] = (node) => {
    const target = pathFromKey(String(node.key));
    const fname = isWorkspaceRoot(target.path)
      ? rootLabel
      : target.path.split("/").filter(Boolean).pop() || target.path;
    const actionKey = nodeKey(target);
    const menuItems = !canCreateIn(target.path)
      ? []
      : [
          ...(target.is_dir
            ? [
                {
                  key: "new-file",
                  label: t("workspace.createFile"),
                  onClick: () => openCreate("file", target.path),
                },
                {
                  key: "new-folder",
                  label: t("workspace.createFolder"),
                  onClick: () => openCreate("folder", target.path),
                },
              ]
            : []),
          ...(canDeletePath(target.path)
            ? [
                {
                  key: "rename",
                  label: t("workspace.rename"),
                  onClick: () => openRename(target),
                },
                {
                  key: "delete",
                  label: t("common.delete"),
                  danger: true,
                  onClick: () => {
                    modal.confirm({
                      title: target.is_dir
                        ? t("workspace.deleteDirConfirm")
                        : t("workspace.deleteConfirm"),
                      okText: t("common.delete"),
                      cancelText: t("common.cancel"),
                      okButtonProps: { danger: true },
                      onOk: () => handleDelete(target),
                    });
                  },
                },
              ]
            : []),
        ];

    return (
      <span className={TREE_NODE_TITLE_CLASS}>
        {target.is_dir ? (
          <Folder size={13} className={TREE_FILE_ICON_CLASS} aria-hidden />
        ) : (
          <span className={TREE_FILE_ICON_CLASS}>
            {fileTreeIcon(target.path)}
          </span>
        )}
        <span className={TREE_NODE_NAME_CLASS}>{fname}</span>
        {gitTreeBadge(target, gitBadges)}
        {menuItems.length > 0 && (
          <Dropdown
            menu={{ items: menuItems }}
            trigger={["click"]}
            disabled={fileActionKey === actionKey}
          >
            <button
              type="button"
              className="ml-auto inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent px-0.5 py-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:text-muted-foreground focus-visible:opacity-100 max-md:opacity-100"
              aria-label={t("common.more")}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreHorizontal size={14} />
            </button>
          </Dropdown>
        )}
      </span>
    );
  };

  const activateSelection = async (key: string) => {
    if (!agentId) return;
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
      const r = await request<{ content: string }>(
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

  const renderPathNav = (path: string, isDir: boolean) => {
    const segments = buildBreadcrumbSegments(path, rootLabel, isDir);
    return (
      <nav
        className="flex min-w-0 flex-1 flex-wrap items-center gap-y-0.5 font-mono text-xs"
        aria-label={t("workspace.pathBreadcrumb", "路径导航")}
      >
        {segments.map((seg, index) => {
          const isLast = index === segments.length - 1;
          const clickable = seg.isDir && !(isLast && !isDir);
          return (
            <span
              key={`${seg.path}:${index}`}
              className="inline-flex max-w-full min-w-0 items-center"
            >
              {index > 0 && (
                <span
                  className="px-0.5 text-muted-foreground select-none"
                  aria-hidden
                >
                  /
                </span>
              )}
              {clickable ? (
                <button
                  type="button"
                  className="max-w-[140px] cursor-pointer truncate rounded border-0 bg-transparent px-1 py-0.5 [font:inherit] text-muted-foreground hover:bg-accent hover:text-primary"
                  onClick={() => void navigateToDir(seg.path)}
                  title={seg.label}
                >
                  {seg.label}
                </button>
              ) : (
                <span
                  className="max-w-[200px] truncate px-1 py-0.5 text-foreground"
                  title={seg.label}
                >
                  {seg.label}
                </span>
              )}
            </span>
          );
        })}
      </nav>
    );
  };

  const renderSplitDivider = () => (
    <div
      data-split-divider=""
      className={cn(
        "relative z-[2] shrink-0 self-stretch transition-[width] duration-[360ms] ease-[var(--octop-ease)] motion-reduce:transition-none",
        treeCollapsed
          ? "m-0 w-0 bg-transparent"
          : "-mx-px w-2 bg-[var(--border)]",
      )}
    >
      {!treeCollapsed && (
        <div
          className="absolute inset-0 z-[1] cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-[var(--border)] after:opacity-55 after:transition-[opacity,background] after:duration-150 after:content-[''] hover:after:bg-[var(--muted-foreground)] hover:after:opacity-100"
          role="separator"
          aria-orientation="vertical"
          aria-label={t("workspace.resizeTree", "调整目录宽度")}
          onPointerDown={onResizeStart}
        />
      )}
      <Tooltip
        title={
          treeCollapsed
            ? t("workspace.showTree", "显示目录树")
            : t("workspace.hideTree", "收起目录树")
        }
      >
        <button
          type="button"
          className={cn(
            "absolute top-1/2 z-[3] inline-flex h-11 w-5 max-w-none -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border border-border bg-card p-0 text-muted-foreground shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] transition-[color,border-color,background-color,box-shadow] duration-150 hover:border-border hover:bg-muted hover:text-foreground hover:shadow-[0_2px_8px_color-mix(in_srgb,var(--foreground)_12%,transparent)]",
            treeCollapsed
              ? "left-1 translate-x-0"
              : "left-1/2 -translate-x-1/2",
          )}
          onClick={(e) => {
            e.stopPropagation();
            toggleTreeCollapsed();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          aria-label={
            treeCollapsed
              ? t("workspace.showTree", "显示目录树")
              : t("workspace.hideTree", "收起目录树")
          }
        >
          <ChevronLeft
            size={14}
            strokeWidth={2}
            className={cn(
              "transition-transform duration-[360ms] ease-[var(--octop-ease)] motion-reduce:transition-none",
              treeCollapsed && "rotate-180",
            )}
          />
        </button>
      </Tooltip>
    </div>
  );

  const handleEdit = async () => {
    if (!agentId || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    if (!isEditableDoc(path)) {
      setEditMode(true);
      return;
    }
    setFileLoading(true);
    try {
      const r = await request<{ content: string }>(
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
    if (!agentId || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    setSaving(true);
    try {
      if (isEditableDoc(path)) {
        await request(
          withFromWorkspace(
            `/agents/${agentId}/workspace/doc?path=${encodeURIComponent(path)}`,
          ),
          {
            method: "PUT",
            body: JSON.stringify({ content }),
          },
        );
      } else {
        await request(
          withFromWorkspace(
            `/agents/${agentId}/workspace/file?path=${encodeURIComponent(
              path,
            )}`,
          ),
          {
            method: "PUT",
            body: JSON.stringify({ content }),
          },
        );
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
    if (!agentId || !selectedKey) return;
    const { path } = pathFromKey(selectedKey);
    try {
      const blob = await requestBlob(
        withFromWorkspace(
          `/agents/${agentId}/workspace/download?path=${encodeURIComponent(
            path,
          )}`,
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
    if (!agentId) return false;
    const fd = new FormData();
    fd.append("file", file);
    const uploadDir = selected?.is_dir
      ? selected.path
      : selected && !selected.is_dir
      ? parentDir(selected.path)
      : WORKSPACE_ROOT_PATH;
    const uploadPath = joinPath(uploadDir, file.name);
    const url = withFromWorkspace(
      `/agents/${agentId}/workspace/upload?path=${encodeURIComponent(
        uploadPath,
      )}`,
    );
    try {
      await requestUpload(url, fd);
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

  const drawerTitle = (
    <div
      className={cn(
        "flex w-full min-w-0 items-center justify-between gap-2 max-md:gap-1 max-md:pr-0",
        embedded ? "w-max min-w-full" : "pr-5",
      )}
    >
      {!embedded && (
        <span className="min-w-0 flex-1 truncate font-semibold">
          {t("pageShell.workspace.title")}
        </span>
      )}
      <Space
        size={isMobile || embedded ? 4 : 6}
        className="shrink-0 [&_button]:inline-flex [&_button]:h-[26px] [&_button]:items-center [&_button]:justify-center [&_button]:px-2 [&_button]:text-xs max-md:[&_button]:min-w-[26px] max-md:[&_button]:px-1.5 @max-[520px]/workspace-embed:[&_button]:w-[26px] @max-[520px]/workspace-embed:[&_button]:gap-0 @max-[520px]/workspace-embed:[&_button]:px-0 @max-[520px]/workspace-embed:[&_button]:text-[0px]"
      >
        <Tooltip
          title={
            isMobile
              ? t("common.refresh")
              : t(
                  "workspace.refreshHint",
                  "只刷新根目录；子目录在展开时按需加载",
                )
          }
        >
          <Button
            size="small"
            icon={<RefreshCw size={12} />}
            onClick={() => void refreshRoot()}
            aria-label={t("common.refresh")}
          >
            {isMobile ? null : t("common.refresh")}
          </Button>
        </Tooltip>
        <Tooltip title={t("workspace.exportArchive")}>
          <Button
            size="small"
            icon={<Download size={12} />}
            loading={archiveExporting}
            onClick={() => void exportArchive()}
            aria-label={t("workspace.exportArchive")}
          >
            {isMobile ? null : t("workspace.exportArchive")}
          </Button>
        </Tooltip>
        <Upload
          accept=".zip,application/zip"
          showUploadList={false}
          beforeUpload={(file) => {
            setPendingArchive(file);
            setArchiveImportOpen(true);
            return false;
          }}
        >
          <Tooltip title={t("workspace.importArchive")}>
            <Button
              size="small"
              icon={<Archive size={12} />}
              aria-label={t("workspace.importArchive")}
            >
              {isMobile ? null : t("workspace.importArchive")}
            </Button>
          </Tooltip>
        </Upload>
        <Upload showUploadList={false} beforeUpload={upload} multiple={false}>
          <Tooltip title={t("common.upload")}>
            <Button
              size="small"
              icon={<UploadIcon size={12} />}
              aria-label={t("common.upload")}
            >
              {isMobile ? null : t("common.upload")}
            </Button>
          </Tooltip>
        </Upload>
      </Space>
    </div>
  );

  const workspaceBody = (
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

      {!workspaceReady ? (
        <div style={{ padding: 24 }}>
          <AgentNotReadyScreen agent={activeAgent} />
        </div>
      ) : (
        <div
          className={cn("flex min-h-0 flex-1 gap-0", isMobile && "flex-col")}
          style={{ flex: 1, minHeight: 0 }}
        >
          {(!isMobile || mobilePane === "tree") && (
            <div
              className={cn(
                "flex min-h-0 shrink-0 flex-col overflow-hidden",
                !isMobile &&
                  "min-w-0 transition-[width] duration-[360ms] ease-[var(--octop-ease)] motion-reduce:transition-none",
                treeResizing && "!transition-none",
                embedded && !isMobile
                  ? "rounded-none border-y-0 border-l-0 border-r border-border bg-background"
                  : "rounded-l-lg rounded-r-none border border-border bg-muted",
                isMobile && "w-full flex-1 rounded-none border-x-0",
                !isMobile && treeCollapsed && "border-0",
              )}
              style={
                isMobile ? undefined : { width: treeCollapsed ? 0 : treeWidth }
              }
              aria-hidden={!isMobile && treeCollapsed ? true : undefined}
              inert={!isMobile && treeCollapsed ? true : undefined}
              data-slot="workspace-tree"
            >
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-1 flex-col",
                  isMobile && "w-full",
                )}
                style={isMobile ? undefined : { width: treeWidth }}
              >
                <div className="min-h-0 flex-1 overflow-auto px-2.5 py-2">
                  {treeLoading ? (
                    <div className={VIEWER_LOADING_CLASS}>
                      <Spin />
                    </div>
                  ) : (
                    <Tree
                      treeData={treeData}
                      loadData={onLoadData}
                      onSelect={(keys) => void onSelect(keys)}
                      selectedKeys={selectedKey ? [selectedKey] : []}
                      expandedKeys={expandedKeys}
                      onExpand={(keys) => setExpandedKeys(keys as string[])}
                      blockNode
                      draggable={{
                        icon: false,
                        nodeDraggable: (node) => {
                          const target = pathFromKey(String(node.key));
                          return canDeletePath(target.path);
                        },
                      }}
                      allowDrop={allowDrop}
                      onDrop={(info) => void onDrop(info)}
                      titleRender={renderTreeTitle}
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {!isMobile && renderSplitDivider()}

          {(!isMobile || mobilePane === "viewer") && (
            <div
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                embedded
                  ? "rounded-none border-0 bg-background"
                  : "rounded-r-lg rounded-l-none border border-l-0 border-border bg-muted",
                !embedded &&
                  isMobile &&
                  "rounded-none border-l border-l-border",
                !embedded &&
                  !isMobile &&
                  treeCollapsed &&
                  "ml-0 rounded-lg border-l border-l-border",
              )}
            >
              {!selected ? (
                <div className={VIEWER_EMPTY_CLASS}>
                  <Empty
                    description={t(
                      "workspace.pickEntry",
                      "选择工作区或文件以查看内容",
                    )}
                  />
                </div>
              ) : selected.is_dir ? (
                <>
                  <div className={VIEWER_HEADER_CLASS}>
                    {isMobile && (
                      <button
                        type="button"
                        className={MOBILE_BACK_BTN_CLASS}
                        onClick={() => setMobilePane("tree")}
                        aria-label={t("common.back", "返回")}
                      >
                        <ChevronLeft size={18} />
                      </button>
                    )}
                    <div className="flex min-w-0 flex-1 items-center">
                      {renderPathNav(selected.path, true)}
                    </div>
                    <div className={TOOLBAR_CLASS}>
                      {canCreateIn(selected.path) && (
                        <>
                          <Tooltip title={t("workspace.createFile")}>
                            <button
                              type="button"
                              className={TOOL_BTN_ICON_CLASS}
                              onClick={() => openCreate("file", selected.path)}
                              aria-label={t("workspace.createFile")}
                            >
                              <FilePlus size={16} strokeWidth={2} />
                            </button>
                          </Tooltip>
                          <Tooltip title={t("workspace.createFolder")}>
                            <button
                              type="button"
                              className={TOOL_BTN_ICON_CLASS}
                              onClick={() =>
                                openCreate("folder", selected.path)
                              }
                              aria-label={t("workspace.createFolder")}
                            >
                              <FolderPlus size={16} strokeWidth={2} />
                            </button>
                          </Tooltip>
                          <Tooltip title={t("common.refresh")}>
                            <button
                              type="button"
                              className={TOOL_BTN_ICON_CLASS}
                              onClick={() => void loadDirEntries(selected.path)}
                              aria-label={t("common.refresh")}
                            >
                              <RefreshCw size={16} strokeWidth={2} />
                            </button>
                          </Tooltip>
                          {canDeletePath(selected.path) && (
                            <Popconfirm
                              title={t("workspace.deleteDirConfirm")}
                              onConfirm={() => void handleDelete(selected)}
                              okText={t("common.delete")}
                              cancelText={t("common.cancel")}
                            >
                              <button
                                type="button"
                                className={TOOL_BTN_ICON_CLASS}
                                title={t("common.delete")}
                                aria-label={t("common.delete")}
                              >
                                <Trash2 size={16} strokeWidth={2} />
                              </button>
                            </Popconfirm>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <div className={VIEWER_BODY_CLASS}>
                    {dirLoading ? (
                      <div className={VIEWER_LOADING_CLASS}>
                        <Spin />
                      </div>
                    ) : dirEntries.length === 0 ? (
                      <div className={VIEWER_EMPTY_CLASS}>
                        <Empty description={t("workspace.dirListingEmpty")} />
                      </div>
                    ) : (
                      <div className="pt-2 pb-4">
                        <div
                          className={cn(
                            DIR_LISTING_GRID_CLASS,
                            "sticky top-0 z-[1] border-b border-border bg-card text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase",
                          )}
                        >
                          <span>{t("workspace.dirColName")}</span>
                          <span>{t("workspace.dirColType")}</span>
                          <span>{t("workspace.dirColSize")}</span>
                          <span>{t("workspace.dirColModified")}</span>
                        </div>
                        {sortFileInfos(dirEntries).map((entry) => {
                          const fullPath = workspaceEntryPath(entry.path);
                          const name =
                            fullPath.split("/").filter(Boolean).pop() ||
                            fullPath;
                          return (
                            <button
                              key={fullPath}
                              type="button"
                              className={cn(
                                DIR_LISTING_GRID_CLASS,
                                "w-full cursor-pointer border-0 border-b border-border bg-transparent [font:inherit] text-inherit transition-[background] duration-150 hover:bg-accent",
                              )}
                              onClick={() => void selectDirEntry(entry)}
                            >
                              <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground [&>span:last-child]:truncate">
                                {entry.is_dir ? (
                                  <Folder
                                    size={14}
                                    className={TREE_FILE_ICON_CLASS}
                                  />
                                ) : (
                                  <span className={TREE_FILE_ICON_CLASS}>
                                    {fileTreeIcon(fullPath)}
                                  </span>
                                )}
                                <span>{name}</span>
                                {gitTreeBadge(
                                  { path: fullPath, is_dir: !!entry.is_dir },
                                  gitBadges,
                                )}
                              </span>
                              <span className={DIR_LISTING_META_CLASS}>
                                {entry.is_dir
                                  ? t("workspace.dirTypeFolder")
                                  : t("workspace.dirTypeFile")}
                              </span>
                              <span className={DIR_LISTING_META_CLASS}>
                                {entry.is_dir || entry.size == null
                                  ? "—"
                                  : formatSize(entry.size)}
                              </span>
                              <span className={DIR_LISTING_META_CLASS}>
                                {formatModified(entry.modified_at, timeZone)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className={VIEWER_HEADER_CLASS}>
                    {isMobile && (
                      <button
                        type="button"
                        className={MOBILE_BACK_BTN_CLASS}
                        onClick={() => setMobilePane("tree")}
                        aria-label={t("common.back", "返回")}
                      >
                        <ChevronLeft size={18} />
                      </button>
                    )}
                    <div className="flex min-w-0 flex-1 items-center">
                      {renderPathNav(selected.path, false)}
                    </div>
                    <div className={TOOLBAR_CLASS}>
                      {showPreviewToggle && (
                        <Segmented
                          size="small"
                          value={previewMode ? "preview" : "source"}
                          options={[
                            { label: t("common.preview"), value: "preview" },
                            {
                              label: t("workspace.source", "源码"),
                              value: "source",
                            },
                          ]}
                          onChange={(v) => setPreviewMode(v === "preview")}
                        />
                      )}
                      <button
                        type="button"
                        className={TOOL_BTN_ICON_CLASS}
                        onClick={() => void download()}
                        title={t("common.download")}
                        aria-label={t("common.download")}
                      >
                        <ArrowDownToLine size={16} strokeWidth={2} />
                      </button>
                      {selected && canDeletePath(selected.path) && (
                        <Popconfirm
                          title={
                            selected.is_dir
                              ? t("workspace.deleteDirConfirm")
                              : t("workspace.deleteConfirm")
                          }
                          onConfirm={() => void handleDelete(selected)}
                          okText={t("common.delete")}
                          cancelText={t("common.cancel")}
                        >
                          <button
                            type="button"
                            className={TOOL_BTN_ICON_CLASS}
                            title={t("common.delete")}
                            aria-label={t("common.delete")}
                          >
                            <Trash2 size={16} strokeWidth={2} />
                          </button>
                        </Popconfirm>
                      )}
                      {showEditButton &&
                        (editMode ? (
                          <button
                            type="button"
                            className={TOOL_BTN_PRIMARY_CLASS}
                            onClick={() => void save()}
                            disabled={saving}
                          >
                            <Save size={14} />
                            {saving
                              ? t("workspace.saving", "保存中…")
                              : t("common.save")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={TOOL_BTN_CLASS}
                            onClick={() => void handleEdit()}
                          >
                            <Pencil size={14} />
                            {t("common.edit")}
                          </button>
                        ))}
                    </div>
                  </div>
                  <div
                    className={VIEWER_BODY_CLASS}
                    style={
                      (showEditButton && editMode) ||
                      docKind !== null ||
                      modelKind !== null ||
                      (previewMode && previewNeedsFillLayout(previewKind))
                        ? {
                            overflow: "hidden",
                            display: "flex",
                            flexDirection: "column",
                          }
                        : undefined
                    }
                  >
                    <FileViewer
                      agentId={agentId}
                      path={selected.path}
                      editMode={editMode}
                      value={content}
                      onChange={setContent}
                      fileLoading={fileLoading}
                      previewMode={previewMode}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="@container/workspace-embed box-border flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <div className="shrink-0 overflow-x-auto overflow-y-hidden border-b border-border px-3.5 py-2 [scrollbar-width:thin]">
          {drawerTitle}
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {workspaceBody}
        </div>
      </div>
    );
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{
          width: isMobile ? "100%" : "min(1080px, 92vw)",
          maxWidth: "100vw",
        }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {drawerTitle}
          </SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-0 pr-3 text-sm">
          {workspaceBody}
        </div>
      </SheetContent>
    </Sheet>
  );
}
