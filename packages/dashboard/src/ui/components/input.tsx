import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import {
  Button as UiButton,
  Input as UiInput,
  Textarea as UiTextarea,
} from "@octop/ui";

import { cn } from "../lib/utils";
import {
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  LoadingIcon,
  SearchIcon,
  XIcon,
} from "./icons";

type Size = "small" | "middle" | "large";
type Status = "error" | "warning" | undefined;

/* shadcn/ui default control height is h-9 with `text-sm`; the compact `sm`
   variant is h-8 / `text-xs`. */
const sizeHeight: Record<Size, string> = {
  small: "h-8 text-xs",
  middle: "h-9 text-sm",
  large: "h-10 text-sm",
};

function statusClass(status: Status) {
  if (status === "error")
    return "border-destructive focus-visible:border-destructive focus-visible:ring-destructive/20";
  if (status === "warning")
    return "border-warning focus-visible:border-warning focus-visible:ring-warning/20";
  return "";
}

export interface InputRef {
  focus: () => void;
  blur: () => void;
  input: HTMLInputElement | null;
  nativeElement: HTMLInputElement | HTMLTextAreaElement | null;
  select: () => void;
}

export interface InputProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "size" | "prefix" | "onChange"
  > {
  size?: Size;
  status?: Status;
  prefix?: ReactNode;
  suffix?: ReactNode;
  addonBefore?: ReactNode;
  addonAfter?: ReactNode;
  allowClear?: boolean | { clearIcon?: ReactNode };
  bordered?: boolean;
  variant?: "outlined" | "borderless" | "filled" | "underlined";
  onPressEnter?: (event: KeyboardEvent<HTMLInputElement>) => void;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onClear?: () => void;
  showCount?:
    | boolean
    | {
        formatter?: (info: {
          value: string;
          count: number;
          maxLength?: number;
        }) => ReactNode;
      };
  count?: {
    show?:
      | boolean
      | ((args: {
          value: string;
          count: number;
          maxLength?: number;
        }) => ReactNode);
    max?: number;
  };
  rootClassName?: string;
}

const InputInner = forwardRef<InputRef, InputProps>(function InputInner(
  {
    size = "middle",
    status,
    prefix,
    suffix,
    addonBefore,
    addonAfter,
    allowClear,
    bordered = true,
    variant,
    onPressEnter,
    onChange,
    onClear,
    showCount,
    count,
    className,
    rootClassName,
    disabled,
    value,
    defaultValue,
    maxLength,
    style,
    ...rest
  },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [innerValue, setInnerValue] = useState(
    value === undefined ? String(defaultValue ?? "") : "",
  );
  const currentValue = value === undefined ? innerValue : String(value ?? "");
  const borderless = variant === "borderless" || bordered === false;
  const filled = variant === "filled";
  const underlined = variant === "underlined";
  const showCountEnabled = Boolean(showCount || count?.show);
  const max = maxLength ?? count?.max;

  // No deps: the handle only reads `inputRef` at call time, so re-attaching it
  // every render would churn consumers' refs (and their callbacks) for nothing.
  useImperativeHandle(
    ref,
    () => ({
      focus: () => inputRef.current?.focus(),
      blur: () => inputRef.current?.blur(),
      select: () => inputRef.current?.select(),
      get input() {
        return inputRef.current;
      },
      get nativeElement() {
        return inputRef.current;
      },
    }),
    [],
  );

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (value === undefined) setInnerValue(event.target.value);
    onChange?.(event);
  };

  const clearable = allowClear && currentValue.length > 0 && !disabled;
  const clearIcon =
    typeof allowClear === "object" && allowClear?.clearIcon ? (
      allowClear.clearIcon
    ) : (
      <XIcon className="size-3.5" />
    );

  const hasDecorations = Boolean(
    prefix ||
      suffix ||
      allowClear ||
      addonBefore ||
      addonAfter ||
      (showCountEnabled && showCount !== false) ||
      borderless ||
      filled ||
      underlined ||
      status,
  );

  if (!hasDecorations) {
    return (
      <UiInput
        ref={inputRef}
        value={currentValue}
        disabled={disabled}
        maxLength={max}
        onChange={handleChange}
        onKeyDown={(event) => {
          if (event.key === "Enter") onPressEnter?.(event);
          rest.onKeyDown?.(event);
        }}
        className={cn(
          sizeHeight[size] ?? sizeHeight.middle,
          rootClassName,
          className,
        )}
        style={style}
        {...rest}
      />
    );
  }

  const control = (
    <div
      className={cn(
        "group/input relative flex w-full items-center gap-2 bg-card px-3 transition-[color,border-color,box-shadow,background-color] duration-150 dark:bg-card",
        size === "small" ? "rounded-[9px]" : "rounded-[10px]",
        sizeHeight[size] ?? sizeHeight.middle,
        !borderless &&
          !underlined &&
          !filled &&
          "border border-input shadow-[var(--shadow-surface)]",
        borderless &&
          "border border-transparent bg-transparent px-1 shadow-none dark:bg-transparent",
        filled &&
          "border border-transparent bg-muted shadow-none dark:bg-muted",
        underlined &&
          "rounded-none border-0 border-b border-input bg-transparent px-0 shadow-none dark:bg-transparent",
        !borderless &&
          "focus-within:border-[var(--border-strong)] focus-within:ring-[3px] focus-within:ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)]",
        statusClass(status),
        disabled && "cursor-not-allowed opacity-50",
        !addonBefore && !addonAfter && rootClassName,
        className,
      )}
      style={addonBefore || addonAfter ? undefined : style}
    >
      {prefix ? (
        <span className="flex shrink-0 items-center text-muted-foreground [&_svg]:size-4">
          {prefix}
        </span>
      ) : null}
      <input
        ref={inputRef}
        value={currentValue}
        disabled={disabled}
        maxLength={max}
        onChange={handleChange}
        onKeyDown={(event) => {
          if (event.key === "Enter") onPressEnter?.(event);
        }}
        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-inherit outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        {...rest}
      />
      {clearable ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label="clear"
          onClick={() => {
            if (value === undefined) setInnerValue("");
            onClear?.();
            onChange?.({
              target: { value: "" },
            } as ChangeEvent<HTMLInputElement>);
          }}
          className="flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {clearIcon}
        </button>
      ) : null}
      {suffix ? (
        <span className="flex shrink-0 items-center text-muted-foreground [&_svg]:size-4">
          {suffix}
        </span>
      ) : null}
      {showCountEnabled && showCount !== false ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {currentValue.length}
          {max ? ` / ${max}` : ""}
        </span>
      ) : null}
    </div>
  );

  const withAddons =
    addonBefore || addonAfter ? (
      <div
        className={cn("flex w-full items-stretch", rootClassName)}
        style={style}
      >
        {addonBefore ? (
          <span className="flex items-center rounded-l-md border border-r-0 border-input bg-muted px-3 text-sm text-muted-foreground">
            {addonBefore}
          </span>
        ) : null}
        <div
          className={cn(
            "min-w-0 flex-1",
            addonBefore && "[&>div]:rounded-l-none",
            addonAfter && "[&>div]:rounded-r-none",
          )}
        >
          {control}
        </div>
        {addonAfter ? (
          <span className="flex items-center rounded-r-md border border-l-0 border-input bg-muted px-3 text-sm text-muted-foreground">
            {addonAfter}
          </span>
        ) : null}
      </div>
    ) : (
      control
    );

  return withAddons;
});

InputInner.displayName = "Input";

/* ---------------------------------- TextArea --------------------------------- */

export interface TextAreaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange"> {
  autoSize?: boolean | { minRows?: number; maxRows?: number };
  showCount?: boolean;
  status?: Status;
  size?: Size;
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onPressEnter?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}

const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  function TextArea(
    {
      autoSize,
      showCount,
      status,
      size = "middle",
      className,
      onChange,
      value,
      defaultValue,
      maxLength,
      onPressEnter,
      ...rest
    },
    ref,
  ) {
    const innerRef = useRef<HTMLTextAreaElement>(null);
    const [innerValue, setInnerValue] = useState(String(defaultValue ?? ""));
    const currentValue = value === undefined ? innerValue : String(value ?? "");
    useImperativeHandle(ref, () => innerRef.current as HTMLTextAreaElement, []);

    const resize = useCallback(() => {
      const node = innerRef.current;
      if (!node || !autoSize) return;
      const config = typeof autoSize === "object" ? autoSize : {};
      const lineHeight = 20;
      const minRows = config.minRows ?? 2;
      const maxRows = config.maxRows ?? 8;
      node.style.height = "auto";
      const next = Math.min(
        Math.max(node.scrollHeight, minRows * lineHeight + 18),
        maxRows * lineHeight + 18,
      );
      node.style.height = `${next}px`;
    }, [autoSize]);

    useEffect(() => {
      resize();
    }, [resize, currentValue]);

    return (
      <div className="relative w-full">
        <UiTextarea
          ref={innerRef}
          value={currentValue}
          maxLength={maxLength}
          onChange={(event) => {
            if (value === undefined) setInnerValue(event.target.value);
            onChange?.(event);
            resize();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) onPressEnter?.(event);
            rest.onKeyDown?.(event);
          }}
          className={cn(
            "resize-y text-sm leading-5",
            autoSize && "resize-none overflow-y-auto",
            size === "small" && "text-xs",
            statusClass(status),
            showCount && "pb-5",
            className,
          )}
          {...rest}
        />
        {showCount ? (
          <span className="pointer-events-none absolute bottom-1.5 right-2 text-xs tabular-nums text-muted-foreground">
            {currentValue.length}
            {maxLength ? ` / ${maxLength}` : ""}
          </span>
        ) : null}
      </div>
    );
  },
);

/* --------------------------------- Password -------------------------------- */

const Password = forwardRef<
  InputRef,
  InputProps & { visibilityToggle?: boolean }
>(function Password({ visibilityToggle = true, suffix, ...rest }, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <InputInner
      ref={ref}
      type={visible ? "text" : "password"}
      suffix={
        visibilityToggle ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={visible ? "hide password" : "show password"}
            onClick={() => setVisible((prev) => !prev)}
            className="flex size-4 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
          >
            {visible ? (
              <EyeOffIcon className="size-4" />
            ) : (
              <EyeIcon className="size-4" />
            )}
          </button>
        ) : (
          suffix
        )
      }
      {...rest}
    />
  );
});

/* ---------------------------------- Search --------------------------------- */

export interface SearchProps extends InputProps {
  onSearch?: (
    value: string,
    event?: MouseEvent<HTMLElement> | KeyboardEvent<HTMLInputElement>,
    info?: { source?: "input" | "clear" },
  ) => void;
  enterButton?: ReactNode | boolean;
  loading?: boolean;
}

const Search = forwardRef<InputRef, SearchProps>(function Search(
  {
    onSearch,
    enterButton,
    loading,
    onPressEnter,
    value,
    defaultValue,
    ...rest
  },
  ref,
) {
  const innerRef = useRef<InputRef>(null);
  useImperativeHandle(ref, () => innerRef.current as InputRef, []);
  const triggerSearch = (
    event?: MouseEvent<HTMLElement> | KeyboardEvent<HTMLInputElement>,
  ) => {
    const next = value ?? innerRef.current?.input?.value ?? "";
    onSearch?.(String(next ?? ""), event, { source: "input" });
  };

  return (
    <InputInner
      ref={innerRef}
      value={value}
      defaultValue={defaultValue}
      onPressEnter={(event) => {
        onPressEnter?.(event);
        triggerSearch(event);
      }}
      suffix={
        enterButton ? undefined : (
          <button
            type="button"
            aria-label="search"
            onClick={(event) => triggerSearch(event)}
            className="flex size-4 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
          >
            {loading ? (
              <LoadingIcon className="size-3.5 animate-spin" />
            ) : (
              <SearchIcon className="size-3.5" />
            )}
          </button>
        )
      }
      {...rest}
      addonAfter={
        enterButton ? (
          <UiButton
            type="button"
            variant="default"
            size="sm"
            onClick={(event) => triggerSearch(event)}
            className="h-full rounded-l-none rounded-r-md px-3"
          >
            {loading ? (
              <LoadingIcon className="size-3.5 animate-spin" />
            ) : enterButton === true ? (
              <SearchIcon className="size-3.5" />
            ) : (
              enterButton
            )}
          </UiButton>
        ) : undefined
      }
    />
  );
});

/* -------------------------------- InputNumber ------------------------------ */

export interface InputNumberProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "size" | "value" | "onChange" | "prefix"
  > {
  value?: number | string | null;
  onChange?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  controls?: boolean;
  addonBefore?: ReactNode;
  addonAfter?: ReactNode;
  prefix?: ReactNode;
  suffix?: ReactNode;
  status?: Status;
  size?: Size;
  formatter?: (value: number | string | undefined) => string;
  parser?: (value: string) => number | string;
  stringMode?: boolean;
  keyboard?: boolean;
  decimalSeparator?: string;
}

const InputNumber = forwardRef<HTMLInputElement, InputNumberProps>(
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
      : formatter?.(value ?? undefined) ??
        (value === null || value === undefined ? "" : String(value));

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
          <span className="flex items-center rounded-l-md border border-r-0 border-input bg-muted px-3 text-sm text-muted-foreground">
            {addonBefore}
          </span>
        ) : null}
        <div
          className={cn(
            "flex w-full items-center gap-1 rounded-md border border-input bg-transparent shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30",
            // Stepper sits in a uniform inset so its top, bottom, and right
            // gaps match. Text keeps the same left padding as other inputs.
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
            // antd exposes the number box as a spinbutton; a bare text input
            // would be announced as an ordinary text field.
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
              // antd reports every keystroke so a controlled parent re-renders
              // with the typed value; clamping to min/max waits for blur.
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

/* ---------------------------------- Export --------------------------------- */

/* Thin forwardRef wrappers keep JSX attribute contextual typing intact while
   still accepting `ref` as a real React ref (not a plain prop). Passing `ref`
   through props on a plain function component swallows it: React logs
   `ref is not a prop` and the caller's ref stays null. */
const InputRoot = forwardRef<InputRef, InputProps>(
  function InputRoot(props, ref) {
    return <InputInner {...props} ref={ref} />;
  },
);

const TextAreaRoot = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  function TextAreaRoot(props, ref) {
    return <TextArea {...props} ref={ref} />;
  },
);

const PasswordRoot = forwardRef<
  InputRef,
  InputProps & { visibilityToggle?: boolean }
>(function PasswordRoot(props, ref) {
  return <Password {...props} ref={ref} />;
});

const SearchRoot = forwardRef<InputRef, SearchProps>(
  function SearchRoot(props, ref) {
    return <Search {...props} ref={ref} />;
  },
);

const InputNumberRoot = forwardRef<HTMLInputElement, InputNumberProps>(
  function InputNumberRoot(props, ref) {
    return <InputNumber {...props} ref={ref} />;
  },
);

const Input = Object.assign(InputRoot, {
  TextArea: TextAreaRoot,
  Password: PasswordRoot,
  Search: SearchRoot,
});

export {
  Input,
  TextAreaRoot as TextArea,
  PasswordRoot as Password,
  SearchRoot as Search,
  InputNumberRoot as InputNumber,
};
export default Input;
