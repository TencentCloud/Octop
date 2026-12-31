import { Smartphone, TerminalSquare } from "lucide-react";

export const STATUS_PILL_BASE_CLASS =
  "inline-flex items-center rounded-full border border-transparent px-2.5 py-0.5 text-xs leading-5 tabular-nums";
export const VIEW_SWITCHER_TAB_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2.5 py-0 text-[13px] leading-none font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color] duration-120 ease-out hover:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] hover:text-foreground [&_svg]:block [&_svg]:shrink-0";
export const VIEW_SWITCHER_TAB_ACTIVE_CLASS =
  "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary";
export const PHONE_TAB_PANEL_CLASS =
  "phone-tab-panel flex min-h-0 flex-1 flex-col";
export const IDLE_FILL_CLASS =
  "box-border flex min-h-0 w-full flex-1 items-center justify-center px-4 py-6";
export const INFO_SECTION_CLASS =
  "border-b border-border px-0 py-3 first:pt-1 last:border-b-0 last:pb-0";
export const INFO_SECTION_HEAD_CLASS =
  "mb-3 flex items-center gap-2 text-muted-foreground";
export const SIDE_PANEL_TITLE_CLASS =
  "m-0 min-w-0 flex-1 text-sm font-semibold text-foreground";
export const INFO_LIST_CLASS = "m-0 flex flex-col gap-3.5";
export const INFO_ROW_CLASS = "m-0 flex flex-col gap-1";
export const INFO_LABEL_CLASS = "text-xs text-muted-foreground";
export const INFO_LABEL_WITH_ICON_CLASS = "inline-flex items-center gap-1.5";
export const INFO_VALUE_CLASS =
  "m-0 flex flex-col gap-0.5 text-[13px] break-all text-foreground tabular-nums";
export const INFO_SUB_CLASS = "text-xs wrap-break-word text-muted-foreground";

export type RemotePhoneViewTab = "screen" | "shell";

export const REMOTE_PHONE_VIEW_TABS = [
  "screen",
  "shell",
] as const satisfies readonly RemotePhoneViewTab[];

export const PHONE_TAB_ICONS = {
  screen: Smartphone,
  shell: TerminalSquare,
} as const;

export const MOBILE_AI_PANEL_KEY = "octop:remote-phone:ai-panel-open";
export const MOBILE_AI_PANEL_WIDTH_KEY = "octop:remote-phone:ai-panel-width";
export const MOBILE_AI_PANEL_HEIGHT_KEY = "octop:remote-phone:ai-panel-height";
export const MOBILE_AI_PANEL_MIN_WIDTH = 260;
export const MOBILE_AI_PANEL_MAX_WIDTH = 620;
export const MOBILE_AI_PANEL_MIN_HEIGHT = 200;
export const MOBILE_AI_PANEL_MAX_HEIGHT = 520;
export const SHELL_SPLIT_WIDTH_KEY = "octop:remote-phone:shell-split-width";
export const SHELL_SPLIT_MIN_WIDTH = 280;
export const SHELL_SPLIT_MAX_WIDTH = 720;
export const SHELL_SPLIT_DEFAULT_WIDTH = 420;
export const SHELL_PANEL_OPEN_KEY = "octop:remote-phone:shell-panel-open";
export const STREAM_QUALITY_KEY = "octop:remote-phone:stream-quality";

export type StreamQualityPreset = "low" | "balanced" | "high" | "max";

export const STREAM_QUALITY_PRESETS: Record<
  StreamQualityPreset,
  { quality: number; maxSide: number; maxFps: number }
> = {
  low: { quality: 55, maxSide: 720, maxFps: 8 },
  balanced: { quality: 75, maxSide: 1080, maxFps: 10 },
  high: { quality: 85, maxSide: 1440, maxFps: 12 },
  max: { quality: 90, maxSide: 0, maxFps: 10 },
};

export function loadStreamQuality(): StreamQualityPreset {
  try {
    const saved = localStorage.getItem(STREAM_QUALITY_KEY);
    if (
      saved === "low" ||
      saved === "balanced" ||
      saved === "high" ||
      saved === "max"
    ) {
      return saved;
    }
  } catch {
    /* ignore */
  }
  return "balanced";
}

export type RailKey =
  | "power"
  | "volume_up"
  | "volume_down"
  | "back"
  | "home"
  | "recents";

export type RemoteAndroidPageProps = {
  /** Skip PageShell when mounted inside chat dock / remote-desktop hub. */
  embedded?: boolean;
  /** When false (hidden hub tab), pause the live stream. */
  isVisible?: boolean;
};
