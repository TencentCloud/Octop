/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, type CSSProperties, type ReactNode } from "react";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "../lib/utils";

const switchRootVariants = cva(
  [
    "group/switch peer relative inline-flex shrink-0 cursor-pointer items-center overflow-hidden rounded-full",
    "bg-[var(--color-background-tertiary-default)]",
    "transition-[background-color,box-shadow,opacity] duration-200 ease-[var(--octop-ease)] motion-reduce:transition-none",
    "hover:bg-[color-mix(in_oklab,var(--color-background-tertiary-default),transparent_20%)]",
    "active:bg-[color-mix(in_oklab,var(--color-background-tertiary-default),transparent_20%)]",
    "outline-none focus-visible:outline-2 focus-visible:outline-[var(--color-border-focus-ring)] focus-visible:outline-offset-2",
    "data-[checked]:bg-[var(--primary)]",
    "data-[checked]:hover:brightness-[1.06] dark:data-[checked]:hover:brightness-[0.94]",
    "data-[checked]:active:brightness-[1.06] dark:data-[checked]:active:brightness-[0.94]",
    "disabled:cursor-not-allowed disabled:opacity-50 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
    "data-[loading=true]:cursor-wait data-[loading=true]:opacity-80",
  ].join(" "),
  {
    variants: {
      size: {
        sm: "h-5 w-9 p-0.5",
        md: "h-6 w-11 p-0.5",
        lg: "h-7 w-13 p-0.5",
      },
    },
    defaultVariants: {
      size: "md",
    },
  },
);

const switchThumbVariants = cva(
  [
    "pointer-events-none relative flex items-center justify-center rounded-full",
    "text-[var(--foreground)] data-[checked]:text-[var(--primary)]",
    "group-data-[disabled]/switch:opacity-60",
    "transition-[translate] duration-200 ease-[var(--octop-ease)] motion-reduce:transition-none",
    "data-[unchecked]:translate-x-0",
    "before:absolute before:inset-0 before:rounded-full before:content-['']",
    "before:bg-white before:shadow-[0_1px_2px_0_rgb(0_0_0/0.08),0_0_1px_0_rgb(0_0_0/0.12)]",
    "data-[checked]:before:bg-[var(--primary-foreground)]",
    "data-[checked]:before:shadow-[0_0_5px_0_rgb(0_0_0/0.02),0_2px_10px_0_rgb(0_0_0/0.06),0_0_1px_0_rgb(0_0_0/0.3)]",
    "before:transition-[inset] before:duration-200 before:ease-[var(--octop-ease)] motion-reduce:before:transition-none",
    "group-active/switch:group-not-data-[disabled]/switch:before:end-[-30%]",
    "group-active/switch:group-not-data-[disabled]/switch:data-[checked]:before:start-[-30%]",
    "group-active/switch:group-not-data-[disabled]/switch:data-[checked]:before:end-0",
  ].join(" "),
  {
    variants: {
      size: {
        sm: ["size-4", "data-[checked]:translate-x-4"].join(" "),
        md: ["size-5", "data-[checked]:translate-x-5"].join(" "),
        lg: ["size-6", "data-[checked]:translate-x-6"].join(" "),
      },
    },
    defaultVariants: {
      size: "md",
    },
  },
);

const switchSpinnerVariants = cva("relative z-10 animate-spin", {
  variants: {
    size: {
      sm: "size-2.5",
      md: "size-3.5",
      lg: "size-4",
    },
  },
  defaultVariants: {
    size: "md",
  },
});

export type SwitchProps = Omit<
  SwitchPrimitive.Root.Props,
  "onChange" | "onClick"
> &
  Omit<VariantProps<typeof switchRootVariants>, "size"> & {
    loading?: boolean;
    size?: "default" | "small" | "sm" | "md" | "lg";
    checkedChildren?: ReactNode;
    unCheckedChildren?: ReactNode;
    onChange?: (checked: boolean, event: React.MouseEvent) => void;
    onClick?: (checked: boolean, event: React.MouseEvent) => void;
    style?: CSSProperties;
    [key: string]: any;
  };

function Switch({
  className,
  size = "default",
  loading = false,
  disabled,
  checked,
  defaultChecked,
  checkedChildren,
  unCheckedChildren,
  onChange,
  onCheckedChange,
  onClick,
  id,
  children,
  ...props
}: SwitchProps) {
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const value = checked ?? inner;
  const hasLabels = Boolean(checkedChildren || unCheckedChildren);
  const uiSize: "sm" | "md" | "lg" =
    size === "small" || size === "sm" ? "sm" : size === "lg" ? "lg" : "md";
  const buttonRenderProps = id
    ? {
        render: <button type="button" id={id} />,
        nativeButton: true as const,
      }
    : {};

  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={uiSize}
      data-loading={loading ? "true" : undefined}
      aria-busy={loading || undefined}
      checked={value}
      disabled={disabled || loading}
      onCheckedChange={(next, details) => {
        if (checked === undefined) setInner(next);
        onCheckedChange?.(next, details);
        const ev = details.event as unknown as React.MouseEvent;
        onChange?.(next, ev);
        onClick?.(next, ev);
      }}
      className={cn(
        switchRootVariants({ size: uiSize }),
        hasLabels && "w-auto min-w-11 px-1 gap-1",
        className,
      )}
      {...buttonRenderProps}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(switchThumbVariants({ size: uiSize }))}
      >
        {loading ? (
          <Loader2
            data-slot="switch-spinner"
            aria-hidden="true"
            className={cn(switchSpinnerVariants({ size: uiSize }))}
          />
        ) : null}
      </SwitchPrimitive.Thumb>
      {hasLabels ? (
        <span
          className={cn(
            "text-[10px] font-medium leading-none select-none",
            value ? "text-(--primary-foreground)" : "text-muted-foreground",
          )}
        >
          {value ? checkedChildren : unCheckedChildren}
        </span>
      ) : (
        children
      )}
    </SwitchPrimitive.Root>
  );
}

export { Switch };
