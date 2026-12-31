/**
 * Split streaming Markdown into frozen `stable` prefix blocks and one active
 * `tail` block so each token chunk only re-parses the growing tail.
 *
 * Cross-block constructs (link reference definitions, footnotes, BOM, or
 * multi-block raw HTML containers) safely fall back to whole-document mode.
 */

export interface MarkdownBlockSplit {
  readonly stable: readonly string[];
  readonly tail: string;
}

const REFERENCE_DEFINITION_RE = /^[ \t]{0,3}\[(?:\\[\s\S]|[^[\]\\])+\]:/m;
const FOOTNOTE_RE = /\[\^/;
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const BLANK_LINE_RE = /^[ \t]*$/;
const LIST_ITEM_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const BLOCKQUOTE_RE = /^ {0,3}>/;
const SETEXT_UNDERLINE_RE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const RAW_HTML_CONTAINER_RE =
  /^ {0,3}<(address|article|aside|blockquote|details|dialog|div|fieldset|figcaption|figure|footer|form|header|hgroup|main|nav|ol|pre|search|section|summary|table|template|ul)\b/i;

const MAX_CHECKPOINTS = 8;
const MAX_CHECKPOINT_PREFIX_CHARS = 512_000;
const EMPTY_STABLE: readonly string[] = Object.freeze([]);

interface BlockCheckpoint {
  readonly prefix: string;
  readonly stable: readonly string[];
}

const checkpoints: BlockCheckpoint[] = [];
let totalCachedChars = 0;

function continuesPreviousBlock(line: string): boolean {
  return (
    /^[ \t]/.test(line) ||
    LIST_ITEM_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) ||
    SETEXT_UNDERLINE_RE.test(line)
  );
}

function isFenceCloser(
  line: string,
  fenceChar: string,
  fenceLength: number,
): boolean {
  const match = FENCE_RE.exec(line);
  if (!match) return false;
  const marker = match[2] ?? "";
  const rest = match[3] ?? "";
  return (
    marker[0] === fenceChar &&
    marker.length >= fenceLength &&
    BLANK_LINE_RE.test(rest)
  );
}

function parseFenceOpener(
  line: string,
): { char: string; length: number } | null {
  const match = FENCE_RE.exec(line);
  if (!match) return null;
  const marker = match[2] ?? "";
  const info = match[3] ?? "";
  // CommonMark: backtick fence info strings may not contain backticks.
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0]!, length: marker.length };
}

function countUnescapedDoubleDollars(line: string): number {
  let count = 0;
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
      count += 1;
      i += 1;
    }
  }
  return count;
}

function findMatchingCheckpoint(content: string): number {
  let bestIdx = -1;
  let bestLen = 0;
  for (let i = checkpoints.length - 1; i >= 0; i -= 1) {
    const { prefix } = checkpoints[i]!;
    if (
      prefix.length > bestLen &&
      content.length > prefix.length &&
      content.charCodeAt(0) === prefix.charCodeAt(0) &&
      content.charCodeAt(prefix.length - 1) ===
        prefix.charCodeAt(prefix.length - 1) &&
      content.slice(0, prefix.length) === prefix
    ) {
      const nextNl = content.indexOf("\n", prefix.length);
      const firstLine = content.slice(
        prefix.length,
        nextNl === -1 ? undefined : nextNl,
      );
      if (
        !BLANK_LINE_RE.test(firstLine) &&
        !continuesPreviousBlock(firstLine)
      ) {
        bestIdx = i;
        bestLen = prefix.length;
      }
    }
  }
  return bestIdx;
}

function saveCheckpoint(replacedIdx: number, next: BlockCheckpoint): void {
  if (replacedIdx !== -1) {
    const [removed] = checkpoints.splice(replacedIdx, 1);
    if (removed) totalCachedChars -= removed.prefix.length;
  }
  if (next.prefix.length > MAX_CHECKPOINT_PREFIX_CHARS) return;
  while (
    checkpoints.length >= MAX_CHECKPOINTS ||
    totalCachedChars + next.prefix.length > MAX_CHECKPOINT_PREFIX_CHARS
  ) {
    const oldest = checkpoints.shift();
    if (oldest) totalCachedChars -= oldest.prefix.length;
    else break;
  }
  checkpoints.push(next);
  totalCachedChars += next.prefix.length;
}

/** Clear cached block-split checkpoints (intended for unit tests). */
export function clearSplitMarkdownCache(): void {
  checkpoints.length = 0;
  totalCachedChars = 0;
}

export function splitMarkdownBlocks(content: string): MarkdownBlockSplit {
  if (!content) {
    return { stable: EMPTY_STABLE, tail: "" };
  }
  if (content.startsWith("\ufeff") || FOOTNOTE_RE.test(content)) {
    return { stable: EMPTY_STABLE, tail: content };
  }

  const matchedIdx = findMatchingCheckpoint(content);
  const matched = matchedIdx !== -1 ? checkpoints[matchedIdx]! : null;
  const startOffset = matched ? matched.prefix.length : 0;
  const source = startOffset === 0 ? content : content.slice(startOffset);

  if (REFERENCE_DEFINITION_RE.test(source)) {
    return { stable: EMPTY_STABLE, tail: content };
  }

  let stable: string[] | null = null;
  let blockStart = 0;
  let cursor = 0;
  let fenceChar: string | null = null;
  let fenceLength = 0;
  let inDisplayMath = false;
  let inBracketMath = false;
  let afterBlankLine = false;
  let hasHtmlContainer = false;
  let checkpointEnd = 0;

  while (cursor < source.length) {
    const nl = source.indexOf("\n", cursor);
    const lineEnd = nl === -1 ? source.length : nl;
    const rawLine = source.slice(cursor, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const nextCursor = nl === -1 ? source.length : nl + 1;

    if (fenceChar !== null) {
      if (isFenceCloser(line, fenceChar, fenceLength)) {
        fenceChar = null;
        fenceLength = 0;
      }
      afterBlankLine = false;
      cursor = nextCursor;
      continue;
    }

    if (inDisplayMath) {
      if (countUnescapedDoubleDollars(line) % 2 === 1) {
        inDisplayMath = false;
      }
      afterBlankLine = false;
      cursor = nextCursor;
      continue;
    }

    if (inBracketMath) {
      if (line.includes("\\]")) {
        inBracketMath = false;
      }
      afterBlankLine = false;
      cursor = nextCursor;
      continue;
    }

    if (RAW_HTML_CONTAINER_RE.test(line)) {
      hasHtmlContainer = true;
      break;
    }

    if (BLANK_LINE_RE.test(line)) {
      afterBlankLine = true;
      cursor = nextCursor;
      continue;
    }

    if (
      afterBlankLine &&
      cursor > blockStart &&
      !continuesPreviousBlock(line)
    ) {
      if (stable === null) {
        stable = matched ? [...matched.stable] : [];
      }
      stable.push(source.slice(blockStart, cursor));
      blockStart = cursor;
      checkpointEnd = cursor;
    }
    afterBlankLine = false;

    const opener = parseFenceOpener(line);
    if (opener) {
      fenceChar = opener.char;
      fenceLength = opener.length;
    } else if (countUnescapedDoubleDollars(line) % 2 === 1) {
      inDisplayMath = true;
    } else if (/^ {0,3}\\\[(?!.*\\\])/.test(line)) {
      inBracketMath = true;
    }

    cursor = nextCursor;
  }

  if (hasHtmlContainer) {
    return { stable: EMPTY_STABLE, tail: content };
  }

  if (stable !== null && checkpointEnd > 0) {
    const absEnd = startOffset + checkpointEnd;
    const frozenStable = Object.freeze(stable);
    saveCheckpoint(matchedIdx, {
      prefix: content.slice(0, absEnd),
      stable: frozenStable,
    });
    return {
      stable: frozenStable,
      tail: source.slice(blockStart),
    };
  }

  return {
    stable: matched ? matched.stable : EMPTY_STABLE,
    tail: source,
  };
}
