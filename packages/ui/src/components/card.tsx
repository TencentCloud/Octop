/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";

import { cn } from "../lib/utils";

function Tray({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="tray"
      className={cn(
        "rounded-2xl border border-border bg-(--tray) p-1.5",
        className,
      )}
      {...props}
    />
  );
}

function TrayCard({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="tray-card"
      className={cn(
        "flex flex-col rounded-[12px] border border-border bg-card text-card-foreground shadow-(--shadow-surface)",
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card-header"
      className={cn("flex flex-col gap-1.5 px-5", className)}
      {...props}
    />
  );
}

function CardTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      data-slot="card-title"
      className={cn(
        "m-0 font-semibold text-[15px] leading-5 text-card-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      data-slot="card-description"
      className={cn(
        "m-0 text-[13px] leading-5 text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CardContent({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-5", className)}
      {...props}
    />
  );
}

function CardFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center border-t border-border px-5 pt-4",
        className,
      )}
      {...props}
    />
  );
}

export interface CardProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "title"
> {
  title?: React.ReactNode;
  extra?: React.ReactNode;
  children?: React.ReactNode;
  size?: "default" | "small";
  bordered?: boolean;
  hoverable?: boolean;
  loading?: boolean;
  cover?: React.ReactNode;
  actions?: React.ReactNode[];
  bodyStyle?: React.CSSProperties;
  headStyle?: React.CSSProperties;
  styles?: { body?: React.CSSProperties; header?: React.CSSProperties };
  classNames?: { body?: string; header?: string };
  variant?: string;
  [key: string]: any;
}

function Card({
  title,
  extra,
  children,
  size,
  bordered,
  hoverable,
  loading,
  cover,
  actions,
  bodyStyle,
  headStyle,
  style,
  className,
  styles,
  classNames,
  onClick,
  variant: _variant,
  ...rest
}: CardProps) {
  const hasShorthand = Boolean(
    title !== undefined ||
    extra !== undefined ||
    cover !== undefined ||
    actions !== undefined ||
    loading !== undefined ||
    size !== undefined ||
    bordered !== undefined ||
    hoverable !== undefined ||
    bodyStyle !== undefined ||
    headStyle !== undefined ||
    styles !== undefined ||
    classNames !== undefined,
  );

  const isCompound =
    !hasShorthand &&
    React.Children.toArray(children).some(
      (child) =>
        React.isValidElement(child) &&
        (child.type === CardHeader ||
          child.type === CardContent ||
          child.type === CardFooter),
    );

  if (isCompound) {
    return (
      <div
        data-slot="card"
        onClick={onClick}
        style={style}
        className={cn(
          "flex flex-col gap-4 rounded-[12px] border border-border bg-card py-5 text-card-foreground shadow-(--shadow-surface)",
          className,
        )}
        {...rest}
      >
        {children}
      </div>
    );
  }

  const resolvedSize = size ?? "default";
  const resolvedBordered = bordered ?? true;

  return (
    <div
      data-slot="card"
      onClick={onClick}
      className={cn(
        "flex flex-col gap-0 overflow-hidden rounded-[12px] border border-border bg-card py-0 text-card-foreground shadow-(--shadow-surface)",
        !resolvedBordered && "border-transparent",
        hoverable &&
          "cursor-pointer transition-colors hover:border-foreground/20",
        className,
      )}
      style={style}
      {...rest}
    >
      {title || extra ? (
        <CardHeader
          className={cn(
            "flex-row items-center justify-between gap-3 border-b border-border",
            resolvedSize === "small" ? "px-4 py-3" : "px-6 py-4",
            classNames?.header,
          )}
          style={{ ...headStyle, ...styles?.header }}
        >
          <CardTitle className="min-w-0 truncate text-sm">{title}</CardTitle>
          {extra ? (
            <div className="flex shrink-0 items-center gap-2">{extra}</div>
          ) : null}
        </CardHeader>
      ) : null}
      {cover}
      <CardContent
        className={cn(
          "min-w-0 flex-1",
          resolvedSize === "small" ? "p-4" : "p-6",
          classNames?.body,
        )}
        style={{ ...bodyStyle, ...styles?.body }}
      >
        {loading ? (
          <div className="h-16 animate-pulse rounded-md bg-muted" />
        ) : (
          children
        )}
      </CardContent>
      {actions && actions.length > 0 ? (
        <CardFooter className="p-0">
          {actions.map((action, index) => (
            <div
              key={index}
              className={cn(
                "flex flex-1 items-center justify-center py-2 text-sm text-muted-foreground",
                index > 0 && "border-l border-border",
              )}
            >
              {action}
            </div>
          ))}
        </CardFooter>
      ) : null}
    </div>
  );
}

export {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  Tray,
  TrayCard,
};
