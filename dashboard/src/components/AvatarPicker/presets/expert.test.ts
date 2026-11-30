import { describe, expect, it } from "vitest";

import { EXPERT_AVATAR_PRESETS, canonicalExpertPresetId } from "./expert";

const visible = new Set(EXPERT_AVATAR_PRESETS.map((preset) => preset.id));

describe("expert avatar presets", () => {
  it("keeps distinct portraits selected when reopening the picker", () => {
    for (const id of [
      "ai-coding-coach",
      "news-trend",
      "stock-assistant",
      "scene-design",
      "portrait-tutor",
    ]) {
      expect(visible.has(id)).toBe(true);
      expect(canonicalExpertPresetId(id)).toBe(id);
    }
  });

  it("collapses portraits that reuse another tile", () => {
    const aliases: Record<string, string> = {
      "scene-finance": "scene-office",
      "scene-legal": "scene-education",
      "scene-content-creation": "scene-marketing",
      "scene-media": "scene-marketing",
    };
    for (const [id, canonical] of Object.entries(aliases)) {
      expect(visible.has(id)).toBe(false);
      expect(canonicalExpertPresetId(id)).toBe(canonical);
      expect(visible.has(canonical)).toBe(true);
    }
  });
});
