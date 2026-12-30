import type { Variants } from "motion/react";
import { MODAL_EASE, supportsModalExitMotion } from "./modal-motion";

/** Shared easing matching `--octop-ease` (`cubic-bezier(0.22, 1, 0.36, 1)`). */
export const SHEET_EASE = MODAL_EASE;

export type SheetSide = "top" | "bottom" | "left" | "right";

export const sheetBackdropVariants: Variants = {
  initial: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.36, ease: SHEET_EASE },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.3, ease: SHEET_EASE },
  },
};

export const sheetBackdropReducedVariants: Variants = {
  initial: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0 } },
  exit: { opacity: 0, transition: { duration: 0 } },
};

const SHEET_REDUCED_CONTENT_VARIANTS: Variants = {
  initial: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0 } },
  exit: { opacity: 0, transition: { duration: 0 } },
};

const SHEET_OFFSETS: Record<SheetSide, { x?: string; y?: string }> = {
  right: { x: "100%" },
  left: { x: "-100%" },
  top: { y: "-100%" },
  bottom: { y: "100%" },
};

const SHEET_VISIBLE_POS: Record<SheetSide, { x?: string; y?: string }> = {
  right: { x: "0%" },
  left: { x: "0%" },
  top: { y: "0%" },
  bottom: { y: "0%" },
};

export function getSheetContentVariants(
  side: SheetSide,
  reducedMotion: boolean,
): Variants {
  if (reducedMotion) return SHEET_REDUCED_CONTENT_VARIANTS;
  const offset = SHEET_OFFSETS[side];
  const visible = SHEET_VISIBLE_POS[side];
  return {
    initial: offset,
    visible: {
      ...visible,
      transition: { duration: 0.36, ease: SHEET_EASE },
    },
    exit: {
      ...offset,
      transition: { duration: 0.3, ease: SHEET_EASE },
    },
  };
}

export const supportsSheetExitMotion = supportsModalExitMotion;
