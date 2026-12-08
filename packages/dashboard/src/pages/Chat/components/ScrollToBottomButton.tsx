import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn, ConversationScrollButton } from "@octop/ui";

interface ScrollToBottomButtonProps {
  visible: boolean;
  onClick: () => void;
  /** Live generation below the fold — emphasize "new replies". */
  hasNewActivity?: boolean;
}

export default function ScrollToBottomButton({
  visible,
  onClick,
  hasNewActivity = false,
}: ScrollToBottomButtonProps) {
  const { t } = useTranslation();
  const label = hasNewActivity
    ? t("chat.newRepliesBelow", { defaultValue: "有新回复" })
    : t("chat.scrollToBottom");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [overlapsTool, setOverlapsTool] = useState(false);

  useEffect(() => {
    if (!visible) return;

    const button = buttonRef.current;
    const wrapper = button?.closest(".message-list-wrapper");
    const scroller = wrapper?.querySelector(".messageList");
    if (!button || !wrapper || !scroller) return;

    let frame = 0;
    const updateOverlap = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const buttonRect = button.getBoundingClientRect();
        const toolRenderers = wrapper.querySelectorAll<HTMLElement>(
          "[data-octop-tool-renderer]",
        );
        const overlaps = Array.from(toolRenderers).some((tool) => {
          const toolRect = tool.getBoundingClientRect();
          return (
            buttonRect.left < toolRect.right &&
            buttonRect.right > toolRect.left &&
            buttonRect.top < toolRect.bottom &&
            buttonRect.bottom > toolRect.top
          );
        });
        setOverlapsTool(overlaps);
      });
    };

    updateOverlap();
    scroller.addEventListener("scroll", updateOverlap, { passive: true });
    window.addEventListener("resize", updateOverlap);

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateOverlap);
    resizeObserver?.observe(wrapper);
    wrapper
      .querySelectorAll<HTMLElement>("[data-octop-tool-renderer]")
      .forEach((tool) => resizeObserver?.observe(tool));

    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", updateOverlap);
      window.removeEventListener("resize", updateOverlap);
      resizeObserver?.disconnect();
    };
  }, [visible, hasNewActivity]);

  const actuallyVisible = visible && !overlapsTool;
  const working = hasNewActivity && actuallyVisible;
  return (
    <ConversationScrollButton
      ref={buttonRef}
      size="icon"
      className={cn(
        "absolute bottom-5 left-1/2 z-20 box-border size-8 -translate-x-1/2 cursor-pointer rounded-full bg-background/95 p-0 text-foreground shadow-sm backdrop-blur-sm transition-[background-color,color,box-shadow,border-color,opacity,transform,visibility] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-accent hover:text-accent-foreground hover:shadow-md active:scale-95",
        actuallyVisible
          ? "octop-pop-in pointer-events-auto visible translate-y-0 opacity-100 animate-[chatScrollBtnEnter_0.24s_cubic-bezier(0.22,1,0.36,1)_both]"
          : "pointer-events-none invisible translate-y-2.5 opacity-0",
        working
          ? "border-[3px] border-transparent text-primary"
          : "border border-border",
      )}
      onClick={onClick}
      type="button"
      title={label}
      aria-label={label}
      aria-hidden={!actuallyVisible}
      aria-busy={working}
      tabIndex={actuallyVisible ? 0 : -1}
    >
      {working ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -inset-[3px] [--octop-spinner-ring-width:3px]"
        >
          <span className="absolute inset-0 rounded-full border-[3px] border-[color-mix(in_srgb,var(--primary)_22%,var(--border))]" />
          <span className="octop-spinner-ring absolute inset-0 rounded-full" />
        </span>
      ) : null}
      <ChevronDown className="relative size-4" strokeWidth={2} aria-hidden />
    </ConversationScrollButton>
  );
}
