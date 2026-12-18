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
    // Visible knob (antd ::before): fixed thumb box, elongate via negative inset on press.
    "before:absolute before:inset-0 before:rounded-full before:content-['']",
    "before:bg-white before:shadow-[0_1px_2px_0_rgb(0_0_0/0.08),0_0_1px_0_rgb(0_0_0/0.12)]",
    "data-[checked]:before:bg-[var(--primary-foreground)]",
    "data-[checked]:before:shadow-[0_0_5px_0_rgb(0_0_0/0.02),0_2px_10px_0_rgb(0_0_0/0.06),0_0_1px_0_rgb(0_0_0/0.3)]",
    "before:transition-[inset] before:duration-200 before:ease-[var(--octop-ease)] motion-reduce:before:transition-none",
    // antd switchHandleActiveInset: -30% — off grows end, on grows start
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

export type SwitchProps = SwitchPrimitive.Root.Props &
  VariantProps<typeof switchRootVariants> & {
    loading?: boolean;
  };

function Switch({
  className,
  size = "md",
  loading = false,
  disabled,
  children,
  ...props
}: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      data-loading={loading ? "true" : undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(switchRootVariants({ size }), className)}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(switchThumbVariants({ size }))}
      >
        {loading ? (
          <Loader2
            data-slot="switch-spinner"
            className={cn(
              switchSpinnerVariants({ size }),
              "text-muted-foreground group-data-checked/switch:text-(--primary)",
            )}
            strokeWidth={2.5}
          />
        ) : null}
      </SwitchPrimitive.Thumb>
      {children}
    </SwitchPrimitive.Root>
  );
}

export { Switch };
