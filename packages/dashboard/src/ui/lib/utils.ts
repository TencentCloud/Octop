import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const controlBase =
  "flex h-9 w-full items-center rounded-md border border-input bg-transparent px-3 text-sm text-foreground shadow-xs transition-[color,box-shadow,border-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";

export function toCssSize(size: number | string | undefined, fallback = 14) {
  if (size === undefined) return fallback;
  return typeof size === "number" ? size : Number.parseFloat(size) || fallback;
}
