/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { cn } from "../lib/utils";
import {
  Checkbox as UiCheckbox,
  RadioGroup as UiRadioGroup,
  RadioGroupItem as UiRadioGroupItem,
  Switch as UiSwitch,
} from "@octop/ui";

/* --------------------------------- Switch ---------------------------------- */

export function Switch({
  checked,
  defaultChecked,
  onChange,
  onClick,
  disabled,
  loading,
  size = "default",
  checkedChildren,
  unCheckedChildren,
  className,
  style,
  id,
  ...rest
}: {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean, event: React.MouseEvent) => void;
  onClick?: (checked: boolean, event: React.MouseEvent) => void;
  disabled?: boolean;
  loading?: boolean;
  size?: "default" | "small";
  checkedChildren?: ReactNode;
  unCheckedChildren?: ReactNode;
  className?: string;
  style?: CSSProperties;
  id?: string;
  [key: string]: any;
}) {
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const value = checked ?? inner;
  const hasLabels = Boolean(checkedChildren || unCheckedChildren);
  const buttonRenderProps = id
    ? {
        render: <button type="button" id={id} />,
        nativeButton: true as const,
      }
    : {};

  const uiSize = size === "small" ? "sm" : "md";

  if (!hasLabels) {
    return (
      <UiSwitch
        checked={value}
        disabled={disabled}
        loading={loading}
        size={uiSize}
        onCheckedChange={(next, details) => {
          if (checked === undefined) setInner(next);
          const ev = details.event as unknown as React.MouseEvent;
          onChange?.(next, ev);
          onClick?.(next, ev);
        }}
        className={className}
        style={style}
        {...buttonRenderProps}
        {...rest}
      />
    );
  }

  return (
    <UiSwitch
      checked={value}
      disabled={disabled}
      loading={loading}
      size={uiSize}
      onCheckedChange={(next, details) => {
        if (checked === undefined) setInner(next);
        const ev = details.event as unknown as React.MouseEvent;
        onChange?.(next, ev);
        onClick?.(next, ev);
      }}
      className={cn(hasLabels && "w-auto min-w-11 px-1 gap-1", className)}
      style={style}
      {...buttonRenderProps}
      {...rest}
    >
      <span
        className={cn(
          "text-[10px] font-medium leading-none select-none",
          value ? "text-(--primary-foreground)" : "text-muted-foreground",
        )}
      >
        {value ? checkedChildren : unCheckedChildren}
      </span>
    </UiSwitch>
  );
}

/* -------------------------------- Checkbox --------------------------------- */

interface CheckboxGroupCtx {
  values: Array<string | number>;
  disabled?: boolean;
  toggle: (key: string | number, checked: boolean) => void;
}

const CheckboxCtx = createContext<CheckboxGroupCtx | null>(null);

export interface CheckboxProps {
  checked?: boolean;
  defaultChecked?: boolean;
  indeterminate?: boolean;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  value?: string | number;
  name?: string;
  [key: string]: any;
}

export function Checkbox({
  checked,
  defaultChecked,
  indeterminate,
  onChange,
  onClick,
  disabled,
  children,
  className,
  style,
  value: ownValue,
  ...rest
}: CheckboxProps) {
  const ctx = useContext(CheckboxCtx);
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const fromCtx =
    ctx && ownValue !== undefined ? ctx.values.includes(ownValue) : undefined;
  const value = checked ?? fromCtx ?? inner;
  const isDisabled = disabled || ctx?.disabled;

  return (
    <label
      onClick={onClick}
      data-slot="checkbox-label"
      className={cn(
        "inline-flex cursor-pointer items-center gap-2 text-sm text-foreground",
        isDisabled && "cursor-not-allowed opacity-50",
        className,
      )}
      style={style}
    >
      <UiCheckbox
        checked={value}
        indeterminate={Boolean(indeterminate) && !value}
        disabled={isDisabled}
        onCheckedChange={(next) => {
          if (ctx && ownValue !== undefined) ctx.toggle(ownValue, next);
          else if (checked === undefined) setInner(next);
          onChange?.({
            target: { checked: next, value: ownValue },
          } as unknown as React.ChangeEvent<HTMLInputElement>);
        }}
        {...rest}
      />
      {children ? <span className="min-w-0 text-left">{children}</span> : null}
    </label>
  );
}

Checkbox.Group = function CheckboxGroup({
  value,
  defaultValue,
  onChange,
  options,
  disabled,
  className,
  style,
  children,
}: {
  value?: Array<string | number>;
  defaultValue?: Array<string | number>;
  onChange?: (values: any[]) => void;
  options?: Array<
    | { label?: ReactNode; value?: string | number; disabled?: boolean }
    | string
    | number
  >;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  [key: string]: any;
}) {
  const [inner, setInner] = useState<Array<string | number>>(
    defaultValue ?? [],
  );
  const current = value ?? inner;

  const toggle = (key: string | number, checked: boolean) => {
    const next = checked
      ? [...current, key]
      : current.filter((item) => item !== key);
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  const ctx: CheckboxGroupCtx = { values: current, disabled, toggle };

  return (
    <CheckboxCtx.Provider value={ctx}>
      <div
        className={cn("flex flex-wrap items-center gap-x-4 gap-y-2", className)}
        style={style}
      >
        {options
          ? options.map((option) => {
              const item =
                typeof option === "object" && option !== null
                  ? option
                  : { label: String(option), value: option };
              return (
                <Checkbox
                  key={String(item.value)}
                  value={item.value as string | number}
                  disabled={disabled || item.disabled}
                >
                  {item.label}
                </Checkbox>
              );
            })
          : children}
      </div>
    </CheckboxCtx.Provider>
  );
};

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

export interface RadioProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  children?: ReactNode;
  value?: string | number;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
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
  name,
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
  name?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  [key: string]: any;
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
          className={cn(
            "inline-flex h-9 items-center gap-1 rounded-lg bg-muted p-0.75 text-muted-foreground",
            className,
          )}
          style={style}
        >
          {itemsNode}
        </div>
      ) : (
        <UiRadioGroup
          name={name}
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
  [key: string]: any;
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
        "inline-flex h-[calc(100%-1px)] cursor-pointer items-center justify-center rounded-md border border-transparent px-2.5 py-1 text-sm font-medium transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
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
