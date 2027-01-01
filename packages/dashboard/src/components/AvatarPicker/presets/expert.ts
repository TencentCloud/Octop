import type { AvatarPreset } from "../types";

/** Bundled SVG expert cartoon stems under ``public/experts/avatars/``. */
const EXPERT_SVG_PORTRAIT_IDS = [
  "general-assistant",
  "ai-coding-coach",
  "ai-safety-guardian",
  "superpowers-methodology",
  "engineering-expert",
  "design-expert",
  "business-operations",
  "office-automation",
  "efficiency-expert",
  "plugin-manager",
  "karpathy-knowledge-base",
  "wechat-ops",
  "clinical-learning-subscription",
  "multi-agent-orchestrator",
  "news-trend",
  "cvm-ai-doctor",
  "cvm-cluster-doctor",
  "meituan-living-assistant",
  "stock-assistant",
  "parenting-companion",
  "tencentcloud-api",
  "ops-engineer",
] as const;

/** Bundled PNG expert portraits (same folder, ``.png`` extension). */
const EXPERT_PNG_PORTRAIT_IDS = [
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
] as const;

/** Ids whose bundled portrait file uses the ``.png`` extension. */
const EXPERT_PNG_PORTRAIT_ID_SET = new Set<string>(EXPERT_PNG_PORTRAIT_IDS);

/** All bundled expert cartoon stems. */
const EXPERT_PORTRAIT_IDS = [
  ...EXPERT_SVG_PORTRAIT_IDS,
  ...EXPERT_PNG_PORTRAIT_IDS,
] as const;

/**
 * Legacy scene / duplicate portrait ids → canonical picker tile.
 * Files may be gone; keep resolution so old agent ``icon_url`` values still map.
 */
const PRESET_ALIASES: Record<string, string> = {
  "scene-default": "general-assistant",
  "scene-tech": "engineering-expert",
  "scene-design": "design-expert",
  "scene-office": "office-automation",
  "scene-data": "business-operations",
  "scene-education": "clinical-learning-subscription",
  "scene-healthcare": "cvm-ai-doctor",
  "scene-marketing": "wechat-ops",
  "scene-media": "news-trend",
  "scene-content-creation": "wechat-ops",
  "scene-ecommerce": "meituan-living-assistant",
  "scene-finance": "stock-assistant",
  "scene-hr": "parenting-companion",
  "scene-legal": "ai-safety-guardian",
};

export function canonicalExpertPresetId(id: string | null): string | null {
  if (!id || id === "default") return null;
  let current = id;
  const seen = new Set<string>();
  while (PRESET_ALIASES[current] && !seen.has(current)) {
    seen.add(current);
    current = PRESET_ALIASES[current];
  }
  return current;
}

export function expertPresetSrc(id: string): string {
  const ext = EXPERT_PNG_PORTRAIT_ID_SET.has(id) ? "png" : "svg";
  return `/experts/avatars/${id}.${ext}`;
}

/** Prefabricated expert portraits; first tile is the bundled default portrait. */
export const EXPERT_AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: "default",
    labelKey: "adminUsers.avatarDefault",
    src: expertPresetSrc("default"),
  },
  ...EXPERT_PORTRAIT_IDS.map(
    (id): AvatarPreset => ({
      id,
      label: id,
      src: expertPresetSrc(id),
    }),
  ),
];
