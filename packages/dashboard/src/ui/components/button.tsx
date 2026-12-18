import {
  forwardRef,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Button as UiButton, buttonVariants } from "@octop/ui";

import { cn } from "../lib/utils";
import { LoadingIcon } from "./icons";

export type ButtonType =
  | "primary"
  | "default"
  | "dashed"
  | "text"
  | "link"
  | "ghost";
export type ButtonSize = "small" | "middle" | "large";

export interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "type" | "color"
> {
  type?: ButtonType;
  htmlType?: "button" | "submit" | "reset";
  size?: ButtonSize;
  danger?: boolean;
  ghost?: boolean;
  block?: boolean;
  loading?: boolean | { delay?: number };
  icon?: ReactNode;
  iconPosition?: "start" | "end";
  shape?: "default" | "circle" | "round";
  href?: string;
  target?: string;
  rel?: string;
  variant?: "outlined" | "borderless" | "solid" | "filled" | "link" | "text";
  color?: string;
  component?: "button" | "a";
  /** Layout compatibility flags that are intentionally ignored. */
  ghostType?: string;
  autoInsertSpace?: boolean;
}

type ShadcnVariant =
  | "default"
  | "destructive"
  | "outline"
  | "secondary"
  | "ghost"
  | "link";
type ShadcnSize = "default" | "sm" | "lg" | "icon";

function mapVariant(
  type: ButtonType,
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
  size: ButtonSize,
  iconOnly: boolean,
  shape: "default" | "circle" | "round",
): { uiSize: ShadcnSize; extraClass?: string } {
  if (iconOnly && shape !== "circle") {
    if (size === "small") return { uiSize: "icon", extraClass: "size-8 px-0" };
    if (size === "large") return { uiSize: "icon", extraClass: "size-10 px-0" };
    return { uiSize: "icon" };
  }
  if (size === "small") return { uiSize: "sm" };
  if (size === "large") return { uiSize: "lg" };
  return { uiSize: "default" };
}

const ButtonBase = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps
>(function Button(
  {
    type = "default",
    htmlType = "button",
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
    variant: _variant,
    color: _color,
    component: _component,
    ghostType: _ghostType,
    autoInsertSpace: _autoInsertSpace,
    ...rest
  },
  ref,
) {
  const isLoading = Boolean(loading) && loading !== undefined;
  const hasChildren =
    children !== undefined &&
    children !== null &&
    children !== false &&
    children !== "";
  const iconOnly = Boolean(icon || isLoading) && !hasChildren;

  const { variant, extraClass: variantExtra } = mapVariant(type, danger, ghost);
  const { uiSize, extraClass: sizeExtra } = mapSize(size, iconOnly, shape);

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

  const content = (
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
  );

  if (href) {
    return (
      <a
        ref={ref as React.Ref<HTMLAnchorElement>}
        href={href}
        target={target}
        rel={rel}
        className={classes}
        style={style as CSSProperties}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          if (disabled || isLoading) {
            event.preventDefault();
            return;
          }
          onClick?.(event as unknown as MouseEvent<HTMLButtonElement>);
        }}
        aria-disabled={disabled || isLoading || undefined}
        {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {content}
      </a>
    );
  }

  return (
    <UiButton
      ref={ref as React.Ref<HTMLButtonElement>}
      type={htmlType}
      variant={variant}
      size={uiSize}
      loading={isLoading}
      className={cn(
        variantExtra,
        sizeExtra,
        block && "w-full",
        shape === "circle" && "aspect-square rounded-full px-0",
        shape === "round" && "rounded-full",
        isLoading && "cursor-default",
        className,
      )}
      style={style}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      onClick={onClick}
      {...rest}
    >
      {content}
    </UiButton>
  );
});

export const Button = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps
>(function Button(props, ref) {
  return <ButtonBase {...props} ref={ref} />;
});

export default Button;
