import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { findTextRanges } from "@/utils/domSearchHighlight";
import Markdown from "./index";

vi.mock("@/context/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      (
        ({
          "common.copy": "Copy",
          "common.copied": "Copied",
          "terminal.ai.execBtn": "Run",
        }) as Record<string, string>
      )[key] ?? key,
  }),
}));

vi.mock("./syntaxHighlight", () => ({
  useShikiHighlight: () => null,
}));

describe("Markdown CodeBlock integration", () => {
  it("renders fenced blocks via CodeBlock without nested pre wrappers and keeps inline code inline", () => {
    const md = [
      "Use `inlineVar` in prose.",
      "",
      "```ts",
      "const value = 1;",
      "```",
      "",
      "```",
      "single-line untagged",
      "```",
    ].join("\n");

    const { container } = render(<Markdown content={md} />);
    const blocks = container.querySelectorAll('[data-slot="code-block"]');
    expect(blocks).toHaveLength(2);
    expect(screen.getByText("TypeScript")).toBeInTheDocument();
    expect(screen.getByText("single-line untagged")).toBeInTheDocument();
    expect(container.querySelector("pre pre")).toBeNull();
    expect(container.querySelector("pre [data-slot='code-block']")).toBeNull();

    const inlineCode = screen.getByText("inlineVar");
    expect(inlineCode.tagName).toBe("CODE");
    expect(inlineCode.closest('[data-slot="code-block"]')).toBeNull();
  });

  it("renders ShellRunButton inside the header actions for bash blocks", () => {
    const onRun = vi.fn();
    const md = "```bash\necho hi\n```";

    const { container } = render(
      <Markdown content={md} onRunShellCommand={onRun} />,
    );
    const runBtn = screen.getByRole("button", { name: "Run" });
    expect(runBtn.closest('[data-slot="code-block-header"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="code-block"]')).not.toBeNull();

    fireEvent.click(runBtn);
    expect(onRun).toHaveBeenCalledWith("echo hi");
  });

  it("shows line numbers for fenced code languages and omits them for non-code blocks", () => {
    const md = [
      "```ts",
      "const a = 1;",
      "```",
      "",
      "```python",
      "x = 1",
      "```",
      "",
      "```json",
      '{"a": 1}',
      "```",
      "",
      "```",
      "untagged",
      "```",
      "",
      "```bash",
      "echo hi",
      "```",
      "",
      "```text",
      "plain text",
      "```",
      "",
      "```markdown",
      "# title",
      "```",
      "",
      "```diff",
      "+added",
      "```",
    ].join("\n");

    const { container } = render(<Markdown content={md} />);
    const blocks = Array.from(
      container.querySelectorAll('[data-slot="code-block"]'),
    );
    expect(blocks).toHaveLength(8);

    // ts, python, json have line numbers
    for (const block of blocks.slice(0, 3)) {
      expect(block).toHaveAttribute("data-numbers", "true");
      expect(block.querySelectorAll(".octop-code__ln")).toHaveLength(1);
    }

    // untagged, bash, text, markdown, diff omit line numbers
    for (const block of blocks.slice(3)) {
      expect(block).not.toHaveAttribute("data-numbers");
      expect(block.querySelectorAll(".octop-code__ln")).toHaveLength(0);
    }
  });

  it("skips CodeBlock header/status and respects line boundaries in findTextRanges", () => {
    const md = "```ts\nconst foo = 1;\nconst bar = 2;\n```";
    const { container } = render(<Markdown content={md} />);

    expect(findTextRanges(container, "TypeScript")).toHaveLength(0);
    expect(findTextRanges(container, "Copy")).toHaveLength(0);
    expect(findTextRanges(container, "1const")).toHaveLength(0);
    expect(findTextRanges(container, "const foo")).toHaveLength(1);
    expect(findTextRanges(container, "1;const")).toHaveLength(0);
  });
});
