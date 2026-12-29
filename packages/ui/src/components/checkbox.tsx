/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  createContext,
  useContext,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Check, Minus } from "lucide-react";

import { cn } from "../lib/utils";

interface CheckboxGroupCtx {
  values: Array<string | number>;
  disabled?: boolean;
  toggle: (key: string | number, checked: boolean) => void;
}

const CheckboxCtx = createContext<CheckboxGroupCtx | null>(null);

export interface CheckboxProps extends Omit<
  CheckboxPrimitive.Root.Props,
  "onChange" | "value"
> {
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  children?: ReactNode;
  style?: CSSProperties;
  value?: string | number;
  [key: string]: any;
}

export function Checkbox({
  checked,
  defaultChecked,
  indeterminate,
  onChange,
  onCheckedChange,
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
  const isControlled = checked !== undefined || fromCtx !== undefined;
  const value = checked ?? fromCtx ?? inner;
  const isDisabled = disabled || ctx?.disabled;

  const box = (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      checked={value}
      indeterminate={Boolean(indeterminate) && !value}
      disabled={isDisabled}
      onCheckedChange={(next, details) => {
        if (ctx && ownValue !== undefined) ctx.toggle(ownValue, next);
        else if (!isControlled) setInner(next);
        onCheckedChange?.(next, details);
        onChange?.({
          target: { checked: next, value: ownValue },
        } as unknown as React.ChangeEvent<HTMLInputElement>);
      }}
      className={cn(
        "peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-border-checkbox-default bg-background-primary-default shadow-(--shadow-surface) transition-[border-color,background-color,box-shadow] duration-150 outline-none hover:border-border-button-hover focus-visible:border-border-focus-ring focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--color-border-focus-ring)_22%,transparent)] disabled:cursor-not-allowed disabled:opacity-50 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-checked:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)] data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground data-indeterminate:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]",
        children === undefined && className,
      )}
      style={children === undefined ? style : undefined}
      onClick={children === undefined ? onClick : undefined}
      {...rest}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current transition-none"
      >
        {indeterminate ? (
          <Minus className="size-3" strokeWidth={2.5} />
        ) : (
          <Check className="size-3" strokeWidth={2.5} />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );

  if (children === undefined) {
    return box;
  }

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
      {box}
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
                  value={item.value}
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
