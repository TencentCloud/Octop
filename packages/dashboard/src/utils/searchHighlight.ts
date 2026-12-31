import { clamp } from "es-toolkit";
import type { SearchHighlightSpan } from "../api/modules/threadSearch";

export interface HighlightPart {
  text: string;
  highlighted: boolean;
}

/** Split display text by Unicode code-point spans. ``start`` inclusive, ``end`` exclusive. */
export function splitHighlightParts(
  text: string,
  spans: readonly SearchHighlightSpan[] | null | undefined,
): HighlightPart[] {
  const chars = Array.from(text);
  if (!spans || spans.length === 0 || chars.length === 0) {
    return text ? [{ text, highlighted: false }] : [];
  }
  const marks = new Array<boolean>(chars.length).fill(false);
  for (const span of spans) {
    const start = clamp(Math.floor(span.start), 0, chars.length);
    const end = clamp(Math.floor(span.end), start, chars.length);
    for (let i = start; i < end; i += 1) marks[i] = true;
  }
  const parts: HighlightPart[] = [];
  let cursor = 0;
  while (cursor < chars.length) {
    const highlighted = marks[cursor];
    let next = cursor + 1;
    while (next < chars.length && marks[next] === highlighted) next += 1;
    parts.push({ text: chars.slice(cursor, next).join(""), highlighted });
    cursor = next;
  }
  return parts;
}
