import { describe, expect, it } from "vitest";
import {
  appendStreamTokens,
  buildTailLines,
  createHighlightCache,
  isPlainCodeLanguage,
  makeHighlightCacheKey,
  tokenMatrixToLines,
} from "./shikiProtocol";

describe("shikiProtocol", () => {
  it("detects plain text code languages", () => {
    expect(isPlainCodeLanguage("")).toBe(true);
    expect(isPlainCodeLanguage("text")).toBe(true);
    expect(isPlainCodeLanguage("PLAINTEXT")).toBe(true);
    expect(isPlainCodeLanguage("typescript")).toBe(false);
    expect(isPlainCodeLanguage("python")).toBe(false);
  });

  it("packs token matrices with optional colors and font styles", () => {
    const lines = tokenMatrixToLines([
      [
        { content: "const", color: "#cf222e", fontStyle: 2 },
        { content: " x", color: "#24292f", fontStyle: 0 },
        { content: " = 1" },
      ],
      [],
    ]);
    expect(lines).toEqual([
      [["const", "#cf222e", 2], [" x", "#24292f"], [" = 1"]],
      [],
    ]);
  });

  it("splits streamed tokens across newline boundaries while keeping carry state", () => {
    const first = appendStreamTokens(
      [],
      [
        { content: "const", color: "#f00" },
        { content: " a = 1\ncon", color: "#00f" },
      ],
    );
    expect(first.completed).toEqual([
      [
        ["const", "#f00"],
        [" a = 1", "#00f"],
      ],
    ]);
    expect(first.open).toEqual([["con", "#00f"]]);

    const second = appendStreamTokens(first.open, [
      { content: "st b = 2" },
      { content: "\n" },
    ]);
    expect(second.completed).toEqual([[["con", "#00f"], ["st b = 2"]]]);
    expect(second.open).toEqual([]);
  });

  it("builds multi-line tail previews from partial stable carry + unstable tokens", () => {
    const tail = buildTailLines(
      [["foo", "#111"]],
      [{ content: "bar\nbaz", color: "#222" }],
    );
    expect(tail).toEqual([
      [
        ["foo", "#111"],
        ["bar", "#222"],
      ],
      [["baz", "#222"]],
    ]);
  });

  it("enforces bounded LRU eviction in highlight cache", () => {
    const cache = createHighlightCache<string>(2);
    cache.set("a", "1");
    cache.set("b", "2");
    expect(cache.get("a")).toBe("1"); // refreshes "a"
    cache.set("c", "3"); // evicts "b"
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("1");
    expect(cache.get("c")).toBe("3");
    expect(cache.size).toBe(2);
  });

  it("builds stable deterministic cache keys", () => {
    const k1 = makeHighlightCacheKey("github-dark", "TS", "const x = 1;");
    const k2 = makeHighlightCacheKey("github-dark", "ts", "const x = 1;");
    const k3 = makeHighlightCacheKey("github-light", "ts", "const x = 1;");
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });
});
