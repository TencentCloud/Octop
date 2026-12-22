import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@octop/ui";

export type ContextChipVariant =
  | "skill"
  | "connector"
  | "knowledge"
  | "expert"
  | "model";

const VARIANT_BOX_CLASS: Record<ContextChipVariant, string> = {
  skill: "bg-background",
  connector: "bg-background",
  knowledge: "bg-background",
  expert: "bg-background",
  model: "bg-background",
};

const VARIANT_ICON_CLASS: Record<ContextChipVariant, string> = {
  skill:
    "rounded-full bg-[rgba(124,58,237,0.14)] text-[#6d28d9] text-[11px] font-semibold",
  connector: "rounded-[4px] overflow-hidden",
  knowledge: "rounded-full bg-[rgba(14,165,233,0.14)] text-[#0284c7]",
  expert: "",
  model:
    "rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-primary",
};

const VARIANT_LABEL_CLASS: Record<ContextChipVariant, string> = {
  skill: "text-[#6d28d9]",
  connector: "text-[#1d4ed8]",
  knowledge: "text-[#0369a1]",
  expert: "text-[#4338ca]",
  model: "text-primary",
};

const VARIANT_REMOVE_CLASS: Record<ContextChipVariant, string> = {
  skill:
    "text-[rgba(109,40,217,0.55)] hover:text-[#6d28d9] hover:bg-[rgba(124,58,237,0.12)]",
  connector:
    "text-[rgba(29,78,216,0.55)] hover:text-[#1d4ed8] hover:bg-[rgba(37,99,235,0.12)]",
  knowledge:
    "text-[rgba(3,105,161,0.55)] hover:text-[#0369a1] hover:bg-[rgba(14,165,233,0.12)]",
  expert:
    "text-[rgba(67,56,202,0.55)] hover:text-[#4338ca] hover:bg-[rgba(99,102,241,0.12)]",
  model:
    "text-[color-mix(in_srgb,var(--primary)_55%,transparent)] hover:text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
};

interface ContextChipProps {
  variant: ContextChipVariant;
  icon: ReactNode;
  label: string;
  onRemove?: () => void;
  /** Smaller read-only chips above user messages in history. */
  compact?: boolean;
}

export default function ContextChip({
  variant,
  icon,
  label,
  onRemove,
  compact = false,
}: ContextChipProps) {
  return (
    <div
      className={cn(
        "octop-chip-in relative inline-flex h-[26px] max-w-50 shrink-0 items-center gap-1.25 rounded-full border border-border bg-background py-0 pr-6 pl-1.5 transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
        VARIANT_BOX_CLASS[variant],
        compact &&
          "group/chip-compact h-6 max-w-45 gap-1 border-transparent! bg-(--fn-bg-subtle,rgba(0,0,0,0.025))! px-2.5 py-0",
      )}
    >
      <span
        className={cn(
          "inline-flex size-4.5 shrink-0 items-center justify-center leading-none",
          VARIANT_ICON_CLASS[variant],
          compact &&
            "size-4 bg-transparent! font-medium text-(--fn-text-tertiary,#94a3b8)!",
        )}
      >
        {icon}
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] font-medium",
          VARIANT_LABEL_CLASS[variant],
          compact &&
            "flex-initial text-[11px] font-normal text-(--fn-text-tertiary,#94a3b8)!",
        )}
      >
        {label}
      </span>
      {onRemove ? (
        <button
          type="button"
          className={cn(
            "absolute top-1/2 right-[3px] inline-flex size-4.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 leading-none opacity-55 transition-[opacity,background,color] duration-150 hover:opacity-100",
            VARIANT_REMOVE_CLASS[variant],
          )}
          onClick={onRemove}
          aria-label={label}
        >
          <X size={12} />
        </button>
      ) : null}
    </div>
  );
}
