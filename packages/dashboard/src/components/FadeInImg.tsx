import { cn } from "@octop/ui";
import { useCallback, useState } from "react";
import type { ImgHTMLAttributes } from "react";

type FadeInImgProps = ImgHTMLAttributes<HTMLImageElement>;

/** Image that stays transparent until decode finishes, then fades in. */
export function FadeInImg({ className, src, onLoad, ...rest }: FadeInImgProps) {
  const [shownSrc, setShownSrc] = useState<string | undefined>(undefined);
  const shown = shownSrc != null && shownSrc === src;

  const reveal = useCallback((node: HTMLImageElement) => {
    if (node.naturalWidth <= 0) return;
    const current = node.getAttribute("src") ?? undefined;
    requestAnimationFrame(() => setShownSrc(current));
  }, []);

  const ref = useCallback(
    (node: HTMLImageElement | null) => {
      if (node?.complete) reveal(node);
    },
    [reveal],
  );

  return (
    <img
      {...rest}
      ref={ref}
      src={src}
      className={cn(
        "transition-opacity duration-[320ms] ease-in-out motion-reduce:opacity-100 motion-reduce:transition-none",
        shown ? "opacity-100" : "opacity-0",
        className,
      )}
      onLoad={(event) => {
        reveal(event.currentTarget);
        onLoad?.(event);
      }}
    />
  );
}
