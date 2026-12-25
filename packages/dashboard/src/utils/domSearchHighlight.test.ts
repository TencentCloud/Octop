import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDomSearchHighlights } from "./domSearchHighlight";

afterEach(() => vi.unstubAllGlobals());

function mockRegistry() {
  const registry = new Map<string, Set<Range>>();
  vi.stubGlobal("CSS", { highlights: registry });
  vi.stubGlobal(
    "Highlight",
    class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    },
  );
  return registry;
}

describe("DOM search ranges", () => {
  it("matches the phrase before its parts across Markdown text, code, lists and tables without replacing nodes", () => {
    const registry = mockRegistry();
    const root = document.createElement("article");
    root.innerHTML =
      '<p>Find ME, <strong>find</strong></p><code>Me</code><pre><code>FIND</code></pre><ul><li>me</li></ul><table><tbody><tr><td>Find me</td></tr></tbody></table><script>find</script><style>me</style><div aria-hidden="true"><b>find</b></div>';
    const first = root.querySelector("p")!.firstChild;
    const html = root.innerHTML;
    const result = applyDomSearchHighlights(root, "  find me ");
    expect(result.count).toBe(6);
    expect(root.dataset.searchHighlightCount).toBe("6");
    expect(result.firstRange?.startContainer).toBe(first);
    expect(result.firstRange?.toString()).toBe("Find ME");
    expect(
      Array.from(registry.get("octop-search-hit")!, (r) => r.toString()),
    ).toEqual(["Find ME", "find", "Me", "FIND", "me", "Find me"]);
    result.cleanup();
    expect(registry.size).toBe(0);
    expect(root.dataset.searchHighlightCount).toBeUndefined();
    expect(root.innerHTML).toBe(html);
    expect(root.querySelector("p")!.firstChild).toBe(first);
  });

  it("maps normalized matches back to exact UTF-16 offsets after emoji and length changes", () => {
    const registry = mockRegistry();
    const root = document.createElement("div");
    root.textContent = "🔍 oﬃce / ＡＢＣ / Cafe\u0301 / a+b / [x] / ＡＢＣ";
    const result = applyDomSearchHighlights(
      root,
      "OFFICE abc Café a+b [x] ABC",
    );
    expect(
      Array.from(registry.get("octop-search-hit")!, (r) => r.toString()),
    ).toEqual(["oﬃce", "ＡＢＣ", "Cafe\u0301", "a+b", "[x]", "ＡＢＣ"]);
    expect(result.firstRange?.startOffset).toBe(3);
    result.cleanup();
  });

  it("does not overlap expanded ligatures or delete a newer target's highlights", () => {
    const registry = mockRegistry();
    const first = document.createElement("div");
    first.textContent = "ﬃ";
    const result = applyDomSearchHighlights(first, "f");
    expect(result.count).toBe(1);
    expect(result.firstRange?.toString()).toBe("ﬃ");
    const next = applyDomSearchHighlights(
      first.cloneNode(true) as HTMLElement,
      "ffi",
    );
    result.cleanup();
    expect(registry.size).toBe(1);
    next.cleanup();
    expect(registry.size).toBe(0);
  });

  it("returns a range for scrolling without CSS highlights and ignores blank queries", () => {
    vi.stubGlobal("CSS", undefined);
    const root = document.createElement("div");
    root.textContent = "One TWO TWO";
    const result = applyDomSearchHighlights(root, "two");
    expect(result.count).toBe(2);
    expect(result.firstRange?.toString()).toBe("TWO");
    result.cleanup();
    const empty = applyDomSearchHighlights(root, "  ");
    expect(empty.count).toBe(0);
    expect(empty.firstRange).toBeNull();
    empty.cleanup();
  });
});
