/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Inbox } from "lucide-react";

import { uiText } from "../lib/locale";
import { cn } from "../lib/utils";

function EmptyHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-header"
      className={cn(
        "flex max-w-sm flex-col items-center gap-2 text-center",
        className,
      )}
      {...props}
    />
  );
}

const emptyMediaVariants = cva(
  "flex shrink-0 items-center justify-center mb-2 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent text-muted-foreground",
        icon: "flex size-10.5 shrink-0 items-center justify-center rounded-[11px] bg-(--chip) text-muted-foreground [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function EmptyMedia({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof emptyMediaVariants>) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={cn(emptyMediaVariants({ variant, className }))}
      {...props}
    />
  );
}

function EmptyTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-title"
      className={cn("text-lg font-medium tracking-tight", className)}
      {...props}
    />
  );
}

function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <div
      data-slot="empty-description"
      className={cn(
        "text-muted-foreground [&>a:hover]:text-primary text-sm/relaxed [&>a]:underline [&>a]:underline-offset-4",
        className,
      )}
      {...props}
    />
  );
}

function EmptyContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-content"
      className={cn(
        "flex w-full max-w-sm min-w-0 flex-col items-center gap-4 text-sm text-balance",
        className,
      )}
      {...props}
    />
  );
}

export interface EmptyProps extends React.ComponentProps<"div"> {
  bordered?: boolean;
  image?: React.ReactNode;
  description?: React.ReactNode;
  styles?: { image?: React.CSSProperties; description?: React.CSSProperties };
  [key: string]: any;
}

function Empty({
  className,
  bordered = false,
  image,
  description,
  children,
  style,
  styles: _styles,
  ...rest
}: EmptyProps) {
  const isCompound =
    image === undefined &&
    description === undefined &&
    React.Children.toArray(children).some(
      (child) =>
        React.isValidElement(child) &&
        (child.type === EmptyHeader ||
          child.type === EmptyMedia ||
          child.type === EmptyTitle ||
          child.type === EmptyDescription ||
          child.type === EmptyContent),
    );

  if (isCompound) {
    return (
      <div
        data-slot="empty"
        className={cn(
          "flex min-w-0 flex-1 flex-col items-center justify-center gap-5 rounded-[14px] p-6 text-center text-balance md:p-8",
          bordered && "border border-dashed border-(--border-strong)",
          className,
        )}
        style={style}
        {...rest}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      data-slot="empty"
      className={cn(
        "flex min-w-0 flex-1 flex-col items-center justify-center gap-2 rounded-[14px] px-4 py-8 text-center text-balance md:p-8",
        bordered && "border border-dashed border-(--border-strong)",
        className,
      )}
      style={style}
      {...rest}
    >
      <EmptyHeader>
        <EmptyMedia
          variant="icon"
          data-slot="empty-image"
          className="mb-1 border border-border bg-muted/50 text-muted-foreground"
        >
          {image ?? <Inbox className="size-5 stroke-[1.5]" aria-hidden />}
        </EmptyMedia>
        <EmptyDescription>
          {description ?? uiText("暂无数据", "No data")}
        </EmptyDescription>
      </EmptyHeader>
      {children}
    </div>
  );
}

Empty.PRESENTED_IMAGE_SIMPLE = (
  <Inbox className="size-5 stroke-[1.5] text-muted-foreground" aria-hidden />
);
Empty.PRESENTED_IMAGE_DEFAULT = null;

export {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
};
