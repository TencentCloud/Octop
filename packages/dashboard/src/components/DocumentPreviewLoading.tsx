import { clamp } from "es-toolkit";

/**
 * Shared full-area loading state for document previews (PDF / Office / Markdown).
 * Prefer Spin + short tip over blank white canvases while bytes parse or pages paint.
 */

import { Progress, Spin, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";

export type DocumentPreviewLoadingPhase = "file" | "parse" | "render";

interface DocumentPreviewLoadingProps {
  phase?: DocumentPreviewLoadingPhase;
  className?: string;
  /** Stretch to fill the preview host (default true). */
  fill?: boolean;
  /** Optional download percent (0-100) while bytes stream in. */
  percent?: number | null;
}

export default function DocumentPreviewLoading({
  phase = "file",
  className,
  fill = true,
  percent = null,
}: DocumentPreviewLoadingProps) {
  const { t } = useTranslation();
  const tip =
    phase === "parse"
      ? t("workspace.previewParsingDocument", "Parsing document…")
      : phase === "render"
        ? t("workspace.previewRenderingPages", "Loading document…")
        : t("workspace.previewLoadingFile", "Loading file…");
  const showPercent =
    phase === "file" && typeof percent === "number" && Number.isFinite(percent);

  return (
    <div
      className={cn(
        "box-border flex flex-col items-center justify-center gap-3 bg-card px-4 py-6 text-muted-foreground",
        fill && "h-full min-h-50 w-full flex-1 self-stretch",
        className,
      )}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <Spin size="large" />
      <p className="m-0 max-w-[28em] text-center text-[13px] leading-normal text-foreground/80">
        {tip}
      </p>
      {showPercent ? (
        <Progress
          percent={clamp(Math.round(percent), 0, 100)}
          size="small"
          className="m-0 w-[min(240px,70%)]"
          aria-label={tip}
        />
      ) : null}
    </div>
  );
}
