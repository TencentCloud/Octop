import type { AvatarPreset } from "../types";

/** Bundled expert cartoon stems under ``public/experts/avatars/``. */
const EXPERT_PORTRAIT_IDS = [
  "general-assistant",
  "ai-coding-coach",
  "ai-safety-guardian",
  "business-operations",
  "clinical-learning-subscription",
  "cowork-plugin-management",
  "cvm-ai-doctor",
  "cvm-cluster-doctor",
  "design",
  "engineering",
  "karpathy-knowledge-base",
  "meituan-living-assistant",
  "multi-agent-orchestrator",
  "news-trend",
  "office-automation",
  "ops-engineer",
  "parenting-companion",
  "productivity",
  "stock-assistant",
  "superpowers-methodology",
  "tencentcloud-api",
  "wechat-ops",
  "portrait-chef",
  "portrait-technician",
  "portrait-grower",
  "portrait-filmmaker",
  "portrait-analyst",
  "portrait-tutor",
  "scene-tech",
  "scene-office",
  "scene-data",
  "scene-education",
  "scene-healthcare",
  "scene-marketing",
  "scene-design",
] as const;

/**
 * Portraits that repeat another preset's drawing (same face and corner
 * prop, palette aside). The file stays so existing experts keep their URL;
 * the picker shows the canonical tile.
 */
const PRESET_ALIASES: Record<string, string> = {
  "scene-media": "scene-marketing",
  "scene-content-creation": "scene-marketing",
  "scene-ecommerce": "scene-data",
  "scene-finance": "scene-office",
  "scene-hr": "scene-education",
  "scene-legal": "scene-education",
};

export function canonicalExpertPresetId(id: string | null): string | null {
  if (!id || id === "default") return null;
  return PRESET_ALIASES[id] ?? id;
}

export function expertPresetSrc(id: string): string {
  return `/experts/avatars/${id}.svg`;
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
      labelKey: `avatarPicker.expertPortraits.${id}`,
      src: expertPresetSrc(id),
    }),
  ),
];
