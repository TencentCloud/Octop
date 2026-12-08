import { useTranslation } from "react-i18next";
import { KeyRound } from "lucide-react";
import { cn } from "@octop/ui";

interface EmptyStateProps {
  className?: string;
}

export function EmptyState({ className }: EmptyStateProps) {
  const { t } = useTranslation();

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 px-6 py-12 text-sm text-muted-foreground",
        className,
      )}
    >
      <span className="flex items-center justify-center text-muted-foreground opacity-45">
        <KeyRound size={36} strokeWidth={1.2} />
      </span>
      <span>{t("environments.noVariables")}</span>
    </div>
  );
}
