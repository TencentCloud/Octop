const HIGHLIGHT_NAME = "octop-search-hit";
const graphemes =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase();
}

// Range offsets use the original UTF-16 string. A normalized grapheme may
// expand (ﬃ → ffi) or contract (e + combining acute → é).
function sourceOffsets(text: string) {
  const offsets: { start: number; end: number }[] = [];
  const parts = graphemes ? graphemes.segment(text) : text;
  let start = 0;
  for (const part of parts) {
    const segment = typeof part === "string" ? part : part.segment;
    const end = start + segment.length;
    const length = normalize(segment).length;
    for (let i = 0; i < length; i++) offsets.push({ start, end });
    start = end;
  }
  return offsets;
}

export function applyDomSearchHighlights(root: HTMLElement, query: string) {
  const phrase = normalize(query).trim();
  const terms = [...new Set([phrase, ...phrase.split(/\s+/)])];
  const ranges: Range[] = [];
  if (phrase) {
    const pattern = terms
      .sort((a, b) => b.length - a.length)
      .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    const matches = new RegExp(pattern, "gu");
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('script, style, [aria-hidden="true"]'))
        continue;
      const text = node.nodeValue ?? "";
      const normalized = normalize(text);
      const needsOffsets =
        normalized.length !== text.length || text.normalize("NFKC") !== text;
      let offsets;
      let previousEnd = 0;
      for (const match of normalized.matchAll(matches)) {
        if (needsOffsets) {
          offsets ??= sourceOffsets(text);
        }
        const from = match.index;
        const to = from + match[0].length;
        const start = offsets?.[from]?.start ?? from;
        const end = offsets?.[to - 1]?.end ?? to;
        if (start < previousEnd) continue;
        const range = doc.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        ranges.push(range);
        previousEnd = end;
      }
    }
  }

  root.dataset.searchHighlightCount = String(ranges.length);
  let highlight: Highlight | undefined;
  if (
    ranges.length &&
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight !== "undefined"
  ) {
    highlight = new Highlight(...ranges);
    CSS.highlights.set(HIGHLIGHT_NAME, highlight);
  }
  return {
    count: ranges.length,
    firstRange: ranges[0] ?? null,
    cleanup() {
      if (
        highlight &&
        (!CSS.highlights.get ||
          CSS.highlights.get(HIGHLIGHT_NAME) === highlight)
      ) {
        CSS.highlights.delete(HIGHLIGHT_NAME);
      }
      delete root.dataset.searchHighlightCount;
    },
  };
}
