import { Checkbox, Button } from "@/ui";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

interface ToolbarProps {
  workingRowsLength: number;
  allSelected: boolean;
  someSelected: boolean;
  selectedSize: number;
  dirty: boolean;
  saving: boolean;
  indeterminate: boolean;
  onToggleSelectAll: () => void;
  onRemoveSelected: () => void;
  onReset: () => void;
  onSave: () => void;
  className?: string;
}

export function Toolbar({
  workingRowsLength,
  allSelected,
  someSelected,
  selectedSize,
  dirty,
  saving,
  indeterminate,
  onToggleSelectAll,
  onRemoveSelected,
  onReset,
  onSave,
  className,
}: ToolbarProps) {
  const { t } = useTranslation();

  return (
    <div
      className={cn(
        "flex items-center justify-between border-b border-border bg-muted/50 px-6 py-3.5 transition-[background] duration-200 max-md:flex-wrap max-md:gap-2 max-md:px-3 max-md:py-2.5",
        className,
      )}
    >
      <div className="flex items-center gap-2.5 max-md:w-full max-md:justify-between">
        {workingRowsLength > 0 && (
          <Checkbox
            checked={allSelected}
            indeterminate={indeterminate}
            onChange={onToggleSelectAll}
          />
        )}
        <span className="text-[13px] text-muted-foreground select-none">
          {someSelected
            ? `${selectedSize} ${t("environments.of")} ${workingRowsLength} ${t(
                "environments.selected",
              )}`
            : `${workingRowsLength} ${
                workingRowsLength !== 1
                  ? t("environments.variables")
                  : t("environments.variable")
              }`}
        </span>
      </div>

      <div className="flex items-center gap-2 max-md:w-full max-md:justify-end">
        {someSelected && (
          <Button
            danger
            size="small"
            icon={<Trash2 size={14} />}
            onClick={onRemoveSelected}
            disabled={saving}
          >
            {t("common.delete")} ({selectedSize})
          </Button>
        )}
        {dirty && (
          <>
            <Button size="small" onClick={onReset} disabled={saving}>
              {t("common.reset")}
            </Button>
            <Button
              type="primary"
              size="small"
              loading={saving}
              onClick={onSave}
            >
              {t("common.save")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
