/**
 * HeroUI-style overlay enter/exit motion: 150ms ease directional scale(0.9 -> 1)
 * on open and 150ms directional scale(1 -> 0.95) fade-out on close, anchored at the
 * positioner's transform origin.
 */
export const popupMotion =
  "origin-[var(--transform-origin)] octop-overlay-motion data-[instant]:animate-none motion-reduce:animate-none";
