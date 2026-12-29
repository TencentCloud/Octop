import { describe, expect, it } from "vitest";
import { splitHighlightParts } from "./searchHighlight";
import {
  isNonCjkSingleCharQuery,
  isSingleCjkQuery,
  searchDebounceMs,
} from "./searchQuery";

describe("search highlight code points", () => {
  it("counts emoji as one code point", () => {
    const parts = splitHighlightParts("a🔥b", [{ start: 1, end: 2 }]);
    expect(parts).toEqual([
      { text: "a", highlighted: false },
      { text: "🔥", highlighted: true },
      { text: "b", highlighted: false },
    ]);
  });

  it("treats start as inclusive and end as exclusive", () => {
    const parts = splitHighlightParts("灰度回滚", [{ start: 0, end: 2 }]);
    expect(parts[0]).toEqual({ text: "灰度", highlighted: true });
    expect(parts[1]).toEqual({ text: "回滚", highlighted: false });
  });
});

describe("search query helpers", () => {
  it("debounces a single CJK character for 450ms", () => {
    expect(isSingleCjkQuery("滚")).toBe(true);
    expect(searchDebounceMs("滚")).toBe(450);
    expect(searchDebounceMs("灰度")).toBe(200);
  });

  it("flags a pure non-CJK single character", () => {
    expect(isNonCjkSingleCharQuery("a")).toBe(true);
    expect(isNonCjkSingleCharQuery("1")).toBe(true);
    expect(isNonCjkSingleCharQuery("滚")).toBe(false);
  });
});
