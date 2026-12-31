/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import { cn } from "../lib/utils";
import {
  RadioGroup as UiRadioGroup,
  RadioGroupItem as UiRadioGroupItem,
} from "./radio-group";

/* ---------------------------------- Radio ---------------------------------- */

interface RadioGroupCtx {
  value?: string | number;
  disabled?: boolean;
  name?: string;
  optionType: "default" | "button";
  buttonStyle: "outline" | "solid";
  select: (next: string | number) => void;
}

const RadioCtx = createContext<RadioGroupCtx | null>(null);

export interface RadioProps extends Omit<
  ComponentProps<typeof UiRadioGroupItem>,
  "value" | "onChange" | "onClick" | "defaultChecked" | "style"
> {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  children?: ReactNode;
  value?: string | number;
  className?: string;
  style?: CSSProperties;
}

export function Radio({
  checked,
  defaultChecked,
  onChange,
  onClick,
  disabled,
  children,
  className,
  style,
  value: ownValue,
  id,
  ...rest
}: RadioProps) {
  const ctx = useContext(RadioCtx);
  const generatedId = useId();
  const radioId = id ?? generatedId;
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const fromCtx =
    ctx && ownValue !== undefined ? ctx.value === ownValue : undefined;
  const value = checked ?? fromCtx ?? inner;
  const isDisabled = disabled || ctx?.disabled;

  const itemNode = (
    <UiRadioGroupItem
      value={ctx ? String(ownValue ?? "") : "checked"}
      disabled={isDisabled}
      nativeButton
      render={<button type="button" id={radioId} />}
      onClick={() => {
        if (!ctx) {
          if (checked === undefined) setInner(true);
          onChange?.({
            target: { checked: true, value: ownValue },
          } as unknown as React.ChangeEvent<HTMLInputElement>);
        }
      }}
      {...rest}
    />
  );

  return (
    <span
      onClick={onClick}
      data-slot="radio"
      data-disabled={isDisabled ? "true" : undefined}
      className={cn(
        "group/radio inline-flex cursor-pointer items-center gap-2.5 text-sm text-foreground select-none",
        isDisabled && "pointer-events-none cursor-not-allowed opacity-50",
        className,
      )}
      style={style}
    >
      {ctx ? (
        itemNode
      ) : (
        <UiRadioGroup
          orientation="horizontal"
          value={value ? "checked" : ""}
          className="inline-flex gap-0"
        >
          {itemNode}
        </UiRadioGroup>
      )}
      {children ? (
        <label
          htmlFor={radioId}
          className={cn(
            "min-w-0 cursor-pointer text-left leading-5",
            isDisabled && "cursor-not-allowed",
          )}
        >
          {children}
        </label>
      ) : null}
    </span>
  );
}

Radio.Group = function RadioGroup({
  value,
  defaultValue,
  onChange,
  options,
  disabled,
  optionType = "default",
  buttonStyle = "outline",
  variant = "primary",
  orientation = "horizontal",
  size = "middle",
  name,
  "aria-label": ariaLabel,
  className,
  style,
  children,
}: {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: { target: { value: any } } & Record<string, any>) => void;
  options?: Array<
    | { label?: ReactNode; value?: string | number; disabled?: boolean }
    | string
    | number
  >;
  disabled?: boolean;
  optionType?: "default" | "button";
  buttonStyle?: "outline" | "solid";
  variant?: "primary" | "secondary";
  orientation?: "horizontal" | "vertical";
  size?: "small" | "middle" | "large";
  name?: string;
  "aria-label"?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;

  const select = (next: string | number) => {
    if (value === undefined) setInner(next);
    onChange?.({ target: { value: next } });
  };

  const ctx: RadioGroupCtx = {
    value: current,
    disabled,
    name,
    optionType,
    buttonStyle,
    select,
  };

  const optionValueMap = useMemo(() => {
    const map = new Map<string, string | number>();
    for (const option of options ?? []) {
      const val =
        typeof option === "object" && option !== null ? option.value : option;
      if (val !== undefined) map.set(String(val), val);
    }
    return map;
  }, [options]);

  const itemsNode = options
    ? options.map((option) => {
        const item =
          typeof option === "object" && option !== null
            ? option
            : { label: String(option), value: option };
        return optionType === "button" ? (
          <Radio.Button
            key={String(item.value)}
            value={item.value as string | number}
            disabled={disabled || item.disabled}
          >
            {item.label}
          </Radio.Button>
        ) : (
          <Radio
            key={String(item.value)}
            value={item.value as string | number}
            disabled={disabled || item.disabled}
          >
            {item.label}
          </Radio>
        );
      })
    : children;

  return (
    <RadioCtx.Provider value={ctx}>
      {optionType === "button" ? (
        <div
          role="radiogroup"
          aria-label={ariaLabel}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg bg-muted p-0.75 text-muted-foreground",
            size === "small"
              ? "h-8 text-xs"
              : size === "large"
                ? "h-10"
                : "h-9",
            className,
          )}
          style={style}
        >
          {itemsNode}
        </div>
      ) : (
        <UiRadioGroup
          name={name}
          aria-label={ariaLabel}
          disabled={disabled}
          variant={variant}
          orientation={orientation}
          value={current !== undefined ? String(current) : undefined}
          onValueChange={(nextStr) => {
            const key = String(nextStr);
            const raw = optionValueMap.get(key) ?? key;
            select(raw);
          }}
          className={className}
          style={style}
        >
          {itemsNode}
        </UiRadioGroup>
      )}
    </RadioCtx.Provider>
  );
};

Radio.Button = function RadioButton({
  value: ownValue,
  disabled,
  children,
  className,
  style,
}: {
  value?: string | number;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const ctx = useContext(RadioCtx);
  const active = ctx ? ctx.value === ownValue : false;
  const isDisabled = disabled || ctx?.disabled;
  const solid = ctx?.buttonStyle === "solid";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={isDisabled}
      onClick={() => {
        if (ownValue !== undefined) ctx?.select(ownValue);
      }}
      className={cn(
        "inline-flex h-[calc(100%-1px)] cursor-pointer items-center justify-center rounded-md border border-transparent px-2.5 py-1 text-sm font-medium transition-[color,box-shadow] outline-none focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12",
        active
          ? solid
            ? "bg-primary text-primary-foreground shadow-xs"
            : "bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30"
          : "text-muted-foreground hover:text-foreground",
        isDisabled && "pointer-events-none opacity-50",
        className,
      )}
      style={style}
    >
      {children}
    </button>
  );
};
