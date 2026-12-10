/**
 * Tailwind 4 keeps scale/translate off `transform`. Transitioning only
 * `transform` makes those utilities snap, so close feels shorter than open.
 * Scale from the positioner's anchor origin so open and close use one motion.
 */
export const popupMotion =
  "origin-[var(--transform-origin)] scale-100 transition-[opacity,scale] duration-150 ease-[var(--octop-ease)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0 data-[instant]:transition-none motion-reduce:transition-none";
