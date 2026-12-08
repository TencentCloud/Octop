import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

interface AddButtonProps {
  onClick: () => void;
  className?: string;
}

export function AddButton({ onClick, className }: AddButtonProps) {
  const { t } = useTranslation();

  return (
    <div
      className={cn(
        "flex border-t border-border bg-muted/50 px-6 py-3.5 transition-[background] duration-200 max-md:p-3",
        className,
      )}
    >
      <button
        className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-input bg-transparent px-5 py-2 text-[13px] text-muted-foreground transition-all duration-150 hover:border-primary hover:bg-primary/10 hover:text-primary [&_svg]:text-base"
        onClick={onClick}
        title={t("environments.addVariable")}
      >
        <Plus size={16} />
        <span>{t("environments.addVariable")}</span>
      </button>
    </div>
  );
}
