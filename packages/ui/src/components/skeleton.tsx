/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";

import { cn } from "../lib/utils";

function SkeletonBlock({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-accent", className)}
      {...props}
    />
  );
}

export interface SkeletonProps extends Omit<
  React.ComponentProps<"div">,
  "title"
> {
  active?: boolean;
  loading?: boolean;
  avatar?:
    | boolean
    | { size?: number | "small" | "large"; shape?: "circle" | "square" };
  title?: boolean | { width?: number | string };
  paragraph?:
    | boolean
    | { rows?: number; width?: number | string | Array<number | string> };
  round?: boolean;
  [key: string]: any;
}

function Skeleton({
  active,
  loading = true,
  avatar,
  title,
  paragraph,
  round,
  children,
  className,
  style,
  ...rest
}: SkeletonProps) {
  void active;
  if (!loading && children) return <>{children}</>;
  const avatarSize =
    typeof avatar === "object" && avatar?.size
      ? avatar.size === "large"
        ? 48
        : avatar.size === "small"
          ? 28
          : Number(avatar.size) || 36
      : 36;
  const rows = typeof paragraph === "object" ? (paragraph.rows ?? 3) : 3;
  const widths =
    typeof paragraph === "object" && Array.isArray(paragraph.width)
      ? paragraph.width
      : [];

  return (
    <div className={cn("flex w-full gap-3", className)} style={style} {...rest}>
      {avatar ? (
        <SkeletonBlock
          className={cn(
            (typeof avatar === "object" && avatar.shape === "square") || round
              ? "rounded-md"
              : "rounded-full",
          )}
          style={{ width: avatarSize, height: avatarSize }}
        />
      ) : null}
      <div className="min-w-0 flex-1">
        {title !== false ? (
          <SkeletonBlock
            style={{
              width:
                typeof title === "object" && title?.width ? title.width : "38%",
              height: 14,
            }}
          />
        ) : null}
        {paragraph !== false ? (
          <div className="mt-3 flex flex-col gap-2">
            {Array.from({ length: rows }).map((_, index) => (
              <SkeletonBlock
                key={index}
                style={{
                  height: 12,
                  width: widths[index] ?? (index === rows - 1 ? "60%" : "100%"),
                }}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

Skeleton.Button = function SkeletonButton({
  active,
  size = "default",
  block,
  className,
  style,
}: {
  active?: boolean;
  size?: "small" | "default" | "large";
  block?: boolean;
  className?: string;
  style?: React.CSSProperties;
  [key: string]: any;
}) {
  void active;
  return (
    <SkeletonBlock
      className={cn(block ? "block w-full" : "inline-block", className)}
      style={{
        height: size === "small" ? 32 : size === "large" ? 40 : 36,
        width: block ? undefined : 88,
        ...style,
      }}
    />
  );
};

Skeleton.Avatar = function SkeletonAvatar({ size = 36 }: { size?: number }) {
  return (
    <SkeletonBlock
      className="inline-block rounded-full"
      style={{ width: size, height: size }}
    />
  );
};

Skeleton.Input = function SkeletonInput({
  block,
  active,
  size,
  className,
  style,
}: {
  block?: boolean;
  active?: boolean;
  size?: "small" | "default" | "large";
  className?: string;
  style?: React.CSSProperties;
  [key: string]: any;
}) {
  void active;
  const height = size === "small" ? 32 : size === "large" ? 40 : 36;
  return (
    <SkeletonBlock
      className={cn(block ? "block w-full" : "inline-block", className)}
      style={{ height, width: block ? undefined : 160, ...style }}
    />
  );
};

Skeleton.Image = function SkeletonImage() {
  return (
    <SkeletonBlock className="inline-block" style={{ height: 96, width: 96 }} />
  );
};

Skeleton.Node = function SkeletonNode({
  children,
  style,
}: {
  children?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <SkeletonBlock
      className="inline-flex items-center justify-center"
      style={{ height: 96, width: 96, ...style }}
    >
      {children}
    </SkeletonBlock>
  );
};

export { Skeleton };
