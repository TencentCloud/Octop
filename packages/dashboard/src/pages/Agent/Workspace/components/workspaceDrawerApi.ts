import type { TreeDataNode, TreeProps } from "@octop/ui";
import { request, requestBlob, requestUpload } from "@/api/request";
import { workspaceApi } from "@/api/modules/workspace";
import { workspacesApi } from "@/api/modules/workspaces";
import { withFromWorkspace } from "@/utils/fromWorkspace";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { getDocKind, isEditableDoc } from "../utils/docKind";
import { isProbablyText } from "../utils/fileKind";
import { getModelKind } from "../utils/modelKind";
import { resolveWorkspaceMoveDest } from "../utils/workspaceMove";
import { getPreviewKind } from "./FilePreview";
import {
  canDeletePath,
  isProtectedPath,
  joinPath,
  pathFromKey,
  type FileInfo,
} from "./workspaceDrawerModel";

export interface WorkspaceTarget {
  agentId: string;
  projectWorkspaceId: string | null;
}

export function workspaceErrorText(err: unknown, fallback: string): string {
  return (err instanceof Error ? err.message : String(err)) || fallback;
}

export function deriveWorkspaceSelection(
  selectedKey: string | null,
  editMode: boolean,
  content: string,
) {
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
    selected,
    previewKind,
    docKind,
    modelKind,
    showEditButton,
    showPreviewToggle,
  };
}

export async function saveWorkspaceEntry(
  target: WorkspaceTarget,
  path: string,
  content: string,
): Promise<void> {
  if (isEditableDoc(path)) {
    await writeWorkspaceDoc(target, path, content);
    return;
  }
  await writeWorkspaceFile(target, path, content);
}

export async function downloadWorkspaceFile(
  target: WorkspaceTarget,
  path: string,
): Promise<void> {
  const blob = await downloadWorkspaceBlob(target, path);
  await saveBlobAsFile(blob, path.split("/").pop() || "download");
}

export function resolveUploadDir(
  selected: { path: string; is_dir: boolean } | null,
): string {
  if (!selected) return "/";
  if (selected.is_dir) return selected.path;
  const idx = selected.path.lastIndexOf("/");
  return idx > 0 ? selected.path.slice(0, idx) : "/";
}

export function resolveWorkspaceDropDest(
  dragKey: unknown,
  dropKey: unknown,
  dropToGap: boolean,
): { drag: ReturnType<typeof pathFromKey>; dest: string } | "protected" | null {
  const drag = pathFromKey(String(dragKey));
  const drop = pathFromKey(String(dropKey));
  if (isProtectedPath(drag.path) || isProtectedPath(drop.path)) {
    return "protected";
  }
  const dest = resolveWorkspaceMoveDest({
    dragPath: drag.path,
    dropPath: drop.path,
    dropIsDir: drop.is_dir,
    dropToGap,
  });
  return dest ? { drag, dest } : null;
}

export const allowWorkspaceDrop: NonNullable<TreeProps["allowDrop"]> = ({
  dragNode,
  dropNode,
  dropPosition,
}) => {
  const drag = pathFromKey(String(dragNode.key));
  const drop = pathFromKey(String(dropNode.key));
  if (isProtectedPath(drag.path) || isProtectedPath(drop.path)) return false;
  if (!canDeletePath(drag.path)) return false;
  return (
    resolveWorkspaceMoveDest({
      dragPath: drag.path,
      dropPath: drop.path,
      dropIsDir: drop.is_dir,
      dropToGap: dropPosition !== 0,
    }) != null
  );
};

export function replaceTreeChildren(
  nodes: TreeDataNode[],
  dirKey: string,
  children: TreeDataNode[],
): TreeDataNode[] {
  return nodes.map((n) =>
    n.key === dirKey
      ? { ...n, children }
      : n.children
        ? { ...n, children: replaceTreeChildren(n.children, dirKey, children) }
        : n,
  );
}

export async function listWorkspaceTree(
  target: WorkspaceTarget,
  path: string,
): Promise<FileInfo[]> {
  if (target.projectWorkspaceId) {
    return (await workspacesApi.listTree(
      target.projectWorkspaceId,
      path,
    )) as FileInfo[];
  }
  return request<FileInfo[]>(
    withFromWorkspace(
      `/agents/${target.agentId}/workspace/tree?path=${encodeURIComponent(path)}`,
    ),
  );
}

export async function readWorkspaceFile(
  target: WorkspaceTarget,
  path: string,
): Promise<{ content: string }> {
  if (target.projectWorkspaceId) {
    return workspacesApi.readFile(target.projectWorkspaceId, path);
  }
  return request<{ content: string }>(
    withFromWorkspace(
      `/agents/${target.agentId}/workspace/file?path=${encodeURIComponent(path)}`,
    ),
  );
}

export async function readWorkspaceDoc(
  target: WorkspaceTarget,
  path: string,
): Promise<{ content: string }> {
  if (target.projectWorkspaceId) {
    return workspacesApi.readDoc(target.projectWorkspaceId, path);
  }
  return request<{ content: string }>(
    withFromWorkspace(
      `/agents/${target.agentId}/workspace/doc?path=${encodeURIComponent(path)}`,
    ),
  );
}

export async function writeWorkspaceFile(
  target: WorkspaceTarget,
  path: string,
  content: string,
): Promise<void> {
  if (target.projectWorkspaceId) {
    await workspacesApi.writeFile(target.projectWorkspaceId, path, content);
    return;
  }
  await request(
    withFromWorkspace(
      `/agents/${target.agentId}/workspace/file?path=${encodeURIComponent(path)}`,
    ),
    {
      method: "PUT",
      body: JSON.stringify({ content }),
    },
  );
}

export async function writeWorkspaceDoc(
  target: WorkspaceTarget,
  path: string,
  content: string,
): Promise<void> {
  if (target.projectWorkspaceId) {
    await workspacesApi.writeDoc(target.projectWorkspaceId, path, content);
    return;
  }
  await request(
    withFromWorkspace(
      `/agents/${target.agentId}/workspace/doc?path=${encodeURIComponent(path)}`,
    ),
    {
      method: "PUT",
      body: JSON.stringify({ content }),
    },
  );
}

export async function createWorkspaceEntryFile(
  target: WorkspaceTarget,
  dest: string,
): Promise<void> {
  if (target.projectWorkspaceId) {
    await workspacesApi.writeFile(target.projectWorkspaceId, dest, "");
    return;
  }
  await workspaceApi.createWorkspaceFile(target.agentId, dest, "");
}

export async function mkdirWorkspaceEntryDir(
  target: WorkspaceTarget,
  dest: string,
): Promise<void> {
  if (target.projectWorkspaceId) {
    await workspacesApi.mkdir(target.projectWorkspaceId, dest);
    return;
  }
  await workspaceApi.mkdirWorkspaceDir(target.agentId, dest);
}

export async function moveWorkspaceEntry(
  target: WorkspaceTarget,
  source: string,
  dest: string,
): Promise<{ path: string }> {
  if (target.projectWorkspaceId) {
    return workspacesApi.move(target.projectWorkspaceId, source, dest);
  }
  return workspaceApi.moveWorkspaceFile(target.agentId, source, dest);
}

export async function deleteWorkspaceEntry(
  target: WorkspaceTarget,
  path: string,
): Promise<void> {
  if (target.projectWorkspaceId) {
    await workspacesApi.deleteFile(target.projectWorkspaceId, path);
    return;
  }
  await workspaceApi.deleteWorkspaceFile(target.agentId, path);
}

export async function downloadWorkspaceBlob(
  target: WorkspaceTarget,
  path: string,
): Promise<Blob> {
  if (target.projectWorkspaceId) {
    return workspacesApi.downloadBlob(target.projectWorkspaceId, path);
  }
  return requestBlob(
    withFromWorkspace(
      `/agents/${target.agentId}/workspace/download?path=${encodeURIComponent(path)}`,
    ),
  );
}

export async function uploadWorkspaceFile(
  target: WorkspaceTarget,
  file: File,
  uploadDir: string,
): Promise<void> {
  if (target.projectWorkspaceId) {
    await workspacesApi.upload(target.projectWorkspaceId, file, {
      dir: uploadDir,
    });
    return;
  }
  const fd = new FormData();
  fd.append("file", file);
  const uploadPath = joinPath(uploadDir, file.name);
  const url = withFromWorkspace(
    `/agents/${target.agentId}/workspace/upload?path=${encodeURIComponent(uploadPath)}`,
  );
  await requestUpload(url, fd);
}
