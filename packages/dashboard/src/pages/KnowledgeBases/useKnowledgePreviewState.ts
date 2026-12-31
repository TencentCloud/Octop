import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InputRef } from "@octop/ui";
import type { KnowledgeDocumentChunks } from "@/api/modules/knowledgeBases";
import { type DocKind } from "@/utils/docKind";
import { stripFrontmatter } from "@/utils/markdown";
import {
  extractMarkdownOutline,
  stripMdInlineMarks,
  type MdOutlineItem,
} from "./mdOutline";
import { MD_FIND_FLASH_CLASSES } from "./knowledgeBasesShared";

type MdFindHit = { node: Text; start: number };

export function useKnowledgePreviewState() {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFilename, setPreviewFilename] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [previewKind, setPreviewKind] = useState<DocKind | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [previewHasOriginal, setPreviewHasOriginal] = useState(false);
  const [previewAsMarkdown, setPreviewAsMarkdown] = useState(false);
  const [previewMode, setPreviewMode] = useState<"file" | "chunks">("file");
  const [previewFileAvailable, setPreviewFileAvailable] = useState(true);
  const [chunkData, setChunkData] = useState<KnowledgeDocumentChunks | null>(
    null,
  );
  const [chunkLoading, setChunkLoading] = useState(false);
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [previewMaximized, setPreviewMaximized] = useState(false);
  const [mdOutlineOpen, setMdOutlineOpen] = useState(true);
  const [mdActiveOutlineIndex, setMdActiveOutlineIndex] = useState(0);
  const [mdFindOpen, setMdFindOpen] = useState(false);
  const [mdFindQuery, setMdFindQuery] = useState("");
  const [mdFindIndex, setMdFindIndex] = useState(0);
  const [mdFindHitCount, setMdFindHitCount] = useState(0);
  const mdBodyRef = useRef<HTMLDivElement | null>(null);
  const mdFindInputRef = useRef<InputRef | null>(null);
  const mdFindHitsRef = useRef<MdFindHit[]>([]);
  const previewTextAbortRef = useRef<AbortController | null>(null);
  const chunkRequestRef = useRef(0);
  const isRichPreview = Boolean(previewKind || previewAsMarkdown);

  const mdOutlineItems = useMemo(
    () =>
      previewAsMarkdown && previewText.trim()
        ? extractMarkdownOutline(stripFrontmatter(previewText))
        : [],
    [previewAsMarkdown, previewText],
  );

  const collectMdFindHits = useCallback((host: HTMLElement, q: string) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [] as MdFindHit[];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    const hits: MdFindHit[] = [];
    let node = walker.nextNode();
    while (node) {
      const text = node.textContent ?? "";
      const lower = text.toLowerCase();
      let from = 0;
      while (from < lower.length) {
        const at = lower.indexOf(needle, from);
        if (at < 0) break;
        hits.push({ node: node as Text, start: at });
        from = at + Math.max(1, needle.length);
      }
      node = walker.nextNode();
    }
    return hits;
  }, []);

  useEffect(() => {
    if (!mdFindOpen || !previewAsMarkdown || previewLoading) {
      mdFindHitsRef.current = [];
      setMdFindHitCount(0);
      return;
    }
    const q = mdFindQuery.trim();
    if (!q) {
      mdFindHitsRef.current = [];
      setMdFindHitCount(0);
      setMdFindIndex(0);
      return;
    }
    let cancelled = false;
    const sync = () => {
      if (cancelled) return;
      const host = mdBodyRef.current;
      if (!host) {
        mdFindHitsRef.current = [];
        setMdFindHitCount(0);
        return;
      }
      const hits = collectMdFindHits(host, q);
      mdFindHitsRef.current = hits;
      setMdFindHitCount(hits.length);
      setMdFindIndex((prev) =>
        hits.length === 0 ? 0 : Math.min(prev, hits.length - 1),
      );
    };
    const raf = window.requestAnimationFrame(sync);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [
    mdFindOpen,
    mdFindQuery,
    previewAsMarkdown,
    previewText,
    previewLoading,
    collectMdFindHits,
  ]);

  const scrollToMdHeading = useCallback((item: MdOutlineItem) => {
    const host = mdBodyRef.current;
    if (!host) return;
    const headings = Array.from(host.querySelectorAll("h1,h2,h3,h4,h5,h6")).map(
      (heading) => ({
        el: heading,
        text: stripMdInlineMarks(heading.textContent ?? ""),
      }),
    );
    const byOccurrence = headings.filter((h) => h.text === item.title);
    const target =
      byOccurrence[item.occurrence] ??
      byOccurrence[0] ??
      headings.find((h) => h.text.startsWith(item.title.slice(0, 8)));
    target?.el.scrollIntoView({ behavior: "auto", block: "start" });
  }, []);

  const jumpMdFind = useCallback(
    (direction: 1 | -1) => {
      const host = mdBodyRef.current;
      const q = mdFindQuery.trim();
      if (!host || !q) return;
      const hits = collectMdFindHits(host, q);
      mdFindHitsRef.current = hits;
      setMdFindHitCount(hits.length);
      if (hits.length === 0) {
        setMdFindIndex(0);
        return;
      }
      const next =
        (((mdFindIndex + direction) % hits.length) + hits.length) % hits.length;
      setMdFindIndex(next);
      const hit = hits[next];
      const el = hit.node.parentElement;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const textLen = (hit.node.textContent ?? "").length;
      const end = Math.min(hit.start + q.length, textLen);
      const selection = window.getSelection();
      try {
        const range = document.createRange();
        range.setStart(hit.node, hit.start);
        range.setEnd(hit.node, end);
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } catch {
        /* ignore selection failures in odd text nodes */
      }
      el.classList.add(...MD_FIND_FLASH_CLASSES);
      window.setTimeout(
        () => el.classList.remove(...MD_FIND_FLASH_CLASSES),
        900,
      );
    },
    [mdFindIndex, mdFindQuery, collectMdFindHits],
  );

  const closePreview = useCallback(() => {
    previewTextAbortRef.current?.abort();
    previewTextAbortRef.current = null;
    setPreviewOpen(false);
    setPreviewKind(null);
    setPreviewDocId(null);
    setPreviewHasOriginal(false);
    setPreviewAsMarkdown(false);
    setPreviewMode("file");
    setPreviewFileAvailable(true);
    chunkRequestRef.current += 1;
    setChunkData(null);
    setChunkLoading(false);
    setChunkError(null);
    setPreviewMaximized(false);
    setMdOutlineOpen(true);
    setMdFindOpen(false);
    setMdFindQuery("");
    setMdFindIndex(0);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, []);

  const requestClosePreview = useCallback(() => {
    if (previewMaximized && !document.fullscreenElement) {
      setPreviewMaximized(false);
      return;
    }
    closePreview();
  }, [closePreview, previewMaximized]);

  const togglePreviewFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (previewMaximized) {
      setPreviewMaximized(false);
      return;
    }
    const fsEl = (document.querySelector<HTMLElement>(
      "[data-preview-fullscreen-root]",
    ) ?? document.querySelector<HTMLElement>(".octop-modal-content")) as
      | (HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        })
      | null;
    const request =
      fsEl?.requestFullscreen?.bind(fsEl) ?? fsEl?.webkitRequestFullscreen;
    if (!fsEl || !request) {
      setPreviewMaximized(true);
      return;
    }
    void Promise.resolve(request.call(fsEl)).then(
      () => {},
      () => setPreviewMaximized(true),
    );
  }, [previewMaximized]);

  useEffect(() => {
    if (!previewOpen) return;
    const sync = () => setPreviewMaximized(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [previewOpen]);

  useEffect(() => {
    if (!previewOpen || !previewAsMarkdown) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "f"
      ) {
        return;
      }
      event.preventDefault();
      setMdFindOpen(true);
      window.setTimeout(() => mdFindInputRef.current?.focus(), 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen, previewAsMarkdown]);

  return {
    previewOpen,
    setPreviewOpen,
    previewLoading,
    setPreviewLoading,
    previewFilename,
    setPreviewFilename,
    previewText,
    setPreviewText,
    previewKind,
    setPreviewKind,
    previewDocId,
    setPreviewDocId,
    previewHasOriginal,
    setPreviewHasOriginal,
    previewAsMarkdown,
    setPreviewAsMarkdown,
    previewMode,
    setPreviewMode,
    previewFileAvailable,
    setPreviewFileAvailable,
    chunkData,
    setChunkData,
    chunkLoading,
    setChunkLoading,
    chunkError,
    setChunkError,
    previewMaximized,
    setPreviewMaximized,
    mdOutlineOpen,
    setMdOutlineOpen,
    mdActiveOutlineIndex,
    setMdActiveOutlineIndex,
    mdFindOpen,
    setMdFindOpen,
    mdFindQuery,
    setMdFindQuery,
    mdFindIndex,
    setMdFindIndex,
    mdFindHitCount,
    setMdFindHitCount,
    mdBodyRef,
    mdFindInputRef,
    mdFindHitsRef,
    previewTextAbortRef,
    chunkRequestRef,
    isRichPreview,
    mdOutlineItems,
    collectMdFindHits,
    scrollToMdHeading,
    jumpMdFind,
    closePreview,
    requestClosePreview,
    togglePreviewFullscreen,
  };
}
