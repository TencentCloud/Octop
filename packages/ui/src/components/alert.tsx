/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  XIcon,
} from "./icons";

const alertVariants = cva(
  "relative w-full rounded-lg border px-4 py-3 text-sm grid has-[>svg]:grid-cols-[--spacing(4)_1fr] grid-cols-[0_1fr] has-[>svg]:gap-x-3 gap-y-0.5 items-start [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground border-border",
        destructive:
          "border-destructive/30 bg-destructive/8 text-destructive-foreground [&>svg]:text-destructive dark:bg-destructive/14",
        info: "border-info/30 bg-info/8 text-info-foreground [&>svg]:text-info dark:bg-info/14",
        success:
          "border-success/30 bg-success/8 text-success-foreground [&>svg]:text-success dark:bg-success/14",
        warning:
          "border-warning/35 bg-warning/8 text-warning-foreground [&>svg]:text-warning dark:bg-warning/14",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const alertVariantMap = {
  success: "success",
  info: "info",
  warning: "warning",
  error: "destructive",
} as const;

const alertIcons: Record<string, React.ReactNode> = {
  success: <CircleCheckIcon className="size-4 text-success" />,
  info: <InfoIcon className="size-4 text-info" />,
  warning: <TriangleAlertIcon className="size-4 text-warning" />,
  error: <CircleAlertIcon className="size-4 text-destructive" />,
};

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "col-start-2 line-clamp-1 min-h-4 font-medium tracking-tight",
        className,
      )}
      {...props}
    />
  );
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 grid justify-items-start gap-1 text-sm text-muted-foreground [&_p]:leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export type AlertProps = React.ComponentProps<"div"> &
  VariantProps<typeof alertVariants> & {
    type?: "success" | "info" | "warning" | "error";
    message?: React.ReactNode;
    description?: React.ReactNode;
    showIcon?: boolean;
    icon?: React.ReactNode;
    closable?: boolean;
    onClose?: () => void;
    action?: React.ReactNode;
    banner?: boolean;
    [key: string]: any;
  };

function Alert({
  className,
  variant,
  type,
  message,
  description,
  showIcon = false,
  icon,
  closable,
  onClose,
  action,
  banner,
  style,
  children,
  ...rest
}: AlertProps) {
  const [closed, setClosed] = React.useState(false);

  const isShorthand =
    type !== undefined ||
    message !== undefined ||
    description !== undefined ||
    showIcon ||
    icon !== undefined ||
    closable !== undefined ||
    action !== undefined ||
    banner !== undefined;

  if (!isShorthand) {
    return (
      <div
        data-slot="alert"
        role="alert"
        className={cn(alertVariants({ variant }), className)}
        style={style}
        {...rest}
      >
        {children}
      </div>
    );
  }

  if (closed) return null;
  const resolvedType = type ?? "info";
  const hasIcon = Boolean(showIcon || icon);

  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(
        alertVariants({
          variant: variant ?? alertVariantMap[resolvedType] ?? "default",
        }),
        "flex w-full items-start gap-3",
        banner && "rounded-none border-x-0",
        className,
      )}
      style={style}
      {...rest}
    >
      {hasIcon ? (
        <span className="mt-0.5 shrink-0">
          {icon ?? alertIcons[resolvedType]}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        {message ? (
          <AlertTitle className="line-clamp-none leading-tight">
            {message}
          </AlertTitle>
        ) : null}
        {description ? (
          <AlertDescription
            className={cn(
              "mt-1",
              resolvedType === "error"
                ? "text-destructive/90"
                : "text-muted-foreground",
            )}
          >
            {description}
          </AlertDescription>
        ) : null}
        {children}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
      {closable ? (
        <button
          type="button"
          aria-label="close"
          onClick={() => {
            setClosed(true);
            onClose?.();
          }}
          className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded text-current/70 hover:bg-black/10"
        >
          <XIcon className="size-3" />
        </button>
      ) : null}
    </div>
  );
}

export { Alert, AlertTitle, AlertDescription, alertVariants };
