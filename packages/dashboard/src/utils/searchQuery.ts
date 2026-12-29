const CJK_CHAR =
  /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/u;

export function queryCodePoints(query: string): string[] {
  return Array.from(query.trim());
}

export function isCjkChar(char: string): boolean {
  return CJK_CHAR.test(char);
}

/** True when the trimmed query is exactly one CJK character. */
export function isSingleCjkQuery(query: string): boolean {
  const chars = queryCodePoints(query);
  return chars.length === 1 && isCjkChar(chars[0] ?? "");
}

/** True when every token is a single non-CJK character (e.g. ``a``, ``1``). */
export function isNonCjkSingleCharQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  const tokens = trimmed.split(/\s+/);
  return tokens.every((token) => {
    const chars = Array.from(token);
    return chars.length === 1 && !isCjkChar(chars[0] ?? "");
  });
}

export function searchDebounceMs(query: string): number {
  return isSingleCjkQuery(query) ? 450 : 200;
}
