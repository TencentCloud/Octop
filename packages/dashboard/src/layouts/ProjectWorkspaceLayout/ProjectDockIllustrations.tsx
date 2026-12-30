import type { ReactNode } from "react";

/**
 * Line illustrations for the project dock launcher cards.
 *
 * One shared grammar keeps the set calm and consistent: a 120x72 canvas drawn
 * 1:1, 1.5px neutral outlines, faint neutral details, and exactly one accent
 * (`currentColor`, set per illustration) marking what the tool is about.
 */
const OUTLINE = "fill-background stroke-foreground/30";
const DETAIL = "stroke-foreground/18";

function Illustration({
  accentClass,
  children,
}: {
  accentClass: string;
  children: ReactNode;
}) {
  return (
    <svg
      viewBox="0 0 120 72"
      width="120"
      height="72"
      fill="none"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={accentClass}
    >
      {children}
    </svg>
  );
}

/** Prompt with a waiting cursor. */
export function TerminalIllustration() {
  return (
    <Illustration accentClass="text-emerald-500 dark:text-emerald-400">
      <rect x="22" y="10" width="76" height="52" rx="9" className={OUTLINE} />
      <path d="M36 28L44 36L36 44" className="stroke-foreground/55" />
      <path d="M52 44H64" stroke="currentColor" strokeWidth="2.5" />
    </Illustration>
  );
}

/** Page frame with a pointer. */
export function BrowserIllustration() {
  return (
    <Illustration accentClass="text-sky-500 dark:text-sky-400">
      <rect x="22" y="10" width="76" height="52" rx="9" className={OUTLINE} />
      <path d="M22 25H98" className={DETAIL} />
      <path d="M32 17.5H33M39 17.5H40" className="stroke-foreground/30" />
      <path d="M50 17.5H78" className={DETAIL} />
      <path
        d="M56 34L73 40.5L65.5 43.5L62.5 51Z"
        fill="currentColor"
        stroke="currentColor"
      />
    </Illustration>
  );
}

/** Folder with a sheet peeking out. */
export function FilesIllustration() {
  return (
    <Illustration accentClass="text-amber-500 dark:text-amber-400">
      <path
        d="M28 39V19C28 15.7 30.7 13 34 13H47C49 13 50.8 13.9 52 15.5L54.5 19H86C89.3 19 92 21.7 92 25V39"
        className={OUTLINE}
      />
      <path
        d="M38 39V29C38 27.3 39.3 26 41 26H79C80.7 26 82 27.3 82 29V39"
        className={OUTLINE}
      />
      <path d="M46 32H62" stroke="currentColor" strokeWidth="2.5" />
      <path
        d="M28 39H92V55C92 58.9 88.9 62 85 62H35C31.1 62 28 58.9 28 55Z"
        className={OUTLINE}
      />
    </Illustration>
  );
}

/** Main line with one branch in flight. */
export function GitIllustration() {
  return (
    <Illustration accentClass="text-violet-500 dark:text-violet-400">
      <path d="M22 50H98" className="stroke-foreground/30" />
      <path
        d="M36 50C50 50 46 22 62 22H78"
        stroke="currentColor"
        className="opacity-60"
      />
      <circle cx="36" cy="50" r="5" className={OUTLINE} />
      <circle cx="78" cy="50" r="5" className={OUTLINE} />
      <circle cx="82" cy="22" r="5" fill="currentColor" stroke="none" />
    </Illustration>
  );
}

/** Finished document on top of an earlier one. */
export function ArtifactsIllustration() {
  return (
    <Illustration accentClass="text-orange-500 dark:text-orange-400">
      <rect x="50" y="8" width="36" height="46" rx="6" className={OUTLINE} />
      <path
        d="M34 24C34 20.7 36.7 18 40 18H60L72 30V58C72 61.3 69.3 64 66 64H40C36.7 64 34 61.3 34 58Z"
        className={OUTLINE}
      />
      <path
        d="M60 18V26C60 28.2 61.8 30 64 30H72"
        className="stroke-foreground/30"
      />
      <path d="M43 42H57" stroke="currentColor" strokeWidth="2.5" />
      <path d="M43 51H63" className={DETAIL} />
    </Illustration>
  );
}

/** Steps leading to the current one. */
export function TrajectoryIllustration() {
  return (
    <Illustration accentClass="text-teal-500 dark:text-teal-400">
      <path
        d="M28 52H40C46 52 46 36 52 36H66C72 36 72 20 78 20H88"
        className="stroke-foreground/30"
      />
      <circle cx="28" cy="52" r="5" className={OUTLINE} />
      <circle cx="59" cy="36" r="5" className={OUTLINE} />
      <circle cx="92" cy="20" r="5" fill="currentColor" stroke="none" />
    </Illustration>
  );
}
