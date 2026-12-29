import { cn } from "@octop/ui";
import { brandMark, useBranding } from "../../context/branding";

import { OCTOP_EMPTY_MASCOT_SRC } from "@/assets/mascot";

interface OctopEmptyMascotProps {
  className?: string;
  /** Square edge in px; default 160. */
  size?: number;
}

/**
 * Octop empty-state mascot image with shared sizing.
 * Use inside custom empty UIs or pass as ``EmptyState`` icon /
 * antd ``Empty`` ``image``.
 */
export function OctopEmptyMascot({
  className,
  size = 160,
}: OctopEmptyMascotProps) {
  const customMark = brandMark(useBranding());
  return (
    <img
      src={customMark ?? OCTOP_EMPTY_MASCOT_SRC}
      alt=""
      draggable={false}
      className={cn(
        "mx-auto -mt-[18px] mb-0 block size-40 shrink-0 object-contain select-none [-webkit-user-drag:none]",
        className,
      )}
      style={{
        ...(size !== 160 && { width: size, height: size }),
        ...(customMark && { marginTop: 0 }),
      }}
    />
  );
}
