/**
 * WorkspaceDrawer — full workspace browser inside an Ant Design Drawer.
 * Accepts `agentId` as a prop so it can be embedded from any context
 * without modifying the global active-agent selection.
 */

import { cn, type TreeDataNode } from "@octop/ui";
import { Folder } from "lucide-react";
import type { OctopAgent } from "@/context/AgentContext";
import { formatServerIsoDateTime } from "@/utils/formatMessageTime";
import { fileTreeIcon } from "@/utils/fileTreeIcon";
import { dedupeFileTreeInfos } from "@/utils/fileTreeNodes";
import { workspaceEntryPath } from "@/utils/workspacePath";
import { gitTreeBadges } from "./gitStatus";

export const TREE_NODE_TITLE_CLASS =
  "inline-flex w-full min-w-0 items-center gap-1.5";
export const TREE_FILE_ICON_CLASS =
  "inline-flex shrink-0 items-center leading-none";
export const TREE_NODE_NAME_CLASS = "min-w-0 flex-1 truncate";
export const TREE_GIT_BADGE_CLASS =
  "ml-auto shrink-0 text-[10px] font-bold text-[#9a6700]";
export const TREE_GIT_BADGE_TONE_CLASS: Record<string, string> = {
  M: "text-[#9a6700]",
  T: "text-[#9a6700]",
  A: "text-[#1a7f37]",
  D: "text-[#cf222e]",
  X: "text-[#cf222e]",
  R: "text-[#0969da]",
  C: "text-[#0969da]",
  U: "text-[#8250df]",
};
export const VIEWER_HEADER_CLASS =
  "flex shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3.5 py-2 max-md:gap-2 max-md:px-2.5 max-md:py-2";
export const MOBILE_BACK_BTN_CLASS =
  "mr-1 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground";
export const TOOLBAR_CLASS =
  "flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-md:gap-1";
export const TOOL_BTN_CLASS =
  "inline-flex h-7 cursor-pointer items-center justify-center gap-1.25 rounded-[7px] border border-border bg-background px-2.5 text-xs text-muted-foreground transition-[color,border-color,background] duration-150 hover:border-(--border-strong) hover:bg-accent hover:text-foreground";
export const TOOL_BTN_PRIMARY_CLASS = cn(
  TOOL_BTN_CLASS,
  "border-[color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_16%,transparent)]",
);
export const TOOL_BTN_ICON_CLASS = cn(TOOL_BTN_CLASS, "w-7 px-0");
export const VIEWER_LOADING_CLASS = "flex justify-center p-8";
export const VIEWER_EMPTY_CLASS =
  "flex min-h-0 flex-1 items-center justify-center";
export const VIEWER_BODY_CLASS =
  "min-h-0 flex-1 overflow-auto overscroll-contain";
export const DIR_LISTING_GRID_CLASS =
  "grid w-full min-w-0 grid-cols-[minmax(0,2fr)_72px_72px_minmax(120px,1fr)] items-center gap-2 px-3.5 py-2.25 text-left *:min-w-0 *:truncate max-md:grid-cols-[minmax(0,1fr)_64px] max-md:[&>*:nth-child(3)]:hidden max-md:[&>*:nth-child(4)]:hidden @max-[420px]/workspace-embed:grid-cols-[minmax(0,1fr)_64px_56px] @max-[420px]/workspace-embed:[&>*:nth-child(4)]:hidden";
export const DIR_LISTING_META_CLASS = "truncate text-xs text-muted-foreground";

export interface FileInfo {
  path: string;
  is_dir?: boolean;
  size?: number;
  modified_at?: string;
}

export interface TreeKey {
  path: string;
  is_dir: boolean;
}

export function nodeKey(t: TreeKey): string {
  return `${t.is_dir ? "d" : "f"}:${t.path}`;
}

export function pathFromKey(key: string): TreeKey {
  const sep = key.indexOf(":");
  return { is_dir: key[0] === "d", path: key.slice(sep + 1) };
}

export function formatModified(
  ts: string | undefined,
  timeZone: string,
): string {
  if (!ts) return "—";
  return formatServerIsoDateTime(ts, timeZone);
}

export function sortFileInfos(infos: FileInfo[]): FileInfo[] {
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

export type CreateKind = "file" | "folder";

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function isProtectedPath(path: string): boolean {
  return (
    path === "/_builtin_skills" ||
    path.startsWith("/_builtin_skills/") ||
    path === "/.octop/_builtin_skills" ||
    path.startsWith("/.octop/_builtin_skills/")
  );
}

export const WORKSPACE_ROOT_PATH = "/";

export function workspaceRootKey(): string {
  return nodeKey({ path: WORKSPACE_ROOT_PATH, is_dir: true });
}

export function isWorkspaceRoot(path: string): boolean {
  return path === "/" || path === ".";
}

export function canCreateIn(path: string): boolean {
  return !isProtectedPath(path);
}

export function canDeletePath(path: string): boolean {
  return !isWorkspaceRoot(path) && !isProtectedPath(path);
}

export interface BreadcrumbSegment {
  label: string;
  path: string;
  isDir: boolean;
}

export function buildBreadcrumbSegments(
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

export function expandedKeysForDir(dirPath: string): string[] {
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

export const TREE_COLLAPSED_KEY = "octop:workspace-drawer-tree-collapsed";

export function parentDir(path: string): string {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? `/${parts.join("/")}` : "/";
}

export function joinPath(dir: string, name: string): string {
  const base = dir.endsWith("/") ? dir.slice(0, -1) : dir;
  if (!base || base === "/") return `/${name}`;
  return `${base}/${name}`;
}

export function toTreeNodes(
  infos: FileInfo[],
  listedPath?: string,
): TreeDataNode[] {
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

export function gitTreeBadge(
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

export interface WorkspaceDrawerProps {
  agentId: string;
  /** Optional project workspace id (browses host project folder instead of agent home). */
  projectWorkspaceId?: string | null;
  /** Optional explicit agent record (e.g. admin viewing another user's agent not in useAgent().agents). */
  agent?: OctopAgent | null;
  open: boolean;
  onClose: () => void;
  /** Render as a dock/tab body instead of a standalone Ant Design Drawer. */
  embedded?: boolean;
}
