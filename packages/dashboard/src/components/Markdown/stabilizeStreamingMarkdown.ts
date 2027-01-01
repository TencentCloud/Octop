/**
 * Soft-close incomplete Markdown constructs on the active streaming tail block
 * so open fences, math blocks, emphasis, inline code, and partial links do not
 * cause layout jumps or swallow trailing text before their closers arrive.
 */

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const BLANK_LINE_RE = /^[ \t]*$/;

interface FenceState {
  char: string;
  length: number;
}

function scanFencesAndMath(text: string): {
  openFence: FenceState | null;
  openDisplayMath: boolean;
} {
  let openFence: FenceState | null = null;
  let doubleDollarCount = 0;

  let cursor = 0;
  while (cursor < text.length) {
    const nl = text.indexOf("\n", cursor);
    const lineEnd = nl === -1 ? text.length : nl;
    const rawLine = text.slice(cursor, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    cursor = nl === -1 ? text.length : nl + 1;

    const match = FENCE_RE.exec(line);
    if (openFence) {
      if (match) {
        const marker = match[2] ?? "";
        const rest = match[3] ?? "";
        if (
          marker[0] === openFence.char &&
          marker.length >= openFence.length &&
          BLANK_LINE_RE.test(rest)
        ) {
          openFence = null;
        }
      }
      continue;
    }

    if (match) {
      const marker = match[2] ?? "";
      const info = match[3] ?? "";
      if (!(marker[0] === "`" && info.includes("`"))) {
        openFence = { char: marker[0]!, length: marker.length };
        continue;
      }
    }

    // Count unescaped `$$` outside inline code spans.
    let inCode = false;
    let tickLen = 0;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "`") {
        let end = i + 1;
        while (line[end] === "`") end += 1;
        const run = end - i;
        if (!inCode) {
          inCode = true;
          tickLen = run;
        } else if (run === tickLen) {
          inCode = false;
          tickLen = 0;
        }
        i = end - 1;
        continue;
      }
      if (!inCode && ch === "$" && line[i + 1] === "$") {
        doubleDollarCount += 1;
        i += 1;
      }
    }
  }

  return {
    openFence,
    openDisplayMath: !openFence && doubleDollarCount % 2 === 1,
  };
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i -= 1) {
    slashes += 1;
  }
  return slashes % 2 === 1;
}

/**
 * Stabilize a single non-fenced trailing line:
 * - strip unclosed trailing `![alt](...` images
 * - downgrade unclosed trailing `[label](...` links to plain `label`
 * - close unclosed inline code backtick runs
 * - close unclosed trailing `**`, `__`, or `~~` emphasis when content follows
 */
function stabilizeTrailingLine(line: string): string {
  // Walk once to mask completed inline code spans and locate any open backtick run.
  let openTickStart = -1;
  let openTickLen = 0;
  const outsideCodeRanges: Array<[number, number]> = [];
  let plainStart = 0;

  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\") {
      i += 1;
      continue;
    }
    if (line[i] === "`") {
      let end = i + 1;
      while (line[end] === "`") end += 1;
      const run = end - i;
      if (openTickStart === -1) {
        outsideCodeRanges.push([plainStart, i]);
        openTickStart = i;
        openTickLen = run;
      } else if (run === openTickLen) {
        openTickStart = -1;
        openTickLen = 0;
        plainStart = end;
      }
      i = end - 1;
    }
  }

  if (openTickStart !== -1) {
    // Only auto-close when there is non-empty text after the opening ticks.
    if (line.length > openTickStart + openTickLen) {
      return line + "`".repeat(openTickLen);
    }
    return line;
  }

  outsideCodeRanges.push([plainStart, line.length]);

  let result = line;

  // Handle incomplete trailing image `![alt](...` or link `[label](...` outside code spans.
  const lastRange = outsideCodeRanges[outsideCodeRanges.length - 1];
  if (lastRange) {
    const [segStart, segEnd] = lastRange;
    const seg = result.slice(segStart, segEnd);
    const linkOpen = seg.lastIndexOf("](");
    if (linkOpen !== -1 && seg.indexOf(")", linkOpen + 2) === -1) {
      // Find matching `[` before `](`.
      let bracketOpen = -1;
      for (let i = linkOpen - 1; i >= 0; i -= 1) {
        if (seg[i] === "[" && !isEscaped(seg, i)) {
          bracketOpen = i;
          break;
        }
        if (seg[i] === "]") break;
      }
      if (bracketOpen !== -1) {
        const isImage =
          bracketOpen > 0 &&
          seg[bracketOpen - 1] === "!" &&
          !isEscaped(seg, bracketOpen - 1);
        const absReplaceStart =
          segStart + (isImage ? bracketOpen - 1 : bracketOpen);
        const label = isImage ? "" : seg.slice(bracketOpen + 1, linkOpen);
        result = result.slice(0, absReplaceStart) + label;
        return result;
      }
    }
  }

  // Close unclosed trailing `**`, `__`, or `~~` outside inline code spans.
  const markers = ["**", "__", "~~"] as const;
  for (const marker of markers) {
    let count = 0;
    let lastOpenIdx = -1;
    for (const [segStart, segEnd] of outsideCodeRanges) {
      const seg = result.slice(segStart, segEnd);
      if (segEnd > result.length) continue;
      let pos = 0;
      while (pos < seg.length) {
        const idx = seg.indexOf(marker, pos);
        if (idx === -1) break;
        const absIdx = segStart + idx;
        if (
          !isEscaped(result, absIdx) &&
          result[absIdx - 1] !== marker[0] &&
          result[absIdx + 2] !== marker[0]
        ) {
          count += 1;
          lastOpenIdx = absIdx;
          pos = idx + 2;
        } else {
          pos = idx + 1;
        }
      }
    }
    if (count % 2 === 1 && lastOpenIdx !== -1) {
      const after = result.slice(lastOpenIdx + 2);
      if (after.length > 0 && !/^\s/.test(after) && !/^\s+$/.test(after)) {
        result += marker;
      }
    }
  }

  return result;
}

export function stabilizeStreamingMarkdown(content: string): string {
  if (!content) return content;

  const { openFence, openDisplayMath } = scanFencesAndMath(content);

  if (openFence) {
    const closer = openFence.char.repeat(openFence.length);
    return content.endsWith("\n")
      ? `${content}${closer}`
      : `${content}\n${closer}`;
  }

  if (openDisplayMath) {
    return content.endsWith("\n") ? `${content}$$` : `${content}\n$$`;
  }

  const lastNl = content.lastIndexOf("\n");
  if (lastNl === -1) {
    return stabilizeTrailingLine(content);
  }
  const head = content.slice(0, lastNl + 1);
  const lastLine = content.slice(lastNl + 1);
  return head + stabilizeTrailingLine(lastLine);
}
