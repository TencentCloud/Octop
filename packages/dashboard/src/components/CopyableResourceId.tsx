import { useCallback } from "react";
import { Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { message } from "@/utils/message";
import { copyText } from "@/utils/copyText";

type CopyableResourceIdProps = {
  label: string;
  value: string;
  copyTitle?: string;
  className?: string;
  /** Match surrounding meta text (e.g. creator line). */
  inline?: boolean;
  /** Inline: show only the value, without the `label:` prefix. */
  valueOnly?: boolean;
};

export function CopyableResourceId({
  label,
  value,
  copyTitle,
  className,
  inline = false,
  valueOnly = false,
}: CopyableResourceIdProps) {
  const { t } = useTranslation();

  const copy = useCallback(async () => {
    const ok = await copyText(value);
    if (ok) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  }, [t, value]);

  return (
    <Tooltip title={copyTitle ?? t("common.copy")}>
      <button
        type="button"
        className={cn(
          inline
            ? "m-0 inline-flex max-w-full cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-xs leading-[1.5715] text-muted-foreground transition-colors duration-150 hover:text-foreground/80"
            : "group m-0 flex max-w-full cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-muted-foreground transition-colors duration-150 hover:text-foreground/80",
          className,
        )}
        onClick={() => void copy()}
      >
        <span
          className={
            inline
              ? "min-w-0 truncate"
              : "shrink-0 text-[10px] font-medium tracking-[0.04em] uppercase opacity-75"
          }
        >
          {inline ? (valueOnly ? value : `${label}: ${value}`) : label}
        </span>
        {!inline ? (
          <span className="truncate font-mono text-[11px] text-foreground/80 transition-colors duration-150 group-hover:text-foreground">
            {value}
          </span>
        ) : null}
        <Copy
          size={inline ? 12 : 11}
          className={inline ? "shrink-0 opacity-55" : "shrink-0 opacity-50"}
          aria-hidden
        />
      </button>
    </Tooltip>
  );
}
