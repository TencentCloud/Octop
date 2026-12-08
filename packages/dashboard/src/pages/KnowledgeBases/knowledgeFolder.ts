/**
 * Knowledge-base folder UI helpers.
 * Path math lives in ``utils/knowledgePath``; this module re-exports it and
 * keeps DOM-aware folder-open gating for the KB page.
 */

import {
  isDirectKnowledgeChild,
  knowledgeBasename,
  knowledgePathParent,
  normalizeKnowledgePath,
} from "../../utils/knowledgePath";

export {
  isDirectKnowledgeChild,
  joinKnowledgePath,
  knowledgeBasename,
  knowledgeBreadcrumb,
  knowledgeFileNameParts,
  knowledgePathParent,
  normalizeKnowledgePath,
} from "../../utils/knowledgePath";

export function shouldOpenKnowledgeFolder(
  isDir: boolean,
  event?: { target?: EventTarget | null },
): boolean {
  if (!isDir) return false;
  const target = event?.target;
  if (target instanceof Element && target.closest("[data-kb-doc-actions]")) {
    return false;
  }
  return true;
}

/** Sentinel key for the synthetic root row in the document tree. */
export const KNOWLEDGE_DOC_TREE_ROOT = "__kb_root__";

export type KnowledgeFileTreeNode = {
  key: string;
  path: string;
  name: string;
  isDir: boolean;
  children?: KnowledgeFileTreeNode[];
};

type KnowledgeTreeSource = {
  path?: string | null;
  filename: string;
  is_dir?: boolean;
};

export function knowledgeDocumentPath(document: KnowledgeTreeSource): string {
  try {
    return normalizeKnowledgePath(document.path || document.filename);
  } catch {
    return "";
  }
}

/**
 * Whether folder `folderPath` ("" is the root) can receive `moving`: not the
 * folder it is already in, and for a folder not itself or anything below it.
 */
export function canMoveKnowledgeEntryTo(
  moving: KnowledgeTreeSource,
  folderPath: string,
): boolean {
  const path = knowledgeDocumentPath(moving);
  if (!path || folderPath === knowledgePathParent(path)) return false;
  return !(
    moving.is_dir &&
    (folderPath === path || folderPath.startsWith(`${path}/`))
  );
}

type MutableTreeNode = {
  path: string;
  name: string;
  isDir: boolean;
  children: Map<string, MutableTreeNode>;
};

function ensureKnowledgeFolder(
  root: Map<string, MutableTreeNode>,
  folderPath: string,
): Map<string, MutableTreeNode> {
  if (!folderPath) return root;
  let map = root;
  let acc = "";
  for (const part of folderPath.split("/")) {
    acc = acc ? `${acc}/${part}` : part;
    let node = map.get(part);
    if (!node) {
      node = { path: acc, name: part, isDir: true, children: new Map() };
      map.set(part, node);
    } else {
      node.isDir = true;
    }
    map = node.children;
  }
  return map;
}

function freezeKnowledgeTree(
  map: Map<string, MutableTreeNode>,
): KnowledgeFileTreeNode[] {
  return [...map.values()]
    .sort((a, b) => {
      const dirDelta = Number(b.isDir) - Number(a.isDir);
      if (dirDelta !== 0) return dirDelta;
      return a.name.localeCompare(b.name);
    })
    .map((node) => ({
      key: node.path,
      path: node.path,
      name: node.name,
      isDir: node.isDir,
      children: node.isDir ? freezeKnowledgeTree(node.children) : undefined,
    }));
}

/** Folder tree only. Parent folders implied by a file path are included. */
export function buildKnowledgeFileTree(
  documents: KnowledgeTreeSource[],
): KnowledgeFileTreeNode[] {
  const root = new Map<string, MutableTreeNode>();
  for (const document of documents) {
    const path = knowledgeDocumentPath(document);
    if (!path) continue;
    ensureKnowledgeFolder(
      root,
      document.is_dir ? path : knowledgePathParent(path),
    );
  }
  return freezeKnowledgeTree(root);
}

/** One place a file or folder can move to: a folder ("" is the root) of a base. */
export type KnowledgeMoveTreeNode = {
  key: string;
  kbId: string;
  path: string;
  name: string;
  disabled: boolean;
  children: KnowledgeMoveTreeNode[];
};

export function knowledgeMoveKey(kbId: string, path: string): string {
  return `${kbId}:${path}`;
}

/**
 * Destinations for `moving` (an entry of `currentKbId`): each base in `bases`
 * as a root, in the given order, with its folders below. In the current base
 * the places `moving` cannot go are disabled; any folder of another base can
 * take it.
 */
export function buildKnowledgeMoveTree(
  bases: { id: string; name: string }[],
  documentsByBase: Record<string, KnowledgeTreeSource[] | undefined>,
  moving: KnowledgeTreeSource,
  currentKbId: string,
): KnowledgeMoveTreeNode[] {
  return bases.map((base) => {
    const sameBase = base.id === currentKbId;
    const toMoveNode = (
      node: KnowledgeFileTreeNode,
    ): KnowledgeMoveTreeNode => ({
      key: knowledgeMoveKey(base.id, node.path),
      kbId: base.id,
      path: node.path,
      name: node.name,
      disabled: sameBase && !canMoveKnowledgeEntryTo(moving, node.path),
      children: (node.children ?? []).map(toMoveNode),
    });
    return {
      key: knowledgeMoveKey(base.id, ""),
      kbId: base.id,
      path: "",
      name: base.name,
      disabled: sameBase && !canMoveKnowledgeEntryTo(moving, ""),
      children: buildKnowledgeFileTree(documentsByBase[base.id] ?? []).map(
        toMoveNode,
      ),
    };
  });
}

type KnowledgeFolderSummarySource = KnowledgeTreeSource & {
  updated_at?: number | null;
};

export type KnowledgeFolderSummary = {
  fileCount: number;
  subfolderCount: number;
  updatedAt: number;
  previewNames: string[];
  moreCount: number;
};

/**
 * Aggregate recursive file/subfolder counts, latest timestamp, and up to
 * `maxPreview` file names for a folder card from the flat KB document list.
 */
export function summarizeKnowledgeFolder(
  folder: KnowledgeFolderSummarySource,
  documents: KnowledgeFolderSummarySource[],
  maxPreview = 3,
): KnowledgeFolderSummary {
  const folderPath = knowledgeDocumentPath(folder);
  const prefix = folderPath ? `${folderPath}/` : "";
  let fileCount = 0;
  let subfolderCount = 0;
  let updatedAt = folder.updated_at ?? 0;
  const directFiles: string[] = [];
  const nestedFiles: string[] = [];

  if (prefix) {
    for (const doc of documents) {
      const path = knowledgeDocumentPath(doc);
      if (!path || !path.startsWith(prefix)) continue;
      if ((doc.updated_at ?? 0) > updatedAt) {
        updatedAt = doc.updated_at ?? 0;
      }
      if (doc.is_dir) {
        subfolderCount += 1;
        continue;
      }
      fileCount += 1;
      const baseName = knowledgeBasename(path);
      if (isDirectKnowledgeChild(path, folderPath)) {
        directFiles.push(baseName);
      } else {
        nestedFiles.push(baseName);
      }
    }
  }

  directFiles.sort((a, b) => a.localeCompare(b));
  nestedFiles.sort((a, b) => a.localeCompare(b));
  const orderedFiles = [...directFiles, ...nestedFiles];
  const previewNames = orderedFiles.slice(0, maxPreview);
  const moreCount = Math.max(0, fileCount - previewNames.length);

  return {
    fileCount,
    subfolderCount,
    updatedAt,
    previewNames,
    moreCount,
  };
}
