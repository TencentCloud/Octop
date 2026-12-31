import { describe, expect, it } from "vitest";
import { stabilizeStreamingMarkdown } from "./stabilizeStreamingMarkdown";

describe("stabilizeStreamingMarkdown", () => {
  it("leaves complete fences alone", () => {
    const src = "before\n```js\nconst x = 1\n```\nafter";
    expect(stabilizeStreamingMarkdown(src)).toBe(src);
  });

  it("closes an open fence so trailing prose is not swallowed", () => {
    const src = "intro\n```python\nprint(1";
    expect(stabilizeStreamingMarkdown(src)).toBe(
      "intro\n```python\nprint(1\n```",
    );
  });

  it("handles tilde fences", () => {
    const src = "~~~\ncode";
    expect(stabilizeStreamingMarkdown(src)).toBe("~~~\ncode\n~~~");
  });

  it("matches fence opener length when closing", () => {
    const src = "````md\n```js\ncode";
    expect(stabilizeStreamingMarkdown(src)).toBe("````md\n```js\ncode\n````");
  });

  it("does not treat inline triple backticks as a fence opener", () => {
    const src = "Use ```code``` inline";
    expect(stabilizeStreamingMarkdown(src)).toBe(src);
  });

  it("closes unclosed display math blocks", () => {
    expect(stabilizeStreamingMarkdown("$$\nx^2 + y^2")).toBe(
      "$$\nx^2 + y^2\n$$",
    );
    expect(stabilizeStreamingMarkdown("$$\nx^2\n$$")).toBe("$$\nx^2\n$$");
  });

  it("closes unclosed inline code backticks on the trailing line", () => {
    expect(stabilizeStreamingMarkdown("Run `pnpm dev")).toBe("Run `pnpm dev`");
    expect(stabilizeStreamingMarkdown("Run `pnpm dev` now")).toBe(
      "Run `pnpm dev` now",
    );
  });

  it("closes unclosed trailing bold, underline, and strikethrough", () => {
    expect(stabilizeStreamingMarkdown("This is **bold")).toBe(
      "This is **bold**",
    );
    expect(stabilizeStreamingMarkdown("This is __strong")).toBe(
      "This is __strong__",
    );
    expect(stabilizeStreamingMarkdown("This is ~~gone")).toBe(
      "This is ~~gone~~",
    );
    expect(stabilizeStreamingMarkdown("Keep **")).toBe("Keep **");
  });

  it("downgrades incomplete trailing links and strips incomplete images", () => {
    expect(stabilizeStreamingMarkdown("See [Octop](https://example.co")).toBe(
      "See Octop",
    );
    expect(stabilizeStreamingMarkdown("Look ![shot](https://example.co")).toBe(
      "Look ",
    );
    expect(stabilizeStreamingMarkdown("See [Octop](https://example.com)")).toBe(
      "See [Octop](https://example.com)",
    );
  });

  it("is a no-op for empty content", () => {
    expect(stabilizeStreamingMarkdown("")).toBe("");
  });
});
