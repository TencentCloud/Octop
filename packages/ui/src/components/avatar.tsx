/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";
import { Avatar as AvatarPrimitive } from "@base-ui/react/avatar";

import { cn } from "../lib/utils";

export type AvatarImageProps = AvatarPrimitive.Image.Props;
export type AvatarFallbackProps = AvatarPrimitive.Fallback.Props;

export interface AvatarProps extends AvatarPrimitive.Root.Props {
  src?: React.ReactNode;
  srcSet?: string;
  alt?: string;
  icon?: React.ReactNode;
  size?: number | "small" | "default" | "large";
  shape?: "circle" | "square";
  onError?: () => void;
  [key: string]: any;
}

function AvatarImage({ className, ...props }: AvatarImageProps) {
  return (
    <AvatarPrimitive.Image
      data-slot="avatar-image"
      className={cn("aspect-square size-full object-cover", className)}
      {...props}
    />
  );
}

function AvatarFallback({ className, ...props }: AvatarFallbackProps) {
  return (
    <AvatarPrimitive.Fallback
      data-slot="avatar-fallback"
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function Avatar({
  src,
  srcSet,
  alt,
  icon,
  size,
  shape,
  children,
  style,
  className,
  onError,
  ...rest
}: AvatarProps) {
  const [failed, setFailed] = React.useState(false);

  const isShorthand =
    src !== undefined ||
    srcSet !== undefined ||
    alt !== undefined ||
    icon !== undefined ||
    size !== undefined ||
    shape !== undefined ||
    onError !== undefined;

  if (!isShorthand) {
    return (
      <AvatarPrimitive.Root
        data-slot="avatar"
        className={cn(
          "relative flex size-8 shrink-0 overflow-hidden rounded-full select-none",
          className,
        )}
        style={style}
        {...rest}
      >
        {children}
      </AvatarPrimitive.Root>
    );
  }

  const px =
    typeof size === "number"
      ? size
      : size === "small"
        ? 24
        : size === "large"
          ? 40
          : 32;
  const resolvedShape = shape ?? "circle";

  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      className={cn(
        "relative flex shrink-0 overflow-hidden select-none bg-muted text-[clamp(10px,40%,14px)] font-medium text-muted-foreground",
        resolvedShape === "circle" ? "rounded-full" : "rounded-md",
        className,
      )}
      style={{ width: px, height: px, ...style }}
      {...rest}
    >
      {src && !failed ? (
        <AvatarImage
          src={String(src)}
          srcSet={srcSet}
          alt={alt ?? ""}
          onError={() => {
            setFailed(true);
            onError?.();
          }}
        />
      ) : (
        <AvatarFallback
          className={cn(
            resolvedShape === "circle" ? "rounded-full" : "rounded-md",
          )}
        >
          {icon ? (
            <span className="flex items-center justify-center [&_svg]:size-[60%]">
              {icon}
            </span>
          ) : (
            children
          )}
        </AvatarFallback>
      )}
    </AvatarPrimitive.Root>
  );
}

Avatar.Group = function AvatarGroup({
  children,
  maxCount,
  size,
  className,
}: {
  children?: React.ReactNode;
  maxCount?: number;
  size?: number;
  className?: string;
}) {
  const items = (
    Array.isArray(children) ? children.flat(Infinity) : [children]
  ).filter(Boolean);
  const shown = maxCount ? items.slice(0, maxCount) : items;
  const rest = items.length - shown.length;
  return (
    <div className={cn("flex items-center -space-x-2", className)}>
      {shown.map((child, index) => (
        <span key={index} className="ring-2 ring-background rounded-full">
          {child}
        </span>
      ))}
      {rest > 0 ? (
        <Avatar size={size} className="ring-2 ring-background">
          +{rest}
        </Avatar>
      ) : null}
    </div>
  );
};

export { Avatar, AvatarImage, AvatarFallback };
