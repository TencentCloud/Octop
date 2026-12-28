import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { Input as UiInput } from "./input-primitive";
import { cn } from "../lib/utils";
import { XIcon } from "./icons";
import {
  sizeHeight,
  statusClass,
  type InputNumberProps,
  type InputProps,
  type InputRef,
  type SearchProps,
  type TextAreaProps,
} from "./input-types";
import { InputNumber } from "./input-number";
import {
  TextArea,
  createPasswordComponent,
  createSearchComponent,
} from "./input-variants";

export type {
  InputRef,
  InputProps,
  TextAreaProps,
  SearchProps,
  InputNumberProps,
};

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
          "border border-input shadow-(--shadow-surface)",
        borderless &&
          "border border-transparent bg-transparent px-1 shadow-none dark:bg-transparent",
        filled &&
          "border border-transparent bg-muted shadow-none dark:bg-muted",
        underlined &&
          "rounded-none border-0 border-b border-input bg-transparent px-0 shadow-none dark:bg-transparent",
        !borderless &&
          "focus-within:border-(--border-strong) focus-within:ring-1 focus-within:ring-black/18 dark:focus-within:ring-white/22",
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

  return addonBefore || addonAfter ? (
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
});

InputInner.displayName = "Input";

const Password = createPasswordComponent(InputInner);
const Search = createSearchComponent(InputInner);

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
