import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { VirtuosoHandle } from "react-virtuoso";
import {
  countFindMatches,
  findTextRanges,
  paintFindMatches,
} from "@/utils/domSearchHighlight";
import { conversationFindText } from "../utils/conversationFindText";
import type { MessageGroup } from "../utils/messageGrouping";

export interface FindViewport {
  groups: MessageGroup[];
  wrapperRef: RefObject<HTMLDivElement | null>;
  virtuosoRef: RefObject<VirtuosoHandle | null>;
  stopFollowing: () => void;
}

// Keep a group-relative occurrence as older pages prepend and virtual rows recycle.
interface Selection {
  query: string;
  id: string;
  occurrence: number;
  pending: boolean;
}

// A new page or a streaming update rebuilds the group wrappers. Remember
// measured counts until the query or one of the group's messages changes.
function createCounter(query: string) {
  const counts = new WeakMap<
    MessageGroup["messages"][number],
    { group: MessageGroup; count: number }
  >();
  return (group: MessageGroup, rendered?: number) => {
    const first = group.messages[0];
    const cached = counts.get(first);
    if (
      rendered === undefined &&
      cached &&
      group.messages.length === cached.group.messages.length &&
      group.messages.every((m, i) => cached.group.messages[i] === m)
    )
      return cached.count;
    const count =
      rendered ?? countFindMatches(conversationFindText(group), query);
    counts.set(first, { group, count });
    return count;
  };
}

export function useConversationMatches(
  query: string,
  { groups, wrapperRef, virtuosoRef, stopFollowing }: FindViewport,
  fetchingHistory: boolean,
) {
  const [position, setPosition] = useState({ current: 0, total: 0 });
  const selected = useRef<Selection | null>(null);
  const step = useRef<(direction: 1 | 0 | -1) => void>(() => {});
  const countGroup = useMemo(() => createCounter(query), [query]);

  // A short conversation can switch to Virtuoso while we page back. Reveal
  // the same occurrence once its final prepend has settled, never on scroll.
  const wasFetching = useRef(false);
  useEffect(() => {
    const finished = wasFetching.current && !fetchingHistory;
    wasFetching.current = fetchingHistory;
    if (!finished || !query) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => step.current(0));
    });
    return () => cancelAnimationFrame(frame);
  }, [fetchingHistory, query]);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!query || !wrapper) {
      selected.current = null;
      setPosition((prev) => (prev.total ? { current: 0, total: 0 } : prev));
      return;
    }
    let clear: (() => void) | undefined;
    let frame = 0;
    const update = (direction?: number) => {
      const scroller =
        wrapper.querySelector<HTMLElement>(".messageList") ?? wrapper;
      const viewport = scroller.getBoundingClientRect();
      const mounted = new Map<string, HTMLElement>();
      for (const row of wrapper.querySelectorAll<HTMLElement>(
        "[data-message-id][data-role]",
      )) {
        mounted.set(row.dataset.messageId!, row);
      }
      let total = 0,
        current = -1,
        nearest = Infinity,
        visible = 0;
      const previous = selected.current;
      const ranges: Range[] = [];
      const rows = groups.map((group, index) => {
        const id = group.messages[0].id;
        const row = mounted.get(id);
        const rendered = row && !row.querySelector("[data-markdown-pending]");
        const hits = rendered
          ? Array.from(
              row.querySelectorAll<HTMLElement>("[data-find-content]"),
            ).flatMap((el) => findTextRanges(el, query))
          : undefined;
        const count = countGroup(group, hits?.length);
        const start = total;
        total += count;
        if (
          previous?.query === query &&
          previous.id === id &&
          previous.occurrence < count
        ) {
          current = start + previous.occurrence;
        }
        hits?.forEach((range, i) => {
          ranges.push(range);
          if (previous?.query === query) return;
          const rect = range.getBoundingClientRect?.();
          const distance = rect
            ? Math.abs(
                rect.top + rect.height / 2 - viewport.top - viewport.height / 2,
              )
            : 0;
          if (distance < nearest) {
            nearest = distance;
            visible = start + i;
          }
        });
        return { id, index, start, count, hits };
      });

      const fresh = current < 0;
      if (fresh) current = visible;
      if (total) current = (current + (direction ?? 0) + total) % total;
      const target = rows.find(
        (row) => current >= row.start && current < row.start + row.count,
      );
      const occurrence = target ? current - target.start : 0;
      const match = target?.hits?.[occurrence];
      clear?.();
      clear = paintFindMatches(ranges, match);
      const number = target ? current + 1 : 0;
      setPosition((prev) =>
        prev.current === number && prev.total === total
          ? prev
          : { current: number, total },
      );
      if (!target) {
        selected.current = null;
        return;
      }

      // Repaint as the user scrolls, but move the viewport only on a find action.
      const move = fresh || direction !== undefined;
      if (!move && !previous?.pending) return;
      selected.current = { query, id: target.id, occurrence, pending: !match };
      if (move) stopFollowing();
      if (!match) {
        if (move && !mounted.has(target.id))
          virtuosoRef.current?.scrollToIndex({
            index: target.index,
            align: "center",
          });
        return;
      }
      const rect = match.getBoundingClientRect?.();
      if (rect && rect.height > 0) {
        scroller.scrollTop +=
          rect.top + rect.height / 2 - viewport.top - viewport.height / 2;
      }
    };

    step.current = update;
    update();
    const observer = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    });
    observer.observe(wrapper, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: ["data-message-id", "data-markdown-pending"],
    });
    return () => {
      step.current = () => {};
      observer.disconnect();
      cancelAnimationFrame(frame);
      clear?.();
    };
  }, [query, groups, wrapperRef, virtuosoRef, stopFollowing, countGroup]);
  return {
    ...position,
    onStep: (direction: 1 | -1) => step.current(direction),
  };
}
