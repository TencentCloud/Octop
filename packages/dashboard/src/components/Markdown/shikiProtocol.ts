/**
 * Serializable protocol and token helpers shared between the Shiki Web Worker,
 * main-thread client, and unit tests.
 */

/** Compact token tuple: `[text, hexColor?, fontStyleBitmask?]`. */
export type ShikiToken = readonly [
  text: string,
  color?: string,
  fontStyle?: number,
];

export type ShikiTokenLine = readonly ShikiToken[];

export interface ShikiThemedTokenLike {
  readonly content: string;
  readonly color?: string;
  readonly fontStyle?: number;
}

export type ShikiThemeName = "github-light" | "github-dark";

export interface ShikiHighlightResult {
  readonly key: string;
  readonly language: string;
  readonly theme: ShikiThemeName;
  readonly reset: boolean;
  /** Newly finalized lines (or all lines when `reset` is true). */
  readonly stableLines: readonly ShikiTokenLine[];
  /** Currently active line(s) combining partial stable prefix + unstable tail. */
  readonly tailLines: readonly ShikiTokenLine[];
  readonly fg: string | null;
}

export type ShikiWorkerRequest =
  | {
      readonly type: "highlight";
      readonly id: number;
      readonly key: string;
      readonly code: string;
      readonly language: string;
      readonly theme: ShikiThemeName;
      readonly streaming: boolean;
    }
  | {
      readonly type: "dispose";
      readonly key: string;
    };

export type ShikiWorkerResponse =
  | ({ readonly type: "result"; readonly id: number } & ShikiHighlightResult)
  | { readonly type: "superseded"; readonly id: number; readonly key: string }
  | {
      readonly type: "error";
      readonly id: number;
      readonly key: string;
      readonly message: string;
    };

const PLAIN_LANGUAGES = new Set(["", "text", "txt", "plain", "plaintext"]);

export function isPlainCodeLanguage(language: string): boolean {
  return PLAIN_LANGUAGES.has(language.trim().toLowerCase());
}

export function packToken(token: ShikiThemedTokenLike): ShikiToken {
  const style = token.fontStyle && token.fontStyle > 0 ? token.fontStyle : 0;
  if (style > 0) {
    return [token.content, token.color, style];
  }
  if (token.color) {
    return [token.content, token.color];
  }
  return [token.content];
}

/**
 * Convert Shiki `codeToTokens` matrix (`line -> tokens[]`) into compact lines.
 */
export function tokenMatrixToLines(
  matrix: readonly (readonly ShikiThemedTokenLike[])[],
): ShikiTokenLine[] {
  return matrix.map((line) => line.map(packToken));
}

/**
 * Split a flat stream of tokens (possibly containing `"\n"` tokens) onto an
 * existing partial line buffer, returning completed lines and the remaining
 * open line.
 */
export function appendStreamTokens(
  carry: readonly ShikiToken[],
  tokens: readonly ShikiThemedTokenLike[],
): { completed: ShikiTokenLine[]; open: ShikiToken[] } {
  const completed: ShikiTokenLine[] = [];
  let current: ShikiToken[] = carry.length > 0 ? [...carry] : [];

  for (const raw of tokens) {
    const text = raw.content;
    if (!text) continue;

    if (text === "\n") {
      completed.push(current);
      current = [];
      continue;
    }

    if (!text.includes("\n")) {
      current.push(packToken(raw));
      continue;
    }

    const parts = text.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i] ?? "";
      if (part.length > 0) {
        current.push(
          packToken({
            content: part,
            color: raw.color,
            fontStyle: raw.fontStyle,
          }),
        );
      }
      if (i < parts.length - 1) {
        completed.push(current);
        current = [];
      }
    }
  }

  return { completed, open: current };
}

/**
 * Convert a flat unstable token slice into one or more display lines starting
 * from an existing partial stable line.
 */
export function buildTailLines(
  stableCarry: readonly ShikiToken[],
  unstable: readonly ShikiThemedTokenLike[],
): ShikiTokenLine[] {
  const { completed, open } = appendStreamTokens(stableCarry, unstable);
  if (completed.length === 0 && open.length === 0) return [];
  return [...completed, open];
}

/**
 * Compute a fast FNV-1a 32-bit hash for highlight cache keys.
 */
export function hashCodeText(code: string): string {
  let hash = 2166136261;
  for (let i = 0; i < code.length; i += 1) {
    hash ^= code.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function makeHighlightCacheKey(
  theme: ShikiThemeName,
  language: string,
  code: string,
): string {
  return `${theme}:${language.trim().toLowerCase()}:${code.length}:${hashCodeText(code)}`;
}

export interface HighlightCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  clear(): void;
  readonly size: number;
}

/**
 * Bounded LRU cache keeping completed highlighted code blocks ready for
 * synchronous first-paint on history and remounts.
 */
export function createHighlightCache<T>(maxEntries = 300): HighlightCache<T> {
  const entries = new Map<string, T>();
  return {
    get(key: string) {
      const value = entries.get(key);
      if (value === undefined) return undefined;
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key: string, value: T) {
      if (entries.has(key)) {
        entries.delete(key);
      } else if (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, value);
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}
