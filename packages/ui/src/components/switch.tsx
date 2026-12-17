import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "../lib/utils";

const switchRootVariants = cva(
  [
    "group/switch peer relative inline-flex shrink-0 cursor-pointer items-center overflow-hidden rounded-full",
    "bg-[var(--color-background-tertiary-default)]",
    "transition-[background-color,box-shadow,opacity] duration-250 ease-[var(--octop-ease)] motion-reduce:transition-none",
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
        lg: "h-7 w-[52px] p-0.5",
      },
    },
    defaultVariants: {
      size: "md",
    },
  },
);

const switchThumbVariants = cva(
  [
    "pointer-events-none flex origin-center transform-gpu items-center justify-center rounded-full",
    "bg-white text-[var(--foreground)]",
    "shadow-[0_1px_2px_0_rgb(0_0_0/0.08),0_0_1px_0_rgb(0_0_0/0.12)]",
    "data-[checked]:bg-[var(--primary-foreground)] data-[checked]:text-[var(--primary)]",
    "data-[checked]:shadow-[0_0_5px_0_rgb(0_0_0/0.02),0_2px_10px_0_rgb(0_0_0/0.06),0_0_1px_0_rgb(0_0_0/0.3)]",
    "group-data-[disabled]/switch:opacity-60",
    "transition-[transform,width,background-color,box-shadow] duration-300 ease-[var(--octop-ease-spring)] motion-reduce:transition-none",
    "data-[unchecked]:translate-x-0",
  ].join(" "),
  {
    variants: {
      size: {
        sm: [
          "size-4",
          "data-[checked]:translate-x-4",
          "group-active/switch:group-not-data-[disabled]/switch:w-[19px]",
          "group-active/switch:group-not-data-[disabled]/switch:data-[checked]:translate-x-[13px]",
        ].join(" "),
        md: [
          "size-5",
          "data-[checked]:translate-x-5",
          "group-active/switch:group-not-data-[disabled]/switch:w-6",
          "group-active/switch:group-not-data-[disabled]/switch:data-[checked]:translate-x-4",
        ].join(" "),
        lg: [
          "size-6",
          "data-[checked]:translate-x-6",
          "group-active/switch:group-not-data-[disabled]/switch:w-7",
          "group-active/switch:group-not-data-[disabled]/switch:data-[checked]:translate-x-5",
        ].join(" "),
      },
    },
    defaultVariants: {
      size: "md",
    },
  },
);

const switchSpinnerVariants = cva("animate-spin", {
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
              "text-muted-foreground group-data-[checked]/switch:text-[var(--primary)]",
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
