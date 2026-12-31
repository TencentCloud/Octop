import type {
  ConversationHitItem,
  FileHitItem,
  SearchResponse,
} from "../api/modules/threadSearch";

export interface SearchList<T> {
  items: T[];
  nextCursor: string | null;
  scanPending: boolean;
  truncated: boolean;
  loadedQuery: string | null;
}

export const EMPTY_LIST: SearchList<never> = {
  items: [],
  nextCursor: null,
  scanPending: false,
  truncated: false,
  loadedQuery: null,
};

export function hitKey(item: ConversationHitItem): string {
  return `${item.thread_id}\0${item.anchor_key ?? "title"}\0${item.msg_seq ?? ""}`;
}

function fileKey(item: FileHitItem): string {
  return `${item.producer_agent_id}\0${item.relative_path}\0${item.thread_id}`;
}

export type SearchPage =
  | { scope: "conversations"; list: SearchList<ConversationHitItem> }
  | { scope: "files"; list: SearchList<FileHitItem> };

// Build a page locally. An interrupted scan must never replace the last
// complete list or its cursor, even when it produced some hits.
export function mergePage(
  current: SearchPage,
  response: SearchResponse,
  query: string,
  target: number,
): SearchPage {
  function merge<T>(
    list: SearchList<T>,
    hits: T[],
    key: (hit: T) => string,
  ): SearchList<T> {
    const seen = new Set(list.items.map(key));
    const items = list.items.slice();
    for (const hit of hits) {
      const id = key(hit);
      if (!seen.has(id)) {
        items.push(hit);
        seen.add(id);
      }
    }
    const nextCursor =
      response.next_cursor === list.nextCursor ? null : response.next_cursor;
    return {
      items,
      nextCursor,
      scanPending:
        !!nextCursor && response.scan_pending && items.length < target,
      truncated: response.truncated,
      loadedQuery: query,
    };
  }
  if (current.scope === "files") {
    const hits = response.items.filter(
      (item): item is FileHitItem =>
        "relative_path" in item && "filename" in item,
    );
    return { scope: current.scope, list: merge(current.list, hits, fileKey) };
  }
  const hits = response.items.filter(
    (item): item is ConversationHitItem => "snippet" in item,
  );
  return { scope: current.scope, list: merge(current.list, hits, hitKey) };
}
