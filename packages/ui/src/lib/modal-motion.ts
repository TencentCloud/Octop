import type { Variants } from "motion/react";

/** Shared easing matching `--octop-ease` (`cubic-bezier(0.22, 1, 0.36, 1)`). */
export const MODAL_EASE = [0.22, 1, 0.36, 1] as const;

export const modalBackdropVariants: Variants = {
  initial: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.2, ease: MODAL_EASE },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.16, ease: MODAL_EASE },
  },
};

export const modalBackdropReducedVariants: Variants = {
  initial: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0 } },
  exit: { opacity: 0, transition: { duration: 0 } },
};

export const modalContentVariants: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 10 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.22, ease: MODAL_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    y: 6,
    transition: { duration: 0.16, ease: MODAL_EASE },
  },
};

export const modalContentReducedVariants: Variants = {
  initial: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0 } },
  exit: { opacity: 0, transition: { duration: 0 } },
};

/**
 * Mirrors Base UI's `useAnimationsFinished` guard: skip exit retention in
 * environments without Web Animations (such as jsdom) or when animations are
 * explicitly disabled so synchronous close assertions stay green.
 */
export function supportsModalExitMotion(): boolean {
  if (typeof Element === "undefined") return false;
  if (
    (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean })
      .BASE_UI_ANIMATIONS_DISABLED
  ) {
    return false;
  }
  return typeof Element.prototype.getAnimations === "function";
}
