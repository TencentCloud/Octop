import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Modal, Spin, Tree } from "antd";
import type { TreeDataNode } from "antd";
import { Folder } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeDocument,
} from "../../api/modules/knowledgeBases";
import { apiErrorMessage } from "../../utils/apiError";
import {
  isAbortError,
  isCursorInvalidApiError,
  isForbiddenApiError,
  KB_PAGE_SIZE,
  mergePageItems,
  type KnowledgeBrowsingMode,
} from "./knowledgeBrowserState";
import {
  buildKnowledgeFileTree,
  canMoveKnowledgeEntryTo,
  knowledgeBasename,
  knowledgeDocumentPath,
  knowledgeMoveKey,
  type KnowledgeFileTreeNode,
} from "./knowledgeFolder";
import { KnowledgeBaseAvatar } from "./knowledgeIcons";

const DOC_TREE_NODE_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-1.5";
const DOC_TREE_FOLDER_ICON_CLASS = "shrink-0 text-[#d97706]";
const DOC_TREE_NAME_CLASS = "overflow-hidden text-ellipsis whitespace-nowrap";
const TREE_LOAD_MORE_BTN_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 text-xs text-primary hover:not-disabled:underline disabled:cursor-not-allowed disabled:opacity-60";

export interface MoveFolderSlice {
  folders: KnowledgeDocument[];
  hasMore: boolean;
  nextAfterId: string | null;
  loaded: boolean;
  loadingMore?: boolean;
}

type MoveTreeNode = TreeDataNode & {
  kbId: string;
  path: string;
  isLoadMore?: boolean;
};

export interface KnowledgeMoveModalProps {
  open: boolean;
  target: KnowledgeDocument | null;
  currentBase: KnowledgeBase | null;
  moveBases: KnowledgeBase[];
  browsingMode: KnowledgeBrowsingMode;
  currentBaseCachedFolders: Record<
    string,
    {
      folders: KnowledgeDocument[];
      hasMore: boolean;
      nextAfterId: string | null;
    }
  >;
  currentBaseLegacyDocs: KnowledgeDocument[];
  moving: boolean;
  onCancel: () => void;
  onConfirm: (destination: { kbId: string; path: string }) => void;
  onForbidden?: (kbId: string) => void;
}

function moveFolderCacheKey(kbId: string, folder: string): string {
  return `${kbId}\u0000${folder}`;
}

function moveLoadMoreKey(kbId: string, folder: string): string {
  return `__move_load_more__:${kbId}:${folder}`;
}

export function KnowledgeMoveModal({
  open,
  target,
  currentBase,
  moveBases,
  browsingMode,
  currentBaseCachedFolders,
  currentBaseLegacyDocs,
  moving,
  onCancel,
  onConfirm,
  onForbidden,
}: KnowledgeMoveModalProps) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const tRef = useRef(t);
  tRef.current = t;
  const messageRef = useRef(message);
  messageRef.current = message;
  const [destination, setDestination] = useState<{
    kbId: string;
    path: string;
  } | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [foldersByKey, setFoldersByKey] = useState<
    Record<string, MoveFolderSlice>
  >({});
  const [legacyDocsByBase, setLegacyDocsByBase] = useState<
    Record<string, KnowledgeDocument[]>
  >({});
  const [legacyLoadingBases, setLegacyLoadingBases] = useState<
    Record<string, boolean>
  >({});

  const generationRef = useRef(0);
  const controllersRef = useRef(new Set<AbortController>());
  const inflightRef = useRef(new Map<string, Promise<void>>());
  const foldersByKeyRef = useRef(foldersByKey);
  foldersByKeyRef.current = foldersByKey;
  const legacyDocsByBaseRef = useRef(legacyDocsByBase);
  legacyDocsByBaseRef.current = legacyDocsByBase;

  const abortAll = useCallback(() => {
    generationRef.current += 1;
    for (const controller of controllersRef.current) {
      controller.abort();
    }
    controllersRef.current.clear();
    inflightRef.current.clear();
  }, []);

  const loadMoveFolderPage = useCallback(
    async (
      kbId: string,
      folder: string,
      options?: { afterId?: string | null; cursorRetried?: boolean },
    ) => {
      if (browsingMode !== "v2") return;
      const cacheKey = moveFolderCacheKey(kbId, folder);
      const afterId = options?.afterId ?? null;
      const dedupeKey = `${cacheKey}\u0000${afterId ?? ""}`;
      const existing = inflightRef.current.get(dedupeKey);
      if (existing) return existing;

      const gen = generationRef.current;
      const controller = new AbortController();
      controllersRef.current.add(controller);

      if (afterId) {
        setFoldersByKey((prev) => {
          const slice = prev[cacheKey];
          if (!slice) return prev;
          return { ...prev, [cacheKey]: { ...slice, loadingMore: true } };
        });
      }

      const task = (async () => {
        try {
          const rows = await knowledgeBasesApi.listDocuments(kbId, folder, {
            limit: KB_PAGE_SIZE,
            afterId: afterId ?? undefined,
            kind: "folders",
            includeExcerpt: false,
            signal: controller.signal,
          });
          if (generationRef.current !== gen) return;
          const folderRows = rows.filter((row) => row.is_dir);
          const hasMore = rows.length === KB_PAGE_SIZE;
          const nextAfterId =
            hasMore && rows.length > 0 ? rows[rows.length - 1].id : null;
          setFoldersByKey((prev) => {
            const current = prev[cacheKey];
            const merged =
              afterId && current
                ? mergePageItems(current.folders, folderRows)
                : folderRows;
            return {
              ...prev,
              [cacheKey]: {
                folders: merged,
                hasMore,
                nextAfterId,
                loaded: true,
                loadingMore: false,
              },
            };
          });
        } catch (error) {
          if (isAbortError(error) || generationRef.current !== gen) return;
          if (
            afterId &&
            isCursorInvalidApiError(error) &&
            !options?.cursorRetried
          ) {
            setFoldersByKey((prev) => ({
              ...prev,
              [cacheKey]: {
                folders: [],
                hasMore: false,
                nextAfterId: null,
                loaded: false,
                loadingMore: false,
              },
            }));
            await loadMoveFolderPage(kbId, folder, {
              afterId: null,
              cursorRetried: true,
            });
            return;
          }
          if (afterId) {
            setFoldersByKey((prev) => {
              const slice = prev[cacheKey];
              if (!slice) return prev;
              return { ...prev, [cacheKey]: { ...slice, loadingMore: false } };
            });
          }
          if (isForbiddenApiError(error)) {
            onForbidden?.(kbId);
          }
          messageRef.current.error(
            apiErrorMessage(
              error,
              tRef.current("knowledgeBases.loadFailed"),
              tRef.current,
            ),
          );
        } finally {
          controllersRef.current.delete(controller);
          inflightRef.current.delete(dedupeKey);
        }
      })();

      inflightRef.current.set(dedupeKey, task);
      return task;
    },
    [browsingMode, onForbidden],
  );

  const loadLegacyBaseDocs = useCallback(
    async (kbId: string) => {
      if (browsingMode !== "legacy") return;
      if (kbId in legacyDocsByBaseRef.current) return;
      const dedupeKey = `legacy:${kbId}`;
      const existing = inflightRef.current.get(dedupeKey);
      if (existing) return existing;

      const gen = generationRef.current;
      const controller = new AbortController();
      controllersRef.current.add(controller);
      setLegacyLoadingBases((prev) => ({ ...prev, [kbId]: true }));

      const task = (async () => {
        try {
          const rows = await knowledgeBasesApi.listDocuments(kbId, undefined, {
            signal: controller.signal,
          });
          if (generationRef.current !== gen) return;
          setLegacyDocsByBase((prev) => ({ ...prev, [kbId]: rows }));
        } catch (error) {
          if (isAbortError(error) || generationRef.current !== gen) return;
          if (isForbiddenApiError(error)) {
            onForbidden?.(kbId);
          }
          messageRef.current.error(
            apiErrorMessage(
              error,
              tRef.current("knowledgeBases.loadFailed"),
              tRef.current,
            ),
          );
        } finally {
          controllersRef.current.delete(controller);
          inflightRef.current.delete(dedupeKey);
          if (generationRef.current === gen) {
            setLegacyLoadingBases((prev) => ({ ...prev, [kbId]: false }));
          }
        }
      })();

      inflightRef.current.set(dedupeKey, task);
      return task;
    },
    [browsingMode, onForbidden],
  );

  useEffect(() => {
    abortAll();
    if (!open || !target || !currentBase) {
      setDestination(null);
      setExpandedKeys([]);
      setFoldersByKey({});
      setLegacyDocsByBase({});
      setLegacyLoadingBases({});
      return;
    }

    setDestination(null);
    if (browsingMode === "v2") {
      const seeded: Record<string, MoveFolderSlice> = {};
      for (const [folder, entry] of Object.entries(currentBaseCachedFolders)) {
        seeded[moveFolderCacheKey(currentBase.id, folder)] = {
          folders: entry.folders,
          hasMore: entry.hasMore,
          nextAfterId: entry.nextAfterId,
          loaded: true,
        };
      }
      setFoldersByKey(seeded);
      const currentBaseWritable = moveBases.some(
        (base) => base.id === currentBase.id,
      );
      if (currentBaseWritable) {
        const rootKey = knowledgeMoveKey(currentBase.id, "");
        setExpandedKeys([rootKey]);
        if (!seeded[moveFolderCacheKey(currentBase.id, "")]) {
          void loadMoveFolderPage(currentBase.id, "");
        }
      } else {
        setExpandedKeys([]);
      }
    } else if (browsingMode === "legacy") {
      setLegacyDocsByBase({ [currentBase.id]: currentBaseLegacyDocs });
      const currentBaseWritable = moveBases.some(
        (base) => base.id === currentBase.id,
      );
      setExpandedKeys(
        currentBaseWritable ? [knowledgeMoveKey(currentBase.id, "")] : [],
      );
    }
    return () => abortAll();
    // Only re-seed when modal opens/closes or target/base changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.id, currentBase?.id, browsingMode]);

  const isTargetForbiddenBranch = useCallback(
    (kbId: string, folderPath: string) => {
      if (
        !target ||
        !currentBase ||
        kbId !== currentBase.id ||
        !target.is_dir
      ) {
        return false;
      }
      const targetPath = knowledgeDocumentPath(target);
      if (!targetPath) return false;
      return (
        folderPath === targetPath || folderPath.startsWith(`${targetPath}/`)
      );
    },
    [currentBase, target],
  );

  const treeData = useMemo<MoveTreeNode[]>(() => {
    if (!target || !currentBase) return [];

    if (browsingMode === "legacy") {
      const toLegacyNode = (
        baseId: string,
        sameBase: boolean,
        node: KnowledgeFileTreeNode,
      ): MoveTreeNode => {
        const disabled =
          sameBase && !canMoveKnowledgeEntryTo(target, node.path);
        const forbiddenBranch = isTargetForbiddenBranch(baseId, node.path);
        return {
          key: knowledgeMoveKey(baseId, node.path),
          kbId: baseId,
          path: node.path,
          disabled,
          isLeaf: forbiddenBranch || !node.children?.length,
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
          children:
            forbiddenBranch || !node.children?.length
              ? undefined
              : node.children.map((child) =>
                  toLegacyNode(baseId, sameBase, child),
                ),
        };
      };

      return moveBases.map((base) => {
        const sameBase = base.id === currentBase.id;
        const loadedDocs = legacyDocsByBase[base.id];
        const children = loadedDocs
          ? buildKnowledgeFileTree(loadedDocs).map((node) =>
              toLegacyNode(base.id, sameBase, node),
            )
          : undefined;
        return {
          key: knowledgeMoveKey(base.id, ""),
          kbId: base.id,
          path: "",
          disabled: sameBase && !canMoveKnowledgeEntryTo(target, ""),
          isLeaf:
            loadedDocs !== undefined && (!children || children.length === 0),
          title: (
            <span className={DOC_TREE_NODE_CLASS}>
              <KnowledgeBaseAvatar
                iconUrl={base.icon_url}
                iconName={base.icon_name}
                size={14}
              />
              <span className={DOC_TREE_NAME_CLASS} title={base.name}>
                {base.name}
              </span>
              {legacyLoadingBases[base.id] ? <Spin size="small" /> : null}
            </span>
          ),
          children,
        };
      });
    }

    const buildChildren = (
      kbId: string,
      parentFolder: string,
      sameBase: boolean,
    ): MoveTreeNode[] | undefined => {
      const slice = foldersByKey[moveFolderCacheKey(kbId, parentFolder)];
      if (!slice?.loaded) return undefined;
      const nodes: MoveTreeNode[] = slice.folders.map((folderDoc) => {
        const path = folderDoc.path || folderDoc.filename;
        const name = knowledgeBasename(path);
        const disabled = sameBase && !canMoveKnowledgeEntryTo(target, path);
        const forbiddenBranch = isTargetForbiddenBranch(kbId, path);
        const childSlice = foldersByKey[moveFolderCacheKey(kbId, path)];
        const children = forbiddenBranch
          ? undefined
          : buildChildren(kbId, path, sameBase);
        const isLeaf = forbiddenBranch
          ? true
          : Boolean(
              childSlice?.loaded &&
                childSlice.folders.length === 0 &&
                !childSlice.hasMore,
            );
        return {
          key: knowledgeMoveKey(kbId, path),
          kbId,
          path,
          disabled,
          isLeaf,
          title: (
            <span className={DOC_TREE_NODE_CLASS}>
              <Folder
                size={13}
                className={DOC_TREE_FOLDER_ICON_CLASS}
                aria-hidden
              />
              <span className={DOC_TREE_NAME_CLASS} title={name}>
                {name}
              </span>
            </span>
          ),
          children,
        };
      });

      if (slice.hasMore && slice.nextAfterId) {
        const afterId = slice.nextAfterId;
        nodes.push({
          key: moveLoadMoreKey(kbId, parentFolder),
          kbId,
          path: parentFolder,
          isLeaf: true,
          selectable: false,
          isLoadMore: true,
          title: (
            <button
              type="button"
              className={TREE_LOAD_MORE_BTN_CLASS}
              disabled={Boolean(slice.loadingMore)}
              onClick={(event) => {
                event.stopPropagation();
                void loadMoveFolderPage(kbId, parentFolder, { afterId });
              }}
            >
              {slice.loadingMore
                ? t("knowledgeBases.loadingMore")
                : t("knowledgeBases.loadMore")}
            </button>
          ),
        });
      }

      return nodes;
    };

    return moveBases.map((base) => {
      const sameBase = base.id === currentBase.id;
      const rootSlice = foldersByKey[moveFolderCacheKey(base.id, "")];
      const children = buildChildren(base.id, "", sameBase);
      const isLeaf = Boolean(
        rootSlice?.loaded &&
          rootSlice.folders.length === 0 &&
          !rootSlice.hasMore,
      );
      return {
        key: knowledgeMoveKey(base.id, ""),
        kbId: base.id,
        path: "",
        disabled: sameBase && !canMoveKnowledgeEntryTo(target, ""),
        isLeaf,
        title: (
          <span className={DOC_TREE_NODE_CLASS}>
            <KnowledgeBaseAvatar
              iconUrl={base.icon_url}
              iconName={base.icon_name}
              size={14}
            />
            <span className={DOC_TREE_NAME_CLASS} title={base.name}>
              {base.name}
            </span>
          </span>
        ),
        children,
      };
    });
  }, [
    browsingMode,
    currentBase,
    foldersByKey,
    isTargetForbiddenBranch,
    legacyDocsByBase,
    legacyLoadingBases,
    loadMoveFolderPage,
    moveBases,
    t,
    target,
  ]);

  const canConfirm = useMemo(() => {
    if (!target || !currentBase || !destination) return false;
    if (!moveBases.some((base) => base.id === destination.kbId)) return false;
    if (
      destination.kbId === currentBase.id &&
      !canMoveKnowledgeEntryTo(target, destination.path)
    ) {
      return false;
    }
    return true;
  }, [currentBase, destination, moveBases, target]);

  return (
    <Modal
      title={t("knowledgeBases.moveTitle", {
        name: target ? knowledgeBasename(target.path || target.filename) : "",
      })}
      open={open}
      onCancel={onCancel}
      onOk={() => {
        if (!canConfirm || !destination) return;
        onConfirm(destination);
      }}
      okText={t("knowledgeBases.moveConfirm")}
      okButtonProps={{ disabled: !canConfirm }}
      confirmLoading={moving}
      cancelText={t("common.cancel")}
      destroyOnHidden
    >
      <p className="m-0 mb-2 text-[13px] text-muted-foreground">
        {t("knowledgeBases.moveHint")}
      </p>
      <div className="max-h-[360px] overflow-auto rounded-lg border border-border p-1.5">
        <Tree
          blockNode
          height={320}
          expandedKeys={expandedKeys}
          onExpand={(keys) => setExpandedKeys(keys.map(String))}
          loadData={(rawNode) => {
            const node = rawNode as unknown as MoveTreeNode;
            if (node.isLoadMore) return Promise.resolve();
            if (isTargetForbiddenBranch(node.kbId, node.path)) {
              return Promise.resolve();
            }
            if (browsingMode === "legacy") {
              return loadLegacyBaseDocs(node.kbId).then(
                () => undefined,
                () => undefined,
              );
            }
            const cacheKey = moveFolderCacheKey(node.kbId, node.path);
            if (foldersByKeyRef.current[cacheKey]?.loaded) {
              return Promise.resolve();
            }
            return loadMoveFolderPage(node.kbId, node.path).then(
              () => undefined,
              () => undefined,
            );
          }}
          treeData={treeData}
          selectedKeys={
            destination === null
              ? []
              : [knowledgeMoveKey(destination.kbId, destination.path)]
          }
          onSelect={(_keys, info) => {
            const node = info.node as unknown as MoveTreeNode;
            if (node.isLoadMore || node.disabled) return;
            setDestination(
              info.selected ? { kbId: node.kbId, path: node.path } : null,
            );
          }}
        />
      </div>
    </Modal>
  );
}
