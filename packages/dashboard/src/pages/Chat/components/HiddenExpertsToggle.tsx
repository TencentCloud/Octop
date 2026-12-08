import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { cn } from "@octop/ui";

const SIDE_COL_CLASS = "flex min-w-4 flex-[1_1_0] items-center";

/** Centered disclosure for the hidden-expert group in the chat nav. */
export default function HiddenExpertsToggle({
  expanded,
  count,
  onToggle,
}: {
  expanded: boolean;
  count: number;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="m-0 flex w-full cursor-pointer items-center rounded-[10px] border-0 bg-transparent px-2 py-[7px] text-[12px] leading-[1.3] font-normal text-muted-foreground transition-[background,color] duration-150 hover:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] hover:text-muted-foreground"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <span className={SIDE_COL_CLASS} aria-hidden />
      <span className="min-w-0 flex-[0_1_auto] text-center whitespace-nowrap">
        {expanded
          ? t("chat.expertListHiddenCollapse")
          : t("chat.expertListHidden", { count })}
      </span>
      <span className={SIDE_COL_CLASS}>
        <ChevronDown
          size={14}
          strokeWidth={2}
          aria-hidden
          className={cn(
            "ml-0.5 block transition-transform duration-150 ease-[ease]",
            expanded && "rotate-180",
          )}
        />
      </span>
    </button>
  );
}
