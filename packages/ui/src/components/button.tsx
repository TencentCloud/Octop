import * as React from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";
import { LoadingIcon } from "./icons";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-sm font-medium transition-[background-color,border-color,color,box-shadow,transform,opacity] duration-150 ease-(--octop-ease) active:enabled:scale-[0.98] outline-none focus-visible:outline-2 focus-visible:outline-border-focus-ring focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-45 data-[loading=true]:opacity-100 data-[loading=true]:cursor-default [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "octop-btn-primary border-0 shadow-none",
        destructive:
          "bg-(--destructive-surface) text-destructive-foreground hover:bg-destructive/20 focus-visible:outline-destructive",
        outline:
          "font-normal border border-border-button-default bg-background-primary-default text-foreground shadow-(--shadow-surface) hover:bg-background-primary-hover hover:border-border-button-hover active:border-border-button-active",
        secondary:
          "bg-background-secondary-default text-foreground hover:bg-background-secondary-hover",
        ghost:
          "text-muted-foreground hover:bg-background-secondary-default hover:text-foreground",
        link: "text-[var(--fn-text-brand,var(--primary))] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3.5 py-2",
        sm: "h-8 rounded-[8px] gap-1.5 px-3 text-[13px]",
        lg: "h-10 rounded-[8px] px-4 text-sm",
        icon: "size-9 rounded-[8px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonType =
  | "primary"
  | "default"
  | "dashed"
  | "text"
  | "link"
  | "ghost"
  | "button"
  | "submit"
  | "reset";
export type ButtonSize = "small" | "middle" | "large";

type ShadcnVariant = NonNullable<
  VariantProps<typeof buttonVariants>["variant"]
>;
type ShadcnSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

const SHADCN_VARIANTS = new Set<string>([
  "default",
  "destructive",
  "outline",
  "secondary",
  "ghost",
  "link",
]);

export interface ButtonProps extends Omit<
  ButtonPrimitive.Props,
  "type" | "color"
> {
  type?: ButtonType;
  htmlType?: "button" | "submit" | "reset";
  size?: ButtonSize | ShadcnSize;
  danger?: boolean;
  ghost?: boolean;
  block?: boolean;
  loading?: boolean | { delay?: number };
  icon?: React.ReactNode;
  iconPosition?: "start" | "end";
  shape?: "default" | "circle" | "round";
  href?: string;
  target?: string;
  rel?: string;
  variant?:
    | ShadcnVariant
    | "outlined"
    | "borderless"
    | "solid"
    | "filled"
    | "link"
    | "text";
  color?: string;
  component?: "button" | "a";
  /** Layout compatibility flags that are intentionally ignored. */
  ghostType?: string;
  autoInsertSpace?: boolean;
}

function mapVariant(
  type: "primary" | "default" | "dashed" | "text" | "link" | "ghost",
  danger: boolean,
  ghost: boolean,
): { variant: ShadcnVariant; extraClass?: string } {
  if (danger) {
    switch (type) {
      case "primary":
        return { variant: "destructive" };
      case "text":
      case "ghost":
        return {
          variant: "ghost",
          extraClass:
            "text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        };
      case "link":
        return {
          variant: "link",
          extraClass: "text-destructive hover:text-destructive",
        };
      case "dashed":
        return {
          variant: "outline",
          extraClass:
            "border-dashed border-destructive bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        };
      default:
        return {
          variant: "outline",
          extraClass:
            "border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        };
    }
  }
  switch (type) {
    case "primary":
      return { variant: "default" };
    case "text":
      return { variant: "ghost" };
    case "ghost":
      return { variant: ghost ? "outline" : "ghost" };
    case "link":
      return { variant: "link" };
    case "dashed":
      return { variant: "outline", extraClass: "border-dashed bg-transparent" };
    case "default":
    default:
      return { variant: "outline" };
  }
}

function mapSize(
  size: ButtonSize | ShadcnSize,
  iconOnly: boolean,
  shape: "default" | "circle" | "round",
): { uiSize: ShadcnSize; extraClass?: string } {
  if (size === "sm" || size === "lg" || size === "icon" || size === "default") {
    return { uiSize: size };
  }
  if (iconOnly && shape !== "circle") {
    if (size === "small") return { uiSize: "icon", extraClass: "size-8 px-0" };
    if (size === "large") return { uiSize: "icon", extraClass: "size-10 px-0" };
    return { uiSize: "icon" };
  }
  if (size === "small") return { uiSize: "sm" };
  if (size === "large") return { uiSize: "lg" };
  return { uiSize: "default" };
}

function isHtmlButtonType(
  type: ButtonType | undefined,
): type is "button" | "submit" | "reset" {
  return type === "button" || type === "submit" || type === "reset";
}

export const Button = React.forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps
>(function Button(
  {
    type,
    htmlType,
    size = "middle",
    danger = false,
    ghost = false,
    block = false,
    loading = false,
    icon,
    iconPosition = "start",
    shape = "default",
    href,
    target,
    rel,
    className,
    style,
    children,
    disabled,
    onClick,
    variant: variantProp,
    color: _color,
    component: _component,
    ghostType: _ghostType,
    autoInsertSpace: _autoInsertSpace,
    ...rest
  },
  ref,
) {
  const innerRef = React.useRef<HTMLElement | null>(null);
  const isLoading = Boolean(loading) && loading !== undefined;
  const textContent = typeof children === "string" ? children : undefined;
  const contentKey = `${textContent ?? ""}|${isLoading ? "1" : "0"}`;
  const prevWidthRef = React.useRef<number>(0);
  const prevKeyRef = React.useRef(contentKey);

  const hasKitIcon = Boolean(icon);
  const hasChildren =
    children !== undefined &&
    children !== null &&
    children !== false &&
    children !== "";
  const iconOnly = Boolean(icon || isLoading) && !hasChildren;

  const resolvedHtmlType: "button" | "submit" | "reset" =
    htmlType ?? (isHtmlButtonType(type) ? type : "button");

  let variant: ShadcnVariant;
  let variantExtra: string | undefined;

  if (variantProp && SHADCN_VARIANTS.has(variantProp)) {
    const baseVariant = variantProp as ShadcnVariant;
    if (danger && baseVariant === "default") {
      variant = "destructive";
    } else if (danger && baseVariant === "outline") {
      variant = "outline";
      variantExtra =
        "border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40";
    } else {
      variant = baseVariant;
    }
  } else if (type && !isHtmlButtonType(type)) {
    const mapped = mapVariant(type, danger, ghost);
    variant = mapped.variant;
    variantExtra = mapped.extraClass;
  } else if (isHtmlButtonType(type)) {
    if (danger) {
      const mapped = mapVariant("default", true, ghost);
      variant = mapped.variant;
      variantExtra = mapped.extraClass;
    } else {
      variant = "default";
    }
  } else {
    const mapped = mapVariant("default", danger, ghost);
    variant = mapped.variant;
    variantExtra = mapped.extraClass;
  }

  const { uiSize, extraClass: sizeExtra } = mapSize(size, iconOnly, shape);

  React.useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const width = el.getBoundingClientRect().width;
    const prevWidth = prevWidthRef.current;
    const changed = prevKeyRef.current !== contentKey;
    prevWidthRef.current = width;
    prevKeyRef.current = contentKey;

    if (
      changed &&
      prevWidth > 0 &&
      Math.abs(prevWidth - width) >= 0.5 &&
      typeof el.animate === "function" &&
      typeof window !== "undefined" &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      el.animate([{ width: `${prevWidth}px` }, { width: `${width}px` }], {
        duration: 380,
        easing: "cubic-bezier(0.25, 1, 0.5, 1)",
      });
    }
  });

  const classes = cn(
    buttonVariants({ variant, size: uiSize }),
    variantExtra,
    sizeExtra,
    block && "w-full",
    shape === "circle" && "aspect-square rounded-full px-0",
    shape === "round" && "rounded-full",
    isLoading && "cursor-default",
    className,
  );

  const hasKitDecorations = hasKitIcon || iconPosition === "end";

  const content = hasKitDecorations ? (
    <>
      {isLoading ? (
        <span role="img" aria-label="loading" className="inline-flex">
          <LoadingIcon className={size === "small" ? "size-3.5" : "size-4"} />
        </span>
      ) : icon && iconPosition === "start" ? (
        <span className="inline-flex items-center">{icon}</span>
      ) : null}
      {children !== undefined && children !== null ? (
        <span
          className={cn(
            "inline-flex items-center",
            isLoading && typeof children === "string" && "octop-btn-shimmer",
          )}
          data-text={
            isLoading && typeof children === "string" ? children : undefined
          }
        >
          {children}
        </span>
      ) : null}
      {!isLoading && icon && iconPosition === "end" ? (
        <span className="inline-flex items-center">{icon}</span>
      ) : null}
    </>
  ) : isLoading ? (
    <>
      <span role="img" aria-label="loading" className="inline-flex">
        <LoadingIcon className={size === "small" ? "size-3.5" : "size-4"} />
      </span>
      {textContent ? (
        <span className="octop-btn-shimmer" data-text={textContent}>
          {children}
        </span>
      ) : (
        children
      )}
    </>
  ) : (
    children
  );

  if (href) {
    return (
      <a
        ref={ref as React.Ref<HTMLAnchorElement>}
        href={href}
        target={target}
        rel={rel}
        className={classes}
        style={style as React.CSSProperties}
        onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
          if (disabled || isLoading) {
            event.preventDefault();
            return;
          }
          onClick?.(
            event as unknown as Parameters<
              NonNullable<ButtonPrimitive.Props["onClick"]>
            >[0],
          );
        }}
        aria-disabled={disabled || isLoading || undefined}
        {...(rest as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {content}
      </a>
    );
  }

  return (
    <ButtonPrimitive
      ref={(node) => {
        innerRef.current = node;
        const buttonNode = node as HTMLButtonElement | null;
        if (typeof ref === "function") ref(buttonNode);
        else if (ref)
          (ref as React.MutableRefObject<HTMLButtonElement | null>).current =
            buttonNode;
      }}
      type={resolvedHtmlType}
      data-slot="button"
      data-loading={isLoading ? "true" : undefined}
      aria-busy={isLoading || undefined}
      disabled={disabled || isLoading}
      onClick={(event) => {
        if (isLoading) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={classes}
      style={style}
      {...rest}
    >
      {content}
    </ButtonPrimitive>
  );
});
Button.displayName = "Button";

export default Button;
