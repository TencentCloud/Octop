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

// Literal matches only: a multi-word query is one phrase. The same matcher
// counts unmounted messages without creating DOM nodes for their contents.
export function countFindMatches(
  text: string,
  query: string,
  onMatch?: (start: number, end: number) => void,
) {
  const phrase = normalize(query).trim();
  if (!phrase) return 0;
  const normalized = normalize(text);
  const needsOffsets =
    normalized.length !== text.length || text.normalize("NFKC") !== text;
  let offsets;
  let previousEnd = 0;
  let count = 0;
  for (
    let i = normalized.indexOf(phrase);
    i >= 0;
    i = normalized.indexOf(phrase, i + phrase.length)
  ) {
    if (needsOffsets) offsets ??= sourceOffsets(text);
    const start = offsets?.[i]?.start ?? i;
    const end = offsets?.[i + phrase.length - 1]?.end ?? i + phrase.length;
    if (start < previousEnd) continue;
    previousEnd = end;
    count++;
    onMatch?.(start, end);
  }
  return count;
}

export function findTextRanges(root: HTMLElement, query: string) {
  const doc = root.ownerDocument;
  const ranges: Range[] = [];
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const runs: { node: Node; start: number }[] = [];
  let text = "";
  let block: Element | null = null;
  // Join adjacent inline Markdown and syntax tokens, but never match across
  // unrelated paragraphs or table cells.
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      !parent ||
      !node.nodeValue ||
      parent.closest(
        'button,script,style,[hidden],[aria-hidden="true"],.octop-markdown-codeblock-wrapper > :first-child',
      )
    )
      continue;
    const next = parent.closest("p,li,pre,td,th,h1,h2,h3,h4,h5,h6,div");
    if (next !== block && text) text += "\n";
    block = next;
    runs.push({ node, start: text.length });
    text += node.nodeValue;
  }
  let index = 0;
  countFindMatches(text, query, (start, end) => {
    while (runs[index + 1]?.start <= start) index++;
    const range = doc.createRange();
    range.setStart(runs[index].node, start - runs[index].start);
    while (runs[index + 1]?.start < end) index++;
    range.setEnd(runs[index].node, end - runs[index].start);
    ranges.push(range);
  });
  return ranges;
}

export function paintFindMatches(ranges: Range[], active?: Range) {
  if (
    typeof CSS === "undefined" ||
    !CSS.highlights ||
    typeof Highlight === "undefined"
  )
    return;
  const hits = new Highlight();
  for (const range of ranges) if (range !== active) hits.add(range);
  CSS.highlights.set("octop-search-hit", hits);
  const current = new Highlight();
  if (active) current.add(active);
  CSS.highlights.set("octop-search-current", current);
  return () => {
    if (CSS.highlights.get("octop-search-current") === current) {
      CSS.highlights.delete("octop-search-hit");
      CSS.highlights.delete("octop-search-current");
    }
  };
}
