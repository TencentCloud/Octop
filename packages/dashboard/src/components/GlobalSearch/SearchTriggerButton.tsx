import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { isMacPlatform } from "../../utils/railShortcuts";
import { openGlobalSearch } from "./globalSearchSession";

export interface SearchTriggerButtonProps {
  variant?: "sidebar" | "minimal";
  hasTrailing?: boolean;
  className?: string;
}

export default function SearchTriggerButton({
  variant = "sidebar",
  hasTrailing = false,
  className,
}: SearchTriggerButtonProps) {
  const { t } = useTranslation();
  const shortcut = isMacPlatform() ? "⌘K" : "Ctrl+K";
  const isMinimal = variant === "minimal";
  return (
    <button
      type="button"
      className={cn(
        "group relative flex w-full cursor-pointer items-center border-0 bg-transparent p-0 text-left outline-none",
        className,
      )}
      data-octop-no-drag
      data-search-trigger="true"
      onClick={() => openGlobalSearch()}
      aria-label={t("chat.globalSearch.open", "打开全局搜索")}
    >
      <Search
        size={14}
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
        strokeWidth={2}
      />
      <span
        data-search-trigger-box="true"
        className={cn(
          "box-border flex w-full min-w-0 items-center justify-between gap-2 text-[13px] leading-none transition-[border-color,box-shadow] duration-150",
          isMinimal
            ? "h-8 rounded-[9px] border border-input bg-card pr-2.5 pl-8 shadow-(--shadow-surface) group-hover:border-(--border-strong) group-focus-visible:border-(--border-strong) group-focus-visible:ring-[3px] group-focus-visible:ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)]"
            : "h-9 rounded-[10px] border border-foreground/8 bg-background pr-2.5 pl-8.5 shadow-none group-hover:border-(--border-strong) group-focus-visible:border-(--border-strong) group-focus-visible:ring-2 group-focus-visible:ring-[color-mix(in_srgb,var(--focus-accent)_14%,transparent)]",
          hasTrailing && "pr-9",
        )}
      >
        <span className="min-w-0 truncate font-normal text-muted-foreground/80">
          {t("chat.globalSearch.trigger", "搜索会话或文件")}
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-[11px] leading-none text-muted-foreground/75"
        >
          {shortcut}
        </span>
      </span>
    </button>
  );
}
