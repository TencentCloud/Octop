import { useEffect, useRef, type RefObject } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { VirtuosoHandle } from "react-virtuoso";
import { isGlobalSearchOpen } from "@/components/GlobalSearch/globalSearchSession";
import { applyDomSearchHighlights } from "@/utils/domSearchHighlight";
import type { ChatMessage } from "../hooks/useChat";

export function useSearchAnchorHighlight({
  messages,
  targetGroupIndex,
  targetAnchorKey,
  query,
  stableSessionKey,
  useVirtual,
  wrapperRef,
  scrollerRef,
  containerRef,
  virtuosoRef,
  armProgrammaticGuard,
  onDismissHighlight,
}: {
  messages: ChatMessage[];
  targetGroupIndex: number;
  targetAnchorKey?: string | null;
  query?: string;
  stableSessionKey: string;
  useVirtual: boolean;
  wrapperRef: RefObject<HTMLDivElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  virtuosoRef: RefObject<VirtuosoHandle | null>;
  armProgrammaticGuard: (ms?: number) => void;
  onDismissHighlight?: () => void;
}) {
  const locatedAnchorRef = useRef<{ key: string; matched: boolean } | null>(
    null,
  );
  const dismissHighlight =
    targetAnchorKey || query ? onDismissHighlight : undefined;
  const handleMessageClick = dismissHighlight
    ? () => {
        if (!window.getSelection()?.toString()) dismissHighlight();
      }
    : undefined;

  useEffect(() => {
    if (!dismissHighlight) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        isGlobalSearchOpen()
      ) {
        return;
      }
      const dialogs = document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], .ant-modal-wrap',
      );
      for (const dialog of dialogs) {
        if (
          dialog.checkVisibility?.({ checkVisibilityCSS: true }) ??
          !dialog.closest(
            '[hidden], [style*="display: none"], [style*="display:none"]',
          )
        ) {
          return;
        }
      }
      dismissHighlight();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissHighlight]);

  useEffect(() => {
    if (!targetAnchorKey) {
      locatedAnchorRef.current = null;
      return;
    }
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const key = JSON.stringify([stableSessionKey, targetAnchorKey, query]);
    if (targetGroupIndex < 0) return;
    if (useVirtual && locatedAnchorRef.current?.key !== key) {
      virtuosoRef.current?.scrollToIndex({
        index: targetGroupIndex,
        align: "center",
      });
    }

    let frame: number | undefined;
    let target: HTMLElement | null = null;
    let cleanup: (() => void) | undefined;
    const locate = (changes: MutationRecord[] = []) => {
      const node = wrapper.querySelector<HTMLElement>(
        '[data-search-anchor="true"]',
      );
      if (
        target === node &&
        !changes.some((change) => node?.contains(change.target))
      ) {
        return;
      }
      cleanup?.();
      if (frame !== undefined) cancelAnimationFrame(frame);
      target = node;
      if (!node) return;

      // The plain-text Suspense placeholder has different line wrapping.
      if (query && node.querySelector("[data-markdown-pending]")) return;
      const result = query ? applyDomSearchHighlights(node, query) : null;
      cleanup = result?.cleanup;
      const previous = locatedAnchorRef.current;
      if (previous?.key === key && previous.matched) return;
      const center = (framesLeft: number) => {
        // Virtuoso positions the initial row after four animation frames.
        // Let it finish before centering the narrower text range.
        if (framesLeft > 4) {
          frame = requestAnimationFrame(() => center(framesLeft - 1));
          return;
        }
        const scroller = useVirtual
          ? scrollerRef.current
          : containerRef.current;
        const rect = result?.firstRange?.getBoundingClientRect?.();
        if (scroller && rect && rect.height > 0) {
          const viewport = scroller.getBoundingClientRect();
          const delta =
            rect.top + rect.height / 2 - viewport.top - viewport.height / 2;
          if (Math.abs(delta) > 1) {
            armProgrammaticGuard();
            scroller.scrollTop += delta;
          }
          // Recycling rows above the match may shift its measured position.
          if (framesLeft > 0 && Math.abs(delta) > 1) {
            frame = requestAnimationFrame(() => center(framesLeft - 1));
          } else {
            locatedAnchorRef.current = { key, matched: true };
          }
        } else if (previous?.key !== key) {
          node.scrollIntoView?.({ block: "center" });
          locatedAnchorRef.current = { key, matched: false };
        }
      };
      center(useVirtual ? 8 : 0);
    };
    locate();
    // Virtuoso can reuse a row and set its anchor after the parent effect.
    // Markdown can also finish rendering after the bubble itself.
    const observer = new MutationObserver(locate);
    observer.observe(wrapper, {
      attributeFilter: ["data-search-anchor"],
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      cleanup?.();
    };
  }, [
    messages,
    targetGroupIndex,
    targetAnchorKey,
    query,
    stableSessionKey,
    useVirtual,
    wrapperRef,
    scrollerRef,
    containerRef,
    virtuosoRef,
    armProgrammaticGuard,
  ]);

  return { dismissHighlight, handleMessageClick };
}

export function SearchAnchorBanners({
  anchorStale,
  anchorNotice,
  hasMessages,
  targetAnchorKey,
  query,
  onBackToSearch,
  onBackToLatest,
  dismissHighlight,
}: {
  anchorStale?: boolean;
  anchorNotice?: "stale" | "empty" | "generation" | null;
  hasMessages: boolean;
  targetAnchorKey?: string | null;
  query?: string;
  onBackToSearch?: () => void;
  onBackToLatest?: () => void;
  dismissHighlight?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(anchorStale || anchorNotice === "stale") && hasMessages ? (
        <div
          className="flex items-center justify-center gap-2 py-2 text-[12px] text-muted-foreground"
          role="status"
        >
          {t(
            "chat.globalSearch.anchorStale",
            "这条命中已过期，已定位到附近消息。",
          )}
        </div>
      ) : null}
      {anchorNotice === "empty" ? (
        <div
          className="flex items-center justify-center gap-2 py-2 text-[12px] text-muted-foreground"
          role="status"
        >
          {t(
            "chat.globalSearch.anchorEmpty",
            "没有找到这条命中附近的消息，已回到最新记录。",
          )}
        </div>
      ) : null}
      {anchorNotice === "generation" ? (
        <div
          className="flex items-center justify-center gap-2 py-2 text-[12px] text-muted-foreground"
          role="status"
        >
          {t(
            "chat.globalSearch.anchorGeneration",
            "会话记录已更新，已停止拼接旧窗口并回到最新记录。",
          )}
        </div>
      ) : null}
      {onBackToSearch ||
      onBackToLatest ||
      dismissHighlight ||
      (targetAnchorKey && query) ? (
        <div className="search-anchor-banner flex items-center justify-center gap-2 text-[12px] text-muted-foreground">
          {targetAnchorKey && query ? (
            <span className="search-anchor-query" title={query}>
              {t("chat.globalSearch.jumpedTo", "定位到「{{query}}」", {
                query,
              })}
            </span>
          ) : null}
          {onBackToSearch ? (
            <button type="button" onClick={onBackToSearch}>
              {t("chat.globalSearch.backToSearch", "回到搜索")}
            </button>
          ) : null}
          {onBackToLatest ? (
            <button type="button" onClick={onBackToLatest}>
              {t("chat.globalSearch.backToLatest", "回到最新消息")}
            </button>
          ) : null}
          {dismissHighlight ? (
            <button
              type="button"
              className="search-anchor-close-btn"
              aria-label={t("chat.globalSearch.clearHighlight", "清除高亮")}
              title={t("chat.globalSearch.clearHighlight", "清除高亮")}
              onClick={dismissHighlight}
            >
              <X size={14} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
