import type { CSSProperties } from "react";

/** Lucide / emoji glyph size inside the 44px catalog icon slot. */
export const CATALOG_ICON_GLYPH = 26;

/** Uploaded / portrait images fill the OctopCard icon slot. */
export const CATALOG_ICON_PHOTO = 44;

/** Transparent icon chrome — no tinted chip behind catalog avatars. */
export function catalogIconChrome(color?: string | null): CSSProperties {
  return {
    color: (color || "").trim() || "var(--fn-color-brand)",
    background: "transparent",
    boxShadow: "none",
  };
}

export function catalogIconSize(hasPhoto: boolean): number {
  return hasPhoto ? CATALOG_ICON_PHOTO : CATALOG_ICON_GLYPH;
}
