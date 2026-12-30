import type { ReactNode } from "react";
import { cn } from "@octop/ui";

/**
 * Miniature scenes for the project dock launcher cards.
 *
 * Shared grammar: a flat pastel stage, paper-like objects cropped by the
 * stage's bottom edge, one hue family per tool, and real workspace data where
 * we have it. Placeholder bars stand in when we don't; never invent names.
 */
const PAPER =
  "border border-black/8 bg-white shadow-[0_1px_4px_rgb(0_0_0/0.05)] dark:border-white/10 dark:bg-zinc-900";

function Stage({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("relative h-26 w-full overflow-hidden", className)}>
      {children}
    </div>
  );
}

function Bar({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "block h-1 rounded-full bg-zinc-200 dark:bg-zinc-700",
        className,
      )}
    />
  );
}

/** Split session running off the right edge; follows the UI theme like the real one. */
export function TerminalIllustration({
  projectName,
}: {
  projectName?: string | null;
}) {
  return (
    <Stage className="bg-[#e3e6ea] dark:bg-[#25282d]">
      <div
        className={cn(
          PAPER,
          "absolute top-5 right-0 bottom-0 left-5 flex rounded-tl-lg border-r-0 border-b-0 font-mono text-[10px] leading-none dark:bg-[#0d1116]",
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2.5 p-3">
          <span className="flex gap-1.5 text-slate-400">
            <span className="shrink-0">cd</span>
            <span className="truncate text-slate-700 dark:text-slate-100">
              {projectName || "~"}
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-[#3d9574] dark:text-[#7fcdb4]">$</span>
            <span className="h-3 w-1.25 bg-[#3d9574] dark:bg-[#7fcdb4]" />
          </span>
        </div>
        <div className="flex w-[30%] flex-col gap-2 border-l border-black/8 px-2.5 py-3.5 dark:border-white/10">
          <Bar className="w-full bg-slate-300 dark:bg-white/22" />
          <Bar className="w-2/3 dark:bg-white/14" />
          <Bar className="w-5/6 dark:bg-white/14" />
          <Bar className="w-1/2 bg-[#8cc9b2] dark:bg-[#7fcdb4]/60" />
        </div>
      </div>
    </Stage>
  );
}

/** Tabbed window open on a landing page. */
export function BrowserIllustration() {
  return (
    <Stage className="bg-[#dbe6f4] dark:bg-[#1d2835]">
      <div className="absolute inset-x-5 top-4 bottom-0">
        <div className="flex h-3.5 items-end gap-1 pl-2">
          <span className="flex h-full w-12 items-center gap-1 rounded-t-md bg-white px-1.5 dark:bg-zinc-900">
            <span className="size-1.5 shrink-0 rounded-full bg-[#5b8fd0]" />
            <Bar className="w-full" />
          </span>
          <span className="h-2.5 w-8 rounded-t-md bg-white/55 dark:bg-white/8" />
        </div>
        <div className="flex h-full flex-col rounded-t-lg bg-white shadow-[0_1px_4px_rgb(0_0_0/0.05)] dark:bg-zinc-900">
          <div className="px-2.5 pt-2">
            <span className="block h-2 rounded-full bg-[#eef2f8] dark:bg-white/7" />
          </div>
          <div className="flex items-start gap-3 px-3 pt-3.5">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Bar className="h-1.5 w-full bg-[#4a5566] dark:bg-zinc-400" />
              <Bar className="h-1.5 w-3/5 bg-[#4a5566] dark:bg-zinc-400" />
              <span className="mt-1.5 h-3 w-8 rounded-full bg-[#5b8fd0]" />
            </div>
            <span className="relative h-14 w-[42%] shrink-0 overflow-hidden rounded-md bg-[#cfdff2] dark:bg-[#2a3d54]">
              <span className="absolute top-4 left-1/2 size-14 -translate-x-1/3 rounded-full bg-[#8db3e0] dark:bg-[#4a73a3]" />
              <span className="absolute top-2 left-2 size-3.5 rounded-full bg-[#f0c978]" />
            </span>
          </div>
        </div>
      </div>
    </Stage>
  );
}

/** Open folder holding the most recent changed file, when there is one. */
export function FilesIllustration({ fileName }: { fileName?: string | null }) {
  return (
    <Stage className="bg-[#f5ecd3] dark:bg-[#2c271b]">
      <div className="absolute inset-x-6 top-5 bottom-0">
        <span className="absolute top-0 left-0 h-5 w-2/5 rounded-t-lg bg-[#dcb766] dark:bg-[#6f5828]" />
        <span className="absolute inset-x-0 top-2.5 bottom-0 rounded-tr-lg bg-[#dcb766] dark:bg-[#6f5828]" />
        <span
          className={cn(
            "absolute inset-x-4 top-5 h-12 rotate-2 rounded-md",
            PAPER,
          )}
        />
        <div
          className={cn(
            "absolute inset-x-2.5 top-6.5 flex h-12 flex-col gap-1.5 rounded-md px-2 pt-1.75",
            PAPER,
          )}
        >
          {fileName ? (
            <span className="truncate font-mono text-[9px] leading-tight text-zinc-600 dark:text-zinc-300">
              {fileName}
            </span>
          ) : (
            <Bar className="mt-1 w-3/5" />
          )}
        </div>
        <span className="absolute -inset-x-1 top-12 bottom-0 rounded-t-lg bg-[#ecce8c] dark:bg-[#93763a]" />
        <span className="absolute top-15 left-2 h-1 w-6 rounded-full bg-[#a57f2f]/35 dark:bg-black/25" />
      </div>
    </Stage>
  );
}

/** Commit graph with the current branch at its tip. */
export function GitIllustration({
  branch,
  added = 0,
  removed = 0,
}: {
  branch?: string | null;
  added?: number;
  removed?: number;
}) {
  const hasDiff = added > 0 || removed > 0;
  return (
    <Stage className="bg-[#e5e0f2] dark:bg-[#272335]">
      <div
        className={cn(
          PAPER,
          "absolute top-5 right-5 bottom-0 left-5 rounded-t-lg border-b-0",
        )}
      >
        <svg
          viewBox="0 0 32 84"
          width="32"
          height="84"
          fill="none"
          strokeWidth="1.5"
          className="absolute top-0 left-1"
        >
          <path
            d="M11 40V84"
            className="stroke-zinc-300 dark:stroke-zinc-600"
          />
          <path d="M22 17V32C22 46 11 44 11 60" className="stroke-[#a08cd4]" />
          <circle
            cx="11"
            cy="38"
            r="3"
            className="fill-white stroke-zinc-300 dark:fill-zinc-900 dark:stroke-zinc-600"
          />
          <circle
            cx="11"
            cy="60"
            r="3"
            className="fill-white stroke-zinc-300 dark:fill-zinc-900 dark:stroke-zinc-600"
          />
          <circle cx="22" cy="17" r="6" className="fill-[#7d63c2]/18" />
          <circle
            cx="22"
            cy="17"
            r="3.25"
            className="fill-[#7d63c2] dark:fill-[#a08cd4]"
          />
        </svg>
        <div className="absolute top-2.75 right-3 left-10 flex h-3 items-center">
          {branch ? (
            <span className="truncate font-mono text-[10px] leading-tight text-[#5f479f] dark:text-[#bfb0e8]">
              {branch}
            </span>
          ) : (
            <Bar className="w-3/5 bg-[#c9bee6] dark:bg-[#5d5085]" />
          )}
        </div>
        <div className="absolute top-8 right-3 left-10 flex h-3 items-center">
          {hasDiff ? (
            <span className="flex gap-1.5 font-mono text-[9px] leading-none tabular-nums">
              <span className="text-[#3d8a62] dark:text-[#74bf99]">
                +{added}
              </span>
              <span className="text-[#c25b62] dark:text-[#dd8a8f]">
                −{removed}
              </span>
            </span>
          ) : (
            <Bar className="w-1/2" />
          )}
        </div>
        <Bar className="absolute top-14.5 left-10 w-2/5" />
      </div>
    </Stage>
  );
}

/** One finished report, checked off, with its cover sheet behind. */
export function ArtifactsIllustration() {
  return (
    <Stage className="bg-[#f5dfe5] dark:bg-[#33222a]">
      <div className="absolute top-4.5 bottom-0 left-1/2 w-25 -translate-x-1/2">
        <span className="absolute inset-x-0 top-0 h-28 origin-bottom-left rotate-6 rounded-lg bg-[#e9a98a] dark:bg-[#7d4f3b]" />
        <div
          className={cn(
            PAPER,
            "absolute inset-x-0 top-0 h-28 rounded-lg px-3 pt-3",
          )}
        >
          <Bar className="h-1.5 w-1/2 bg-[#5d4a42] dark:bg-[#d9c8bf]" />
          <Bar className="mt-1.5 w-1/3" />
          <div className="mt-3 flex items-center gap-2.5">
            <svg
              viewBox="0 0 36 36"
              fill="none"
              strokeWidth="7"
              className="size-9 shrink-0 -rotate-90"
            >
              <circle
                cx="18"
                cy="18"
                r="14"
                className="stroke-[#f5d9cb] dark:stroke-[#4d382e]"
              />
              <circle
                cx="18"
                cy="18"
                r="14"
                pathLength="100"
                strokeDasharray="64 100"
                className="stroke-[#dc8259] dark:stroke-[#d07a53]"
              />
            </svg>
            <div className="flex min-w-0 flex-1 flex-col gap-1.75">
              <Bar className="w-full bg-[#dc8259] dark:bg-[#d07a53]" />
              <Bar className="w-4/5 bg-[#f0cdbb] dark:bg-[#5c4236]" />
              <Bar className="w-3/5" />
            </div>
          </div>
          <Bar className="mt-3.5 w-full" />
        </div>
        <svg
          viewBox="0 0 22 22"
          fill="none"
          className="absolute -top-2 -right-2.5 size-5.5"
        >
          <circle
            cx="11"
            cy="11"
            r="10"
            strokeWidth="2"
            className="fill-[#d97a4e] stroke-[#f5dfe5] dark:stroke-[#33222a]"
          />
          <path
            d="M7.2 11.3L9.9 14L14.9 8.6"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-white"
          />
        </svg>
      </div>
    </Stage>
  );
}

/** Step waterfall, latest step still running. */
export function TrajectoryIllustration() {
  return (
    <Stage className="bg-[#dbebe1] dark:bg-[#1d2b24]">
      <div
        className={cn(
          PAPER,
          "absolute inset-x-5 top-5 bottom-0 flex flex-col gap-2.5 rounded-t-lg border-b-0 px-3 pt-3.5",
        )}
      >
        <span className="h-2 w-[34%] rounded-full bg-[#c4e0d0] dark:bg-[#2f4a3d]" />
        <span className="ml-[22%] h-2 w-[42%] rounded-full bg-[#96c9ae] dark:bg-[#46705b]" />
        <span className="ml-[50%] h-2 w-[24%] rounded-full bg-[#c4e0d0] dark:bg-[#2f4a3d]" />
        <span className="ml-[62%] h-2 w-[38%] rounded-full bg-[#4d9f76]" />
      </div>
    </Stage>
  );
}
