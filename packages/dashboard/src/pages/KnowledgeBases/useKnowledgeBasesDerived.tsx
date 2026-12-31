import { useLayoutEffect, useMemo } from "react";
import { Folder } from "lucide-react";
import {
  DEFAULT_KNOWLEDGE_LIMITS,
  type KnowledgeDocument,
} from "@/api/modules/knowledgeBases";
import { KnowledgeBaseAvatar } from "@/components/knowledgeIcons";
import { extractTreeFoldersFromAllPage } from "./knowledgeBrowserState";
import {
  buildKnowledgeFileTree,
  buildKnowledgeMoveTree,
  isDirectKnowledgeChild,
  KNOWLEDGE_DOC_TREE_ROOT,
  knowledgeBasename,
  knowledgeBreadcrumb,
  type KnowledgeFileTreeNode,
  type KnowledgeMoveTreeNode,
} from "./knowledgeFolder";
import {
  isKnowledgeDocumentLimitReached,
  knowledgeDocumentCap,
} from "./knowledgeLimits";
import {
  type DocTreeNode,
  type MoveTreeNode,
  BASE_DOCUMENT_TYPES,
  DOC_TREE_FOLDER_ICON_CLASS,
  DOC_TREE_NAME_CLASS,
  DOC_TREE_NODE_CLASS,
  OCR_DOCUMENT_TYPES,
  canManageKnowledgeBase,
  formatKnowledgeOwner,
} from "./knowledgeBasesShared";
import type { KnowledgeBasesState } from "./useKnowledgeBasesState";

export function useKnowledgeBasesDerived(kbPage: KnowledgeBasesState) {
  const {
    baseQuery,
    bases,
    browsingMode,
    capability,
    currentFolder,
    debouncedQuery,
    documentStatus,
    documents,
    folderEntriesRef,
    folderPages,
    moveDocsByBase,
    moveTarget,
    selected,
    t,
    treeFolderPages,
    user,
  } = kbPage;
  const canManageSelected = Boolean(
    selected && canManageKnowledgeBase(selected, user),
  );
  const featureEnabled = Boolean(
    capability?.intent?.enabled ?? capability?.feature_enabled,
  );
  const usable = Boolean(capability?.usable);
  const canWriteSelected = usable && canManageSelected;
  const supportedDocumentTypes = capability?.ocr?.usable
    ? `${BASE_DOCUMENT_TYPES},${OCR_DOCUMENT_TYPES}`
    : BASE_DOCUMENT_TYPES;
  const limits = capability?.limits ?? DEFAULT_KNOWLEDGE_LIMITS;
  const ownedBaseCount = user
    ? bases.filter((base) => base.owner_user_id === user.id).length
    : 0;
  const atBaseLimit = ownedBaseCount >= limits.max_bases_per_owner;
  const fileCount =
    browsingMode === "v2"
      ? (selected?.doc_count ?? 0)
      : documents.filter((document) => !document.is_dir).length;
  const documentCap = knowledgeDocumentCap(
    selected?.max_documents,
    limits.max_docs_per_kb,
  );
  const isAtDocumentLimit = isKnowledgeDocumentLimitReached(
    fileCount,
    documentCap,
  );
  // A NUL cannot occur in a real path. Never let search pages seed the folder tree.
  const documentSearch = useMemo(() => {
    if (!debouncedQuery && !documentStatus) return undefined;
    return {
      key:
        "\0" + JSON.stringify([currentFolder, debouncedQuery, documentStatus]),
      q: debouncedQuery || undefined,
      status: documentStatus,
    };
  }, [currentFolder, debouncedQuery, documentStatus]);
  const currentPageKey = documentSearch?.key ?? currentFolder;
  const currentFolderPage = folderPages[currentPageKey];
  const currentFolderLoading =
    browsingMode === "v2"
      ? Boolean(
          (documentSearch && !currentFolderPage) ||
          (currentFolderPage?.loading && !currentFolderPage.loaded),
        )
      : false;
  const currentFolderLoadingMore =
    browsingMode === "v2" ? Boolean(currentFolderPage?.loadingMore) : false;
  const currentFolderHasMore =
    browsingMode === "v2" ? Boolean(currentFolderPage?.hasMore) : false;
  const folderEntries = useMemo(() => {
    if (browsingMode === "v2") {
      return currentFolderPage?.items ?? [];
    }
    if (documentSearch) {
      const prefix = currentFolder ? currentFolder + "/" : "";
      const needle = documentSearch.q?.toLowerCase() ?? "";
      return documents.filter((doc) => {
        const path = doc.path || doc.filename;
        return (
          !doc.is_dir &&
          path.startsWith(prefix) &&
          (!documentSearch.status || doc.status === documentSearch.status) &&
          (path.toLowerCase().includes(needle) ||
            doc.filename.toLowerCase().includes(needle))
        );
      });
    }
    return documents
      .filter((document) =>
        isDirectKnowledgeChild(
          document.path || document.filename,
          currentFolder,
        ),
      )
      .sort((a, b) => {
        const dirDelta = Number(Boolean(b.is_dir)) - Number(Boolean(a.is_dir));
        if (dirDelta !== 0) return dirDelta;
        return knowledgeBasename(a.path || a.filename).localeCompare(
          knowledgeBasename(b.path || b.filename),
        );
      });
  }, [
    browsingMode,
    currentFolder,
    currentFolderPage?.items,
    documentSearch,
    documents,
  ]);
  useLayoutEffect(() => {
    folderEntriesRef.current = folderEntries;
  }, [folderEntries, folderEntriesRef]);
  const currentBaseCachedFolders = useMemo(() => {
    const map: Record<
      string,
      {
        folders: KnowledgeDocument[];
        hasMore: boolean;
        nextAfterId: string | null;
      }
    > = {};
    for (const [folder, page] of Object.entries(folderPages)) {
      if (folder.startsWith("\0")) continue;
      const extracted = extractTreeFoldersFromAllPage(page);
      if (extracted) map[folder] = extracted;
    }
    for (const [folder, slice] of Object.entries(treeFolderPages)) {
      if (slice.loaded) {
        map[folder] = {
          folders: slice.folders,
          hasMore: slice.hasMore,
          nextAfterId: slice.nextAfterId,
        };
      }
    }
    return map;
  }, [folderPages, treeFolderPages]);
  const cardEntries = folderEntries.filter((document) => !document.is_dir);
  const folderCrumbs = knowledgeBreadcrumb(
    currentFolder,
    selected?.name || t("knowledgeBases.documents"),
  );
  const graphAvailable = Boolean(capability?.graph?.enabled);
  const baseNeedle = baseQuery.trim().toLowerCase();
  const visibleBases = useMemo(() => {
    if (!baseNeedle) return bases;
    return bases.filter((base) =>
      [base.name, base.description, base.id, formatKnowledgeOwner(base)].some(
        (part) => (part ?? "").toLowerCase().includes(baseNeedle),
      ),
    );
  }, [baseNeedle, bases]);
  const docTreeData = useMemo(() => {
    const toTreeNode = (node: KnowledgeFileTreeNode): DocTreeNode => ({
      key: node.path,
      path: node.path,
      isDir: true,
      isLeaf: !node.children?.length,
      title: (
        <span className={DOC_TREE_NODE_CLASS}>
          <Folder
            size={13}
            className={DOC_TREE_FOLDER_ICON_CLASS}
            aria-hidden
          />
          <span className={DOC_TREE_NAME_CLASS} title={node.name}>
            {node.name}
          </span>
        </span>
      ),
      children: node.children?.length
        ? node.children.map(toTreeNode)
        : undefined,
    });
    const root: DocTreeNode = {
      key: KNOWLEDGE_DOC_TREE_ROOT,
      path: "",
      isDir: true,
      isLeaf: false,
      title: (
        <span className={DOC_TREE_NODE_CLASS}>
          <Folder
            size={13}
            className={DOC_TREE_FOLDER_ICON_CLASS}
            aria-hidden
          />
          <span className={DOC_TREE_NAME_CLASS}>
            {t("knowledgeBases.documents")}
          </span>
        </span>
      ),
      children: buildKnowledgeFileTree(documents).map(toTreeNode),
    };
    return [root];
  }, [documents, t]);

  /** Bases the user can write to, in list order: the places an entry can move to. */
  const moveBases = useMemo(
    () => bases.filter((base) => canManageKnowledgeBase(base, user)),
    [bases, user],
  );

  /** Every writable base with its folders; where `moveTarget` cannot go is greyed out. */
  const moveTree = useMemo(() => {
    if (!moveTarget || !selected) return [];
    return buildKnowledgeMoveTree(
      moveBases,
      { ...moveDocsByBase, [selected.id]: documents },
      moveTarget,
      selected.id,
    );
  }, [documents, moveBases, moveDocsByBase, moveTarget, selected]);

  const moveTreeData = useMemo(() => {
    const iconFor = (node: KnowledgeMoveTreeNode) => {
      const base = node.path
        ? null
        : moveBases.find((row) => row.id === node.kbId);
      return base ? (
        <KnowledgeBaseAvatar
          iconUrl={base.icon_url}
          iconName={base.icon_name}
          size={14}
        />
      ) : (
        <Folder size={13} className={DOC_TREE_FOLDER_ICON_CLASS} aria-hidden />
      );
    };
    const toMoveNode = (node: KnowledgeMoveTreeNode): MoveTreeNode => ({
      key: node.key,
      kbId: node.kbId,
      path: node.path,
      disabled: node.disabled,
      title: (
        <span className={DOC_TREE_NODE_CLASS}>
          {iconFor(node)}
          <span className={DOC_TREE_NAME_CLASS} title={node.name}>
            {node.name}
          </span>
        </span>
      ),
      children: node.children.length
        ? node.children.map(toMoveNode)
        : undefined,
    });
    return moveTree.map(toMoveNode);
  }, [moveBases, moveTree]);

  /** Open the current base fully; other bases show just their name until expanded. */
  const moveExpandedKeys = useMemo(() => {
    const keys: string[] = [];
    const walk = (node: KnowledgeMoveTreeNode) => {
      keys.push(node.key);
      node.children.forEach(walk);
    };
    moveTree.filter((node) => node.kbId === selected?.id).forEach(walk);
    return keys;
  }, [moveTree, selected?.id]);

  return {
    canManageSelected,
    canWriteSelected,
    featureEnabled,
    capabilityHealth: capability?.health ?? null,
    usable,
    supportedDocumentTypes,
    limits,
    ownedBaseCount,
    atBaseLimit,
    fileCount,
    documentCap,
    isAtDocumentLimit,
    documentSearch,
    currentPageKey,
    currentFolderPage,
    currentFolderLoading,
    currentFolderLoadingMore,
    currentFolderHasMore,
    currentBaseCachedFolders,
    folderEntries,
    cardEntries,
    folderCrumbs,
    graphAvailable,
    baseNeedle,
    visibleBases,
    docTreeData,
    moveBases,
    moveTree,
    moveTreeData,
    moveExpandedKeys,
  };
}

export type KnowledgeBasesDerived = ReturnType<typeof useKnowledgeBasesDerived>;
