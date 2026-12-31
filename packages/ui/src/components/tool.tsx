import * as React from "react";
import {
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  WrenchIcon,
  XCircleIcon,
} from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import { Badge } from "./badge";
import { Collapsible, CollapsibleTrigger } from "./collapsible";
import { cn } from "../lib/utils";

export type ToolState =
  | "input-streaming"
  | "input-available"
  | "output-available"
  | "output-error";

function Tool({
  className,
  children,
  ...props
}: React.ComponentProps<typeof Collapsible>) {
  return (
    <Collapsible
      data-slot="ai-tool"
      className={cn(
        "group/tool octop-blur-in w-full overflow-clip rounded-[12px] border border-border bg-card text-card-foreground shadow-(--shadow-surface) transition-[border-color,box-shadow] duration-150",
        className,
      )}
      {...props}
    >
      {children}
    </Collapsible>
  );
}

export interface ToolHeaderProps extends Omit<
  React.ComponentProps<typeof CollapsibleTrigger>,
  "title"
> {
  title?: React.ReactNode;
  state?: ToolState;
  stateLabel?: string;
  icon?: React.ReactNode;
}

function ToolStateBadge({
  state,
  label,
}: {
  state: ToolState;
  label?: string;
}) {
  const defaultLabel =
    state === "output-available"
      ? "Completed"
      : state === "output-error"
        ? "Error"
        : state === "input-streaming"
          ? "Pending"
          : "Running";

  const icon =
    state === "output-available" ? (
      <CheckCircleIcon className="octop-pop-in size-3 text-success-foreground" />
    ) : state === "output-error" ? (
      <XCircleIcon className="octop-pop-in size-3 text-destructive-foreground" />
    ) : (
      <ClockIcon className="size-3 animate-pulse text-info-foreground" />
    );

  const badgeTone =
    state === "output-available"
      ? "bg-[var(--success-surface)] text-success-foreground"
      : state === "output-error"
        ? "bg-[var(--destructive-surface)] text-destructive-foreground"
        : "bg-[var(--info-surface)] text-info-foreground";

  return (
    <Badge
      variant="secondary"
      className={cn(
        "h-5 gap-1 rounded-full border-0 px-2 text-[11px] font-medium",
        badgeTone,
      )}
    >
      {icon}
      <span>{label ?? defaultLabel}</span>
    </Badge>
  );
}

function ToolHeader({
  title,
  state = "input-available",
  stateLabel,
  icon,
  className,
  children,
  ...props
}: ToolHeaderProps) {
  return (
    <CollapsibleTrigger
      data-slot="ai-tool-header"
      className={cn(
        "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] font-medium text-foreground transition-[background-color,color] duration-150 ease-(--octop-ease) hover:bg-accent cursor-pointer border-0 bg-transparent",
        className,
      )}
      {...props}
    >
      {children ?? (
        <>
          <div className="flex min-w-0 items-center gap-2">
            {icon ?? (
              <WrenchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate font-medium">{title}</span>
            <ToolStateBadge state={state} label={stateLabel} />
          </div>
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-data-open/tool:rotate-180" />
        </>
      )}
    </CollapsibleTrigger>
  );
}

function ToolContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Panel>) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="ai-tool-content"
      className="h-(--collapsible-panel-height) overflow-clip border-t border-border bg-background/60 transition-[height,opacity] duration-320 ease-(--octop-ease) data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none"
      {...props}
    >
      <div
        data-slot="ai-tool-content-inner"
        className={cn("space-y-3 p-3 text-xs", className)}
      >
        {children}
      </div>
    </CollapsiblePrimitive.Panel>
  );
}

export interface ToolInputProps extends React.ComponentProps<"div"> {
  input: unknown;
  label?: string;
}

function ToolInput({
  input,
  label = "Parameters",
  className,
  ...props
}: ToolInputProps) {
  const formatted =
    typeof input === "string" ? input : JSON.stringify(input, null, 2);

  return (
    <div
      data-slot="ai-tool-input"
      className={cn("flex flex-col gap-1.5 overflow-hidden", className)}
      {...props}
    >
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <pre className="m-0 max-h-60 overflow-auto rounded-md border border-border/70 bg-muted/50 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
        <code>{formatted}</code>
      </pre>
    </div>
  );
}

export interface ToolOutputProps extends React.ComponentProps<"div"> {
  output?: unknown;
  errorText?: string;
  label?: string;
}

function ToolOutput({
  output,
  errorText,
  label = "Result",
  className,
  children,
  ...props
}: ToolOutputProps) {
  const formatted =
    errorText ??
    (typeof output === "string"
      ? output
      : output !== undefined
        ? JSON.stringify(output, null, 2)
        : "");

  return (
    <div
      data-slot="ai-tool-output"
      className={cn("flex flex-col gap-1.5 overflow-hidden", className)}
      {...props}
    >
      <div
        className={cn(
          "text-[11px] font-medium uppercase tracking-wider",
          errorText ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {label}
      </div>
      {children ? (
        children
      ) : (
        <pre
          className={cn(
            "m-0 max-h-72 overflow-auto rounded-md border p-2.5 font-mono text-[11px] leading-relaxed",
            errorText
              ? "border-destructive/30 bg-destructive/8 text-destructive-foreground"
              : "border-border/70 bg-muted/50 text-foreground",
          )}
        >
          <code>{formatted}</code>
        </pre>
      )}
    </div>
  );
}

export { Tool, ToolHeader, ToolContent, ToolInput, ToolOutput, ToolStateBadge };
