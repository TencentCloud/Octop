import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBlock } from "./code-block";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CodeBlock", () => {
  it("renders flat figure with filename overriding language label", () => {
    const { container, rerender } = render(
      <CodeBlock language="ts" code={"const answer = 42;\n"} />,
    );
    const figure = container.querySelector('[data-slot="code-block"]');
    expect(figure).toBeInTheDocument();
    expect(screen.getByText("TypeScript")).toBeInTheDocument();
    expect(
      figure?.querySelectorAll('[data-slot="code-block-line"]'),
    ).toHaveLength(1);

    rerender(
      <CodeBlock
        language="ts"
        filename="agent.config.ts"
        code={"const answer = 42;\n"}
      />,
    );
    expect(screen.getByText("agent.config.ts")).toBeInTheDocument();
    expect(screen.queryByText("TypeScript")).not.toBeInTheDocument();
  });

  it("omits header when copyable is false and no label or actions exist", () => {
    const { container } = render(
      <CodeBlock code="plain output" copyable={false} />,
    );
    expect(
      container.querySelector('[data-slot="code-block-header"]'),
    ).not.toBeInTheDocument();
  });

  it("colorizes built-in languages and leaves unknown languages plain", () => {
    const { container: ts } = render(
      <CodeBlock
        language="tsx"
        code={`// note\nexport const greet = (n: number) => "hi" + true;`}
      />,
    );
    expect(ts.querySelector(".octop-code__t-com")?.textContent).toBe("// note");
    expect(ts.querySelector(".octop-code__t-kw")?.textContent).toBe("export");
    expect(ts.querySelector(".octop-code__t-str")?.textContent).toBe('"hi"');
    expect(ts.querySelector(".octop-code__t-lit")?.textContent).toBe("true");

    const { container: json } = render(
      <CodeBlock language="json" code='{"enabled": true, "count": 3}' />,
    );
    expect(json.querySelector(".octop-code__t-key")?.textContent).toBe(
      '"enabled"',
    );
    expect(json.querySelector(".octop-code__t-lit")?.textContent).toBe("true");
    expect(json.querySelector(".octop-code__t-num")?.textContent).toBe("3");

    const { container: bash } = render(
      <CodeBlock language="bash" code={"export FOO=$BAR\npnpm test"} />,
    );
    expect(bash.querySelector(".octop-code__t-kw")?.textContent).toBe("export");
    expect(bash.querySelector(".octop-code__t-var")?.textContent).toBe("$BAR");
    expect(bash.querySelector(".octop-code__t-fn")?.textContent).toBe("pnpm");

    const { container: py } = render(
      <CodeBlock language="python" code={"def run():\n  return None"} />,
    );
    expect(py.querySelector(".octop-code__t-kw")?.textContent).toBe("def");
    expect(py.querySelector(".octop-code__t-fn")?.textContent).toBe("run");
    expect(py.querySelector(".octop-code__t-lit")?.textContent).toBe("None");

    const { container: yaml } = render(
      <CodeBlock language="yaml" code="name: octop" />,
    );
    expect(yaml.querySelector('[class^="octop-code__t-"]')).toBeNull();
  });

  it("shows line numbers automatically for code languages only and respects explicit overrides", () => {
    const codeLanguages = ["python", "ts", "json", "yaml", "go", "rust", "sql"];
    for (const language of codeLanguages) {
      const { container, unmount } = render(
        <CodeBlock language={language} code={"a\nb"} />,
      );
      const figure = container.querySelector('[data-slot="code-block"]');
      expect(figure, `expected line numbers for ${language}`).toHaveAttribute(
        "data-numbers",
        "true",
      );
      expect(container.querySelectorAll(".octop-code__ln")).toHaveLength(2);
      unmount();
    }

    const nonCodeLanguages = [
      undefined,
      "",
      "text",
      "plaintext",
      "markdown",
      "bash",
      "sh",
      "console",
      "diff",
      "log",
      "mermaid",
    ];
    for (const language of nonCodeLanguages) {
      const { container, unmount } = render(
        <CodeBlock language={language} code={"a\nb"} />,
      );
      const figure = container.querySelector('[data-slot="code-block"]');
      expect(
        figure,
        `expected no line numbers for ${String(language)}`,
      ).not.toHaveAttribute("data-numbers");
      expect(container.querySelectorAll(".octop-code__ln")).toHaveLength(0);
      unmount();
    }

    const { container: suppressed, unmount: unmountSuppressed } = render(
      <CodeBlock language="python" showLineNumbers={false} code={"a\nb"} />,
    );
    expect(
      suppressed.querySelector('[data-slot="code-block"]'),
    ).not.toHaveAttribute("data-numbers");
    expect(suppressed.querySelectorAll(".octop-code__ln")).toHaveLength(0);
    unmountSuppressed();

    const { container: forcedText, unmount: unmountForcedText } = render(
      <CodeBlock language="text" showLineNumbers code={"a\nb"} />,
    );
    expect(
      forcedText.querySelector('[data-slot="code-block"]'),
    ).toHaveAttribute("data-numbers", "true");
    expect(forcedText.querySelectorAll(".octop-code__ln")).toHaveLength(2);
    unmountForcedText();

    const { container: forcedUntagged } = render(
      <CodeBlock showLineNumbers code={"a\nb"} />,
    );
    expect(
      forcedUntagged.querySelector('[data-slot="code-block"]'),
    ).toHaveAttribute("data-numbers", "true");
    expect(forcedUntagged.querySelectorAll(".octop-code__ln")).toHaveLength(2);
  });

  it("supports line numbers, highlighted lines, wrapping, and maxHeight", () => {
    const code = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join(
      "\n",
    );
    const { container } = render(
      <CodeBlock
        code={code}
        showLineNumbers
        highlightLines={[2, 5]}
        wrap
        maxHeight={240}
      />,
    );
    const figure = container.querySelector(
      '[data-slot="code-block"]',
    ) as HTMLElement;
    expect(figure).toHaveAttribute("data-wrap", "true");
    expect(figure).toHaveAttribute("data-numbers", "true");
    expect(figure.style.getPropertyValue("--octop-code-digits")).toBe("2");

    const lineNumbers = container.querySelectorAll(".octop-code__ln");
    expect(lineNumbers).toHaveLength(10);
    expect(lineNumbers[0]).toHaveAttribute("aria-hidden", "true");

    const lines = container.querySelectorAll('[data-slot="code-block-line"]');
    expect(lines[1]).toHaveAttribute("data-marked", "true");
    expect(lines[4]).toHaveAttribute("data-marked", "true");
    expect(lines[0]).not.toHaveAttribute("data-marked");

    const scroller = container.querySelector(
      '[data-slot="code-block-scroll"]',
    ) as HTMLElement;
    expect(scroller.style.maxHeight).toBe("240px");
  });

  it("copies raw code, announces status, calls onCopy, and resets after 1400ms", async () => {
    vi.useFakeTimers();
    const rawCode = "echo hello\n";
    const copyWriter = vi.fn().mockResolvedValue(true);
    const onCopy = vi.fn();

    render(
      <CodeBlock
        language="bash"
        code={rawCode}
        copyText={copyWriter}
        onCopy={onCopy}
        copyLabel="Copy code"
        copiedLabel="Copied"
      />,
    );

    const button = screen.getByRole("button", { name: "Copy code" });
    expect(button.querySelector("svg")).toHaveClass("lucide-copy");
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(copyWriter).toHaveBeenCalledWith(rawCode);
    expect(onCopy).toHaveBeenCalledWith(rawCode);
    expect(button).toHaveAttribute("data-copied", "true");
    expect(button).toHaveAccessibleName("Copied");
    expect(button.querySelectorAll("svg")).toHaveLength(1);
    expect(button.querySelector("svg")).toHaveClass("lucide-check");
    expect(screen.getByRole("status")).toHaveTextContent("Copied");

    act(() => {
      vi.advanceTimersByTime(1400);
    });

    expect(button).not.toHaveAttribute("data-copied");
    expect(button).toHaveAccessibleName("Copy code");
    expect(button.querySelectorAll("svg")).toHaveLength(1);
    expect(button.querySelector("svg")).toHaveClass("lucide-copy");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("toggles auto wrap with active state before the copy button", () => {
    const { container } = render(
      <CodeBlock language="ts" code="const veryLong = 'hello world';" />,
    );
    const figure = container.querySelector(
      '[data-slot="code-block"]',
    ) as HTMLElement;
    const actions = container.querySelector(
      ".octop-code__actions",
    ) as HTMLElement;
    const buttons = actions.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveClass("octop-code__wrap");
    expect(buttons[1]).toHaveClass("octop-code__copy");

    expect(figure).not.toHaveAttribute("data-wrap");
    expect(buttons[0]).toHaveAttribute("aria-pressed", "false");
    expect(buttons[0]).not.toHaveAttribute("data-active");

    fireEvent.click(buttons[0]);
    expect(figure).toHaveAttribute("data-wrap", "true");
    expect(buttons[0]).toHaveAttribute("aria-pressed", "true");
    expect(buttons[0]).toHaveAttribute("data-active", "true");

    fireEvent.click(buttons[0]);
    expect(figure).not.toHaveAttribute("data-wrap");
    expect(buttons[0]).toHaveAttribute("aria-pressed", "false");
    expect(buttons[0]).not.toHaveAttribute("data-active");
  });

  it("renders header actions and external styledLines with fontStyle flags", () => {
    const { container } = render(
      <CodeBlock
        code="const x = 1;"
        language="ts"
        actions={<button type="button">Run</button>}
        foregroundColor="#e5e7eb"
        styledLines={[
          [
            ["const", "#ff7b72", 2],
            [" "],
            ["x", "#79c0ff", 1],
            [" = "],
            ["1", "#f2cc60", 4],
          ],
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    const pre = container.querySelector(".octop-code__pre") as HTMLElement;
    expect(pre.style.color).toBe("rgb(229, 231, 235)");

    const spans = container.querySelectorAll(".octop-code__text > span");
    expect((spans[0] as HTMLElement).style.fontWeight).toBe("600");
    expect((spans[2] as HTMLElement).style.fontStyle).toBe("italic");
    expect((spans[4] as HTMLElement).style.textDecoration).toBe("underline");
  });

  it("makes overflowing scroll containers keyboard-reachable", () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const { container } = render(
      <CodeBlock language="ts" code="const veryLong = 1;" />,
    );
    const scroller = container.querySelector(
      '[data-slot="code-block-scroll"]',
    ) as HTMLElement;
    expect(scroller).not.toHaveAttribute("tabindex");
    expect(scroller).not.toHaveAttribute("role");

    Object.defineProperty(scroller, "scrollWidth", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(scroller, "clientWidth", {
      configurable: true,
      value: 300,
    });

    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });

    expect(scroller).toHaveAttribute("tabindex", "0");
    expect(scroller).toHaveAttribute("role", "region");
    expect(scroller).toHaveAccessibleName(/TypeScript/);
  });
});
