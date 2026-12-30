import { clamp } from "es-toolkit";
import type { ModalFuncProps } from "@octop/ui";
import { modal } from "./modal";

const MOBILE_BREAKPOINT = 768;

function detectMobile(): boolean {
  return typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT;
}

/** Mobile-friendly wrapper around themed `modal.confirm` (stacked full-width buttons). */
export function showConfirmModal(
  props: ModalFuncProps,
  options?: { isMobile?: boolean },
): void {
  const isMobile = options?.isMobile ?? detectMobile();

  modal.confirm({
    centered: true,
    ...(isMobile
      ? {
          width: clamp(window.innerWidth - 32, 280, 400),
          rootClassName: "octop-confirm-modal--mobile",
        }
      : {}),
    ...props,
  });
}
