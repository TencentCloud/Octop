import { describe, expect, it } from "vitest";
import { buildWidgetDocument } from "./sandboxDoc";

describe("inline widget sandbox", () => {
  it("keeps the widget opaque and blocks network access", () => {
    const document = buildWidgetDocument("<svg></svg>", "svg", "test");
    expect(document).toContain("connect-src 'none'");
    expect(document).toContain("octop-inline-widget");
    expect(document).toContain("type: 'resize'");
    expect(document).toContain("body.scrollHeight");
    expect(document).toContain("body.offsetHeight");
    expect(document).toContain("function settle()");
    expect(document).toContain("ResizeObserver");
  });

  it("keeps user scripts separate from the resize bridge", () => {
    const document = buildWidgetDocument(
      "<script>window.widgetReady = true;</script><p>safe</p>",
      "html",
      "test",
    );
    expect(document).toContain("window.widgetReady = true;</script><p>safe</p>");
    expect(document).toContain("<script>(function () {");
  });
});
