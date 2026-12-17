import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { cva, type VariantProps } from "class-variance-authority";
import { createContext, useContext } from "react";

import { cn } from "../lib/utils";

type RadioGroupVariant = "primary" | "secondary";
type RadioGroupOrientation = "vertical" | "horizontal";

const RadioGroupStyleContext = createContext<{
  variant: RadioGroupVariant;
}>({
  variant: "primary",
});

const radioGroupVariants = cva("flex", {
  variants: {
    orientation: {
      vertical: "flex-col gap-3",
      horizontal: "flex-row flex-wrap items-center gap-x-4 gap-y-2",
    },
  },
  defaultVariants: {
    orientation: "vertical",
  },
});

const radioControlVariants = cva(
  [
    "relative inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border",
    "transition-[border-color,background-color,box-shadow,transform,opacity] duration-200 ease-[var(--octop-ease)] motion-reduce:transition-none",
    "outline-none focus-visible:outline-2 focus-visible:outline-[var(--color-border-focus-ring)] focus-visible:outline-offset-2",
    "active:scale-95 group-active/radio:scale-95",
    "hover:border-[var(--color-border-button-hover)] group-hover/radio:border-[var(--color-border-button-hover)]",
    "data-[checked]:border-[var(--primary)] data-[checked]:bg-[var(--primary)]",
    "data-[checked]:hover:border-[var(--primary)] data-[checked]:hover:brightness-[1.06] dark:data-[checked]:hover:brightness-[0.94]",
    "group-hover/radio:data-[checked]:border-[var(--primary)] group-hover/radio:data-[checked]:brightness-[1.06] dark:group-hover/radio:data-[checked]:brightness-[0.94]",
    "aria-invalid:border-[var(--destructive)] data-[invalid]:border-[var(--destructive)]",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
    "data-[disabled]:pointer-events-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
  ].join(" "),
  {
    variants: {
      variant: {
        primary:
          "border-[var(--color-border-checkbox-default)] bg-[var(--color-background-primary-default)] shadow-[var(--shadow-surface)]",
        secondary:
          "border-[var(--color-border-checkbox-default)] bg-[var(--color-background-secondary-default)] shadow-none",
      },
    },
    defaultVariants: {
      variant: "primary",
    },
  },
);

export type RadioGroupProps = RadioGroupPrimitive.Props &
  VariantProps<typeof radioGroupVariants> & {
    variant?: RadioGroupVariant;
    orientation?: RadioGroupOrientation;
  };

export type RadioGroupItemProps = RadioPrimitive.Root.Props &
  VariantProps<typeof radioControlVariants>;

function RadioGroup({
  className,
  variant = "primary",
  orientation = "vertical",
  ...props
}: RadioGroupProps) {
  return (
    <RadioGroupStyleContext.Provider value={{ variant }}>
      <RadioGroupPrimitive
        data-slot="radio-group"
        data-variant={variant}
        data-orientation={orientation}
        className={cn(radioGroupVariants({ orientation }), className)}
        {...props}
      />
    </RadioGroupStyleContext.Provider>
  );
}

function RadioGroupItem({
  className,
  variant,
  ...props
}: RadioGroupItemProps) {
  const ctx = useContext(RadioGroupStyleContext);
  const resolvedVariant = variant ?? ctx.variant;

  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      data-variant={resolvedVariant}
      className={cn(
        radioControlVariants({ variant: resolvedVariant }),
        className,
      )}
      {...props}
    >
      <RadioPrimitive.Indicator
        keepMounted
        data-slot="radio-group-indicator"
        className={cn(
          "pointer-events-none size-[6px] rounded-full bg-[var(--primary-foreground)]",
          "scale-0 opacity-0 transition-[transform,opacity] duration-200 ease-[var(--octop-ease-spring)] motion-reduce:transition-none",
          "data-[checked]:scale-100 data-[checked]:opacity-100",
        )}
      />
    </RadioPrimitive.Root>
  );
}

export { RadioGroup, RadioGroupItem };
