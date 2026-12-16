import * as React from "react";
import {
  ChevronRightIcon,
  CircleCheckIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import {
  Collapsible,
  CollapsibleTrigger,
} from "@octop/ui/components/collapsible";
import { cn } from "@octop/ui/lib/utils";
import { Shimmer } from "./loader";

export interface ReasoningProps
  extends React.ComponentProps<typeof Collapsible> {
  isStreaming?: boolean;
}

function Reasoning({
  isStreaming = false,
  className,
  children,
  ...props
}: ReasoningProps) {
  return (
    <Collapsible
      data-slot="ai-reasoning"
      data-streaming={isStreaming ? "true" : "false"}
      className={cn("group/reasoning octop-blur-in w-full", className)}
      {...props}
    >
      {children}
    </Collapsible>
  );
}

export interface ReasoningTriggerProps
  extends Omit<React.ComponentProps<typeof CollapsibleTrigger>, "title"> {
  isStreaming?: boolean;
  title?: React.ReactNode;
  duration?: number;
}

function ReasoningTrigger({
  isStreaming = false,
  title,
  duration,
  className,
  children,
  ...props
}: ReasoningTriggerProps) {
  return (
    <CollapsibleTrigger
      data-slot="ai-reasoning-trigger"
      className={cn(
        "flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent p-0 text-left text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    >
      {children ?? (
        <>
          <span
            data-slot="trace-line"
            data-status={isStreaming ? "running" : undefined}
            className="flex w-fit max-w-full min-w-0 items-center gap-2 text-sm text-muted-foreground"
          >
            <span
              data-slot="trace-icon"
              aria-hidden="true"
              className="flex size-4 shrink-0 items-center justify-center"
            >
              {isStreaming ? (
                <LoaderCircleIcon className="size-4 animate-spin" />
              ) : (
                <CircleCheckIcon className="size-4" />
              )}
            </span>
            <span
              data-slot="trace-title"
              className="min-w-0 truncate tabular-nums"
            >
              {isStreaming ? (
                <Shimmer>{title ?? "Thinking"}</Shimmer>
              ) : (
                title ??
                (duration !== undefined
                  ? `Thought for ${duration}s`
                  : "Thought")
              )}
            </span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 transition-transform duration-200 group-data-[open]/reasoning:rotate-90" />
        </>
      )}
    </CollapsibleTrigger>
  );
}

function ReasoningContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Panel>) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="ai-reasoning-content"
      className="h-[var(--collapsible-panel-height)] overflow-hidden transition-[height,opacity] duration-[320ms] ease-[var(--octop-ease)] data-[ending-style]:h-0 data-[ending-style]:opacity-0 data-[starting-style]:h-0 data-[starting-style]:opacity-0 motion-reduce:transition-none"
      {...props}
    >
      <div
        data-slot="ai-reasoning-content-inner"
        className={cn(
          "mt-2 mb-1 ml-[calc(0.5rem-1px)] min-w-0 border-l pr-1 pl-4 text-sm leading-relaxed wrap-break-word text-muted-foreground",
          className,
        )}
      >
        {children}
      </div>
    </CollapsiblePrimitive.Panel>
  );
}

export { Reasoning, ReasoningTrigger, ReasoningContent };
