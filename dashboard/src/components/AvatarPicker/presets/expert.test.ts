import { describe, expect, it } from "vitest";

import { EXPERT_AVATAR_PRESETS, canonicalExpertPresetId } from "./expert";

const visible = new Set(EXPERT_AVATAR_PRESETS.map((preset) => preset.id));

describe("expert avatar presets", () => {
  it("lists the fav-based portraits and hides legacy scene tiles", () => {
    expect(visible.has("default")).toBe(true);
    expect(visible.has("general-assistant")).toBe(true);
    expect(visible.has("engineering-expert")).toBe(true);
    expect(visible.has("design-expert")).toBe(true);
    expect(visible.has("plugin-manager")).toBe(true);
    expect(visible.has("efficiency-expert")).toBe(true);
    expect(visible.has("scene-tech")).toBe(false);
    expect(visible.has("scene-design")).toBe(false);
  });

  it("maps legacy scene ids onto the new fav portraits", () => {
    const aliases: Record<string, string> = {
      "scene-default": "general-assistant",
      "scene-tech": "engineering-expert",
      "scene-design": "design-expert",
      "scene-office": "office-automation",
      "scene-media": "news-trend",
    };
    for (const [id, canonical] of Object.entries(aliases)) {
      expect(canonicalExpertPresetId(id)).toBe(canonical);
      expect(visible.has(canonical)).toBe(true);
    }
  });
});
