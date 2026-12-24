import { describe, expect, it } from "vitest";
import { buildWidgetDocument } from "./sandboxDoc";

describe("inline widget sandbox", () => {
  it("keeps the widget opaque and blocks network access", () => {
    const document = buildWidgetDocument("<svg></svg>", "svg", "test");
    expect(document).toContain("connect-src 'none'");
    expect(document).toContain("octop-inline-widget");
  });

  it("escapes script terminators in generated content", () => {
    const document = buildWidgetDocument("</script><p>safe</p>", "html", "test");
    expect(document).toContain("<\\/script>");
  });
});
