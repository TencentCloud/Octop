/**
 * LoadingState — finnie-equivalent loading/error pane.
 *
 * Identical to finnie's
 * ``dashboard/src/pages/Settings/Models/components/sections/LoadingState.tsx``
 * except labels are translated via i18n.
 */
import { Button } from "@/ui";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

interface LoadingStateProps {
  message: string;
  error?: boolean;
  onRetry?: () => void;
  className?: string;
}

export function LoadingState({
  message,
  error,
  onRetry,
  className,
}: LoadingStateProps) {
  const { t } = useTranslation();
  return (
    <div
      className={cn("p-[60px] text-center max-md:px-4 max-md:py-10", className)}
    >
      <span
        className="text-muted-foreground"
        style={{ color: error ? "var(--destructive)" : undefined }}
      >
        {message}
      </span>
      {error && onRetry && (
        <Button onClick={onRetry} style={{ marginTop: 12 }}>
          {t("models.retry")}
        </Button>
      )}
    </div>
  );
}
