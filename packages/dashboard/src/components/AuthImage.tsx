import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useAuthImageSrc } from "../hooks/useAuthImageSrc";

interface AuthImageProps {
  url: string;
  alt?: string;
  className?: string;
}

/** Image that loads JWT-protected API URLs via authenticated blob fetch. */
export default function AuthImage({
  url,
  alt = "",
  className,
}: AuthImageProps) {
  const { t } = useTranslation();
  const { src, loadState } = useAuthImageSrc(url, alt);

  if (loadState === "loading") {
    return (
      <div
        className={cn(
          "flex items-center justify-center bg-foreground/8 text-[11px] text-muted-foreground",
          className,
        )}
        aria-hidden
      />
    );
  }

  if (loadState === "error" || !src) {
    return (
      <div
        className={cn(
          "flex items-center justify-center bg-destructive/12 text-[11px] text-muted-foreground",
          className,
        )}
        role="img"
        aria-label={alt || t("chat.imageLoadFailed")}
      />
    );
  }

  return <img src={src} alt={alt} className={className} />;
}
