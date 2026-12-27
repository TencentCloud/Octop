import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSplitMarkdownCache,
  splitMarkdownBlocks,
} from "./splitMarkdownBlocks";

describe("splitMarkdownBlocks", () => {
  beforeEach(() => {
    clearSplitMarkdownCache();
  });

  it("handles empty content", () => {
    expect(splitMarkdownBlocks("")).toEqual({ stable: [], tail: "" });
  });

  it("splits completed paragraphs and keeps the last block as tail", () => {
    const md = "First paragraph.\n\nSecond paragraph.\n\nThird";
    const result = splitMarkdownBlocks(md);
    expect(result.stable).toEqual([
      "First paragraph.\n\n",
      "Second paragraph.\n\n",
    ]);
    expect(result.tail).toBe("Third");
    expect(result.stable.join("") + result.tail).toBe(md);
  });

  it("keeps fenced code blocks with blank lines intact", () => {
    const md = "Intro.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter.";
    const result = splitMarkdownBlocks(md);
    expect(result.stable).toEqual([
      "Intro.\n\n",
      "```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n",
    ]);
    expect(result.tail).toBe("After.");
  });

  it("does not split open fenced code blocks", () => {
    const md = "Intro.\n\n```py\nx = 1\n\ny = 2";
    const result = splitMarkdownBlocks(md);
    expect(result.stable).toEqual(["Intro.\n\n"]);
    expect(result.tail).toBe("```py\nx = 1\n\ny = 2");
  });

  it("keeps loose list items and blockquotes grouped across blank lines", () => {
    const listMd = "- one\n\n- two\n\n  continuation\n\nDone.";
    const listRes = splitMarkdownBlocks(listMd);
    expect(listRes.stable).toEqual(["- one\n\n- two\n\n  continuation\n\n"]);
    expect(listRes.tail).toBe("Done.");

    const quoteMd = "> line 1\n\n> line 2\n\nAfter.";
    const quoteRes = splitMarkdownBlocks(quoteMd);
    expect(quoteRes.stable).toEqual(["> line 1\n\n> line 2\n\n"]);
    expect(quoteRes.tail).toBe("After.");
  });

  it("keeps display math blocks intact", () => {
    const md = "Before.\n\n$$\na + b\n\n= c\n$$\n\nAfter.";
    const result = splitMarkdownBlocks(md);
    expect(result.stable).toEqual(["Before.\n\n", "$$\na + b\n\n= c\n$$\n\n"]);
    expect(result.tail).toBe("After.");
  });

  it("falls back to whole document for reference definitions, footnotes, BOM, or HTML containers", () => {
    const refMd = "See [docs][d].\n\n[d]: https://example.com";
    expect(splitMarkdownBlocks(refMd)).toEqual({ stable: [], tail: refMd });

    const fnMd = "Text[^1].\n\n[^1]: Note.";
    expect(splitMarkdownBlocks(fnMd)).toEqual({ stable: [], tail: fnMd });

    const bomMd = "\ufeff# Heading\n\nBody";
    expect(splitMarkdownBlocks(bomMd)).toEqual({ stable: [], tail: bomMd });

    const htmlMd = "Intro.\n\n<details>\n\nSummary\n\n</details>";
    expect(splitMarkdownBlocks(htmlMd)).toEqual({ stable: [], tail: htmlMd });
  });

  it("preserves stable array identity while only the tail grows", () => {
    const first = splitMarkdownBlocks("Para 1.\n\nGrowing");
    const second = splitMarkdownBlocks("Para 1.\n\nGrowing more text");
    expect(second.stable).toBe(first.stable);
    expect(second.tail).toBe("Growing more text");

    const third = splitMarkdownBlocks("Para 1.\n\nGrowing more text\n\nNext");
    expect(third.stable).not.toBe(first.stable);
    expect(third.stable).toEqual(["Para 1.\n\n", "Growing more text\n\n"]);
    expect(third.tail).toBe("Next");
  });
});
