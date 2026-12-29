import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countFindMatches,
  findTextRanges,
  paintFindMatches,
} from "./domSearchHighlight";

afterEach(() => vi.unstubAllGlobals());

describe("in-conversation text ranges", () => {
  it("finds a literal phrase across inline markup without matching unrelated words or changing the DOM", () => {
    const root = document.createElement("article");
    root.innerHTML =
      '<p>Fi<strong>nd</strong> me and find</p><p>me</p><code>find ME</code><pre><code>find <span>me</span></code></pre><button>find me</button><script>find me</script><div aria-hidden="true">find me</div>';
    const first = root.querySelector("p")!.firstChild;
    const before = root.innerHTML;
    const hits = findTextRanges(root, "find me");
    expect(hits.map((r) => r.toString())).toEqual([
      "Find me",
      "find ME",
      "find me",
    ]);
    expect(hits[0].startContainer).toBe(first);
    expect(root.innerHTML).toBe(before);
  });
  it("maps NFKC text, punctuation, and single-character matches to nonoverlapping UTF-16 ranges", () => {
    const root = document.createElement("div");
    root.textContent = "🔍 oﬃce / ＡＢＣ / Cafe\u0301 / a+b / [x] / ＡＢＣ";
    for (const q of ["office", "abc", "Café", "a+b", "[x]", "f", " "]) {
      const hits = findTextRanges(root, q);
      expect(hits).toHaveLength(countFindMatches(root.textContent, q));
    }
    expect(findTextRanges(root, "office")[0].startOffset).toBe(3);
    expect(findTextRanges(root, "f").map((r) => r.toString())).toEqual([
      "ﬃ",
      "f",
    ]);
    expect(findTextRanges(root, "abc").map((r) => r.toString())).toEqual([
      "ＡＢＣ",
      "ＡＢＣ",
    ]);
    expect(findTextRanges(root, "café")[0].toString()).toBe("Cafe\u0301");
    expect(findTextRanges(root, "[x]")[0].toString()).toBe("[x]");
    expect(findTextRanges(root, " ")).toHaveLength(0);
  });
  it("retains original offsets when expansion and contraction cancel out", () => {
    const root = document.createElement("div");
    root.textContent = "ﬀxe\u0301，Ｆ";
    expect(countFindMatches(root.textContent, "f")).toBe(2);
    expect(findTextRanges(root, "f").map((r) => r.toString())).toEqual([
      "ﬀ",
      "Ｆ",
    ]);
    expect(findTextRanges(root, "x")[0].startOffset).toBe(1);
    expect(countFindMatches("搜索，结果，搜索", "搜索")).toBe(2);
  });
  it("keeps the active range distinct and never clears newer highlights", () => {
    const root = document.createElement("div");
    root.textContent = "one ONE";
    const hits = findTextRanges(root, "one");
    vi.stubGlobal("CSS", undefined);
    expect(paintFindMatches(hits, hits[0])).toBeUndefined();
    const registry = new Map<string, Set<Range>>();
    vi.stubGlobal("CSS", { highlights: registry });
    vi.stubGlobal("Highlight", Set);
    const before = paintFindMatches(hits, hits[0]);
    const clear = paintFindMatches(hits, hits[1]);
    before?.();
    expect([...registry.get("octop-search-current")!]).toEqual([hits[1]]);
    expect([...registry.get("octop-search-hit")!]).toEqual([hits[0]]);
    clear?.();
    expect(registry.size).toBe(0);
  });
});
