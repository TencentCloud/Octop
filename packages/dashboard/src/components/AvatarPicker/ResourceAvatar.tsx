import type { CSSProperties } from "react";
import { cn } from "@octop/ui";

import { useAuthImageSrc } from "../../hooks/useAuthImageSrc";
import type { AvatarPreset, AvatarPresetCatalog } from "./types";

export function resolveAvatarPreset(
  presets: AvatarPresetCatalog,
  icon?: string | null,
): AvatarPreset {
  if (presets.length === 0) {
    return { id: "default" };
  }
  return (icon && presets.find((item) => item.id === icon)) || presets[0];
}

export function ResourceAvatar({
  url,
  icon,
  defaultIcon,
  presets,
  className,
  large = false,
  size,
}: {
  url?: string | null;
  icon?: string | null;
  defaultIcon?: string | null;
  presets: AvatarPresetCatalog;
  className?: string;
  large?: boolean;
  /** Box size in px. Overrides the default 56px preview when set. */
  size?: number;
}) {
  const trimmed = url?.trim() || "";
  const { src, loadState } = useAuthImageSrc(trimmed);
  const photo = Boolean(trimmed) && loadState === "ready" && Boolean(src);
  const preset = resolveAvatarPreset(presets, icon ?? defaultIcon);
  const portrait = !photo && Boolean(preset.src);
  const plain = preset.tone === "plain" || (!preset.src && !preset.bg);
  const tinted = !photo && !portrait && !plain && Boolean(preset.bg);
  const style: CSSProperties | undefined =
    size != null || tinted
      ? {
          ...(size != null
            ? {
                width: size,
                height: size,
                borderRadius: Math.max(4, Math.round(size / 4)),
              }
            : null),
          ...(tinted ? { background: preset.bg, color: preset.fg } : null),
        }
      : undefined;
  const hasImage = photo || portrait;
  const PresetIcon = preset.Icon;
  return (
    <span
      data-avatar-frame={hasImage ? "" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden [&_img]:size-full [&_img]:object-cover",
        large
          ? "size-16 rounded-[18px] [&_svg]:size-[30px]"
          : "size-14 rounded-2xl [&_svg]:size-[26px]",
        hasImage &&
          "relative bg-muted/75 after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.12] dark:after:border-white/[0.18]",
        className,
      )}
      style={style}
    >
      {photo ? (
        <img src={src} alt="" />
      ) : portrait ? (
        <img src={preset.src} alt="" className="block size-full object-cover" />
      ) : PresetIcon ? (
        <PresetIcon />
      ) : null}
    </span>
  );
}
