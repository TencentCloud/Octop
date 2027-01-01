import { describe, expect, it } from "vitest";

import { presetIdFromExpertAvatarUrl } from "../url";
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

  it("lists the 20 contributed PNG portraits", () => {
    const ids = [
      "legion-commander",
      "legion-engineer",
      "legion-scout",
      "legion-chief-of-staff",
      "legion-tester",
      "legion-scientist",
      "legion-archivist",
      "legion-document-writer",
      "legion-stock-analyst",
      "legion-socrates",
      "profession-construction-engineer",
      "profession-explorer",
      "profession-navigator",
      "profession-doctor",
      "profession-firefighter",
      "profession-architect",
      "profession-artist",
      "profession-violinist",
      "profession-chef",
      "profession-astronaut",
    ];
    for (const id of ids) {
      expect(visible.has(id)).toBe(true);
      expect(
        EXPERT_AVATAR_PRESETS.find((preset) => preset.id === id)?.src,
      ).toBe(`/experts/avatars/${id}.png`);
    }
  });

  it("keeps SVG portrait urls and parses PNG/SVG preset urls", () => {
    const svgPreset = EXPERT_AVATAR_PRESETS.find(
      (preset) => preset.id === "general-assistant",
    );
    expect(svgPreset?.src).toBe("/experts/avatars/general-assistant.svg");
    const pngId = presetIdFromExpertAvatarUrl(
      "/experts/avatars/legion-commander.png",
    );
    expect(pngId).toBe("legion-commander");
    const svgId = presetIdFromExpertAvatarUrl("/experts/avatars/team-1.svg");
    expect(svgId).toBe("team-1");
    const upload = presetIdFromExpertAvatarUrl("/api/agents/SRZ3X6/avatar");
    expect(upload).toBeNull();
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
