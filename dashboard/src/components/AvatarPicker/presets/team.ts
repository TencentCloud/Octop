import type { AvatarPreset } from "../types";
import { expertPresetSrc } from "./expert";

/**
 * Team cartoon portraits for create/edit drawers.
 * First tile is the default team avatar (``team-1``).
 */
const TEAM_PORTRAIT_IDS = ["team-1", "team-2"] as const;

/** Prefabricated team portraits; first tile is the default cartoon. */
export const TEAM_AVATAR_PRESETS: AvatarPreset[] = TEAM_PORTRAIT_IDS.map(
  (id, index): AvatarPreset => ({
    id,
    labelKey: index === 0 ? "adminUsers.avatarDefault" : undefined,
    label: index === 0 ? undefined : id,
    src: expertPresetSrc(id),
  }),
);
