import { describe, expect, it } from "vitest";
import { PLUGIN_IFRAME_SANDBOX } from "./sandbox";

describe("PLUGIN_IFRAME_SANDBOX", () => {
  const tokens = PLUGIN_IFRAME_SANDBOX.split(" ");

  it("keeps plugin frames on an opaque origin", () => {
    expect(tokens).not.toContain("allow-same-origin");
  });

  it("does not let a plugin navigate the dashboard away", () => {
    expect(tokens).not.toContain("allow-top-navigation");
    expect(tokens).not.toContain("allow-top-navigation-by-user-activation");
  });

  it("opens sign-in pages as ordinary tabs, not sandboxed ones", () => {
    expect(tokens).toContain("allow-popups");
    expect(tokens).toContain("allow-popups-to-escape-sandbox");
  });

  it("lists each token once", () => {
    expect(new Set(tokens).size).toBe(tokens.length);
  });
});
