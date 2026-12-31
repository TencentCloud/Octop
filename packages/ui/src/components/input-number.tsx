import { forwardRef, useEffect, useState } from "react";
import { cn } from "../lib/utils";
import { ChevronDownIcon } from "./icons";
import { sizeHeight, statusClass, type InputNumberProps } from "./input-types";

export const InputNumber = forwardRef<HTMLInputElement, InputNumberProps>(
  function InputNumber(
    {
      value,
      onChange,
      min,
      max,
      step = 1,
      precision,
      controls = true,
      addonBefore,
      addonAfter,
      prefix,
      suffix,
      status,
      size = "middle",
      formatter,
      parser,
      style,
      className,
      disabled,
      placeholder,
      ...rest
    },
    ref,
  ) {
    const [draft, setDraft] = useState<string>(
      value === null || value === undefined ? "" : String(value),
    );
    const [focused, setFocused] = useState(false);

    useEffect(() => {
      if (!focused)
        setDraft(value === null || value === undefined ? "" : String(value));
    }, [value, focused]);

    const normalize = (next: number): number => {
      let result = next;
      if (min !== undefined) result = Math.max(min, result);
      if (max !== undefined) result = Math.min(max, result);
      if (precision !== undefined) {
        const factor = 10 ** precision;
        result = Math.round(result * factor) / factor;
      }
      return result;
    };

    const commit = (raw: string) => {
      const parsed = parser ? Number(parser(raw)) : Number(raw);
      if (raw.trim() === "" || Number.isNaN(parsed)) {
        onChange?.(null);
        setDraft("");
        return;
      }
      const next = normalize(parsed);
      setDraft(String(next));
      onChange?.(next);
    };

    const stepBy = (delta: number) => {
      const base =
        value === null || value === undefined || value === ""
          ? 0
          : Number(value);
      const next = normalize(base + delta);
      setDraft(String(next));
      onChange?.(next);
    };

    const displayValue = focused
      ? draft
      : (formatter?.(value ?? undefined) ??
        (value === null || value === undefined ? "" : String(value)));

    return (
      <div
        className={cn(
          "flex w-full items-stretch",
          addonBefore && "[&>div]:rounded-l-none",
          addonAfter && "[&>div]:rounded-r-none",
          className,
        )}
        style={style}
      >
        {addonBefore ? (
          <span className="flex items-center rounded-l-[8px] border border-r-0 border-input bg-muted px-3 text-sm text-muted-foreground">
            {addonBefore}
          </span>
        ) : null}
        <div
          className={cn(
            "flex w-full items-center gap-1 rounded-[8px] border border-input bg-background-primary-default shadow-(--shadow-surface) transition-[color,border-color,box-shadow,background-color] duration-150 hover:border-border-button-hover focus-within:border-(--border-strong) focus-within:ring-2 focus-within:ring-black/8 dark:focus-within:ring-white/12",
            controls ? "py-0.5 pr-0.5 pl-3" : "px-3",
            sizeHeight[size] ?? sizeHeight.middle,
            statusClass(status),
            disabled && "cursor-not-allowed opacity-50",
          )}
        >
          {prefix ? (
            <span className="shrink-0 text-muted-foreground">{prefix}</span>
          ) : null}
          <input
            ref={ref}
            inputMode="decimal"
            role="spinbutton"
            aria-valuenow={typeof value === "number" ? value : undefined}
            aria-valuemin={min ?? undefined}
            aria-valuemax={max ?? undefined}
            disabled={disabled}
            placeholder={placeholder}
            value={displayValue}
            onFocus={() => {
              setFocused(true);
              setDraft(
                value === null || value === undefined ? "" : String(value),
              );
            }}
            onBlur={() => {
              setFocused(false);
              commit(draft);
            }}
            onChange={(event) => {
              const raw = event.target.value;
              setDraft(raw);
              const parsed = parser ? Number(parser(raw)) : Number(raw);
              if (raw.trim() === "" || Number.isNaN(parsed)) {
                onChange?.(null);
                return;
              }
              const factor = 10 ** (precision ?? 0);
              onChange?.(
                precision === undefined
                  ? parsed
                  : Math.round(parsed * factor) / factor,
              );
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                commit(draft);
                (event.target as HTMLInputElement).blur();
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                stepBy(step);
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                stepBy(-step);
              }
            }}
            className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-inherit outline-none placeholder:text-muted-foreground"
            {...rest}
          />
          {suffix ? (
            <span className="shrink-0 text-muted-foreground">{suffix}</span>
          ) : null}
          {controls ? (
            <span className="flex shrink-0 flex-col self-stretch overflow-hidden rounded-sm border border-input">
              <button
                type="button"
                tabIndex={-1}
                aria-label="increase"
                disabled={disabled}
                onClick={() => stepBy(step)}
                className="flex min-h-0 w-4 flex-1 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ChevronDownIcon className="size-2.5 -rotate-180" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="decrease"
                disabled={disabled}
                onClick={() => stepBy(-step)}
                className="flex min-h-0 w-4 flex-1 items-center justify-center border-t border-input text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ChevronDownIcon className="size-2.5" />
              </button>
            </span>
          ) : null}
        </div>
        {addonAfter ? (
          <span className="flex items-center rounded-r-md border border-l-0 border-input bg-muted px-3 text-sm text-muted-foreground">
            {addonAfter}
          </span>
        ) : null}
      </div>
    );
  },
);
