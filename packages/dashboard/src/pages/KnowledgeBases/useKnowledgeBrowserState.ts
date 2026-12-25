import { useCallback, useEffect, useRef, useState } from "react";
import type {
  KnowledgeCapability,
  KnowledgeDocument,
  KnowledgeDocumentNavigationItem,
} from "@/api/modules/knowledgeBases";
import {
  resolveBrowsingMode,
  type ExcerptCacheEntry,
  type FolderPageState,
  type KnowledgeCapabilityStatus,
  type TreeFolderPageState,
} from "./knowledgeBrowserState";

/**
 * Isolated state and cache refs for v2 paginated knowledge-base browsing
 * (folder pages, lazy tree slices, excerpt cache, and status polling).
 */
export function useKnowledgeBrowserState(
  capability: KnowledgeCapability | null,
) {
  const [capabilityStatus, setCapabilityStatus] =
    useState<KnowledgeCapabilityStatus>("idle");
  const browsingMode = resolveBrowsingMode(capability, capabilityStatus);
  const [documentQuery, setDocumentQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [documentStatus, setDocumentStatus] = useState<
    KnowledgeDocument["status"] | undefined
  >();
  useEffect(() => {
    const query = documentQuery.trim();
    if (!query) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), 300);
    return () => window.clearTimeout(timer);
  }, [documentQuery]);

  const clearDocumentFilters = useCallback(() => {
    setDocumentQuery("");
    setDebouncedQuery("");
    setDocumentStatus(undefined);
  }, []);

  const [folderPages, setFolderPages] = useState<
    Record<string, FolderPageState>
  >({});
  const [treeFolderPages, setTreeFolderPages] = useState<
    Record<string, TreeFolderPageState>
  >({});
  const [excerptsById, setExcerptsById] = useState<Record<string, string>>({});
  const [excerptLoadingIds, setExcerptLoadingIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [visibleRange, setVisibleRange] = useState<{
    startIndex: number;
    endIndex: number;
  }>({ startIndex: 0, endIndex: 11 });
  const [excerptSyncTick, setExcerptSyncTick] = useState(0);
  const [navigationDocs, setNavigationDocs] = useState<
    KnowledgeDocumentNavigationItem[] | null
  >(null);
  const [docTreeHeight, setDocTreeHeight] = useState(320);
  const docTreeScrollRef = useRef<HTMLDivElement>(null);
  const docEpochRef = useRef<Map<string, number>>(new Map());
  const excerptCacheRef = useRef<Map<string, ExcerptCacheEntry>>(new Map());
  const excerptInflightRef = useRef<Set<string>>(new Set());
  const folderAbortRef = useRef<Map<string, AbortController>>(new Map());
  const folderGenRef = useRef<Map<string, number>>(new Map());
  const treeAbortRef = useRef<Map<string, AbortController>>(new Map());
  const treeGenRef = useRef<Map<string, number>>(new Map());
  const folderEntriesRef = useRef<KnowledgeDocument[]>([]);
  const statusPollCursorRef = useRef(0);
  const statusPollFailuresRef = useRef(0);
  const statusPollInflightRef = useRef(false);
  const navigationAbortRef = useRef<AbortController | null>(null);
  const browsingGenRef = useRef(0);

  const getDocEpoch = useCallback(
    (docId: string) => docEpochRef.current.get(docId) ?? 0,
    [],
  );

  const invalidateExcerpts = useCallback((docIds: Iterable<string> | "all") => {
    if (docIds === "all") {
      for (const id of new Set([
        ...excerptCacheRef.current.keys(),
        ...docEpochRef.current.keys(),
        ...folderEntriesRef.current.map((d) => d.id),
      ])) {
        docEpochRef.current.set(id, (docEpochRef.current.get(id) ?? 0) + 1);
      }
      excerptCacheRef.current.clear();
      excerptInflightRef.current.clear();
      setExcerptsById({});
      setExcerptLoadingIds(new Set());
      setExcerptSyncTick((tick) => tick + 1);
      return;
    }
    const ids = [...docIds];
    if (ids.length === 0) return;
    for (const id of ids) {
      docEpochRef.current.set(id, (docEpochRef.current.get(id) ?? 0) + 1);
      excerptCacheRef.current.delete(id);
      excerptInflightRef.current.delete(id);
    }
    setExcerptsById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setExcerptLoadingIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ids) {
        if (next.delete(id)) changed = true;
      }
      return changed ? next : prev;
    });
    setExcerptSyncTick((tick) => tick + 1);
  }, []);

  const resetBrowserCaches = useCallback(() => {
    browsingGenRef.current += 1;
    for (const ctrl of folderAbortRef.current.values()) ctrl.abort();
    folderAbortRef.current.clear();
    folderGenRef.current.clear();
    for (const ctrl of treeAbortRef.current.values()) ctrl.abort();
    treeAbortRef.current.clear();
    treeGenRef.current.clear();
    navigationAbortRef.current?.abort();
    navigationAbortRef.current = null;
    statusPollCursorRef.current = 0;
    statusPollFailuresRef.current = 0;
    statusPollInflightRef.current = false;
    clearDocumentFilters();
    setFolderPages({});
    setTreeFolderPages({});
    setNavigationDocs(null);
    setVisibleRange({ startIndex: 0, endIndex: 11 });
    invalidateExcerpts("all");
  }, [clearDocumentFilters, invalidateExcerpts]);

  return {
    capabilityStatus,
    setCapabilityStatus,
    browsingMode,
    documentQuery,
    setDocumentQuery,
    debouncedQuery,
    documentStatus,
    setDocumentStatus,
    clearDocumentFilters,
    folderPages,
    setFolderPages,
    treeFolderPages,
    setTreeFolderPages,
    excerptsById,
    setExcerptsById,
    excerptLoadingIds,
    setExcerptLoadingIds,
    visibleRange,
    setVisibleRange,
    excerptSyncTick,
    setExcerptSyncTick,
    navigationDocs,
    setNavigationDocs,
    docTreeHeight,
    setDocTreeHeight,
    docTreeScrollRef,
    docEpochRef,
    excerptCacheRef,
    excerptInflightRef,
    folderAbortRef,
    folderGenRef,
    treeAbortRef,
    treeGenRef,
    folderEntriesRef,
    statusPollCursorRef,
    statusPollFailuresRef,
    statusPollInflightRef,
    navigationAbortRef,
    browsingGenRef,
    getDocEpoch,
    invalidateExcerpts,
    resetBrowserCaches,
  };
}
