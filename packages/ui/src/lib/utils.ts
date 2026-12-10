import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const BOARDUI_TEXT_GROUPS = [
  "large-title",
  "display-1",
  "display-2",
  "display-3",
  "display-4",
  "title-1",
  "title-2",
  "title-3",
  "headline",
  "body",
  "body-2",
  "caption-1",
  "caption-2",
] as const;

const BOARDUI_TEXT_WEIGHTS = ["regular", "medium", "semibold", "bold"] as const;

const BOARDUI_TEXT_STYLE_SUFFIXES = BOARDUI_TEXT_GROUPS.flatMap((group) =>
  BOARDUI_TEXT_WEIGHTS.map((weight) => `${group}-${weight}`),
);

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: BOARDUI_TEXT_STYLE_SUFFIXES }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
