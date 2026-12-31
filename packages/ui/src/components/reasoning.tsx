import * as React from "react";
import {
  ChevronRightIcon,
  CircleCheckIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import { Collapsible, CollapsibleTrigger } from "./collapsible";
import { cn } from "../lib/utils";
import { Shimmer } from "./loader";

export interface ReasoningProps extends React.ComponentProps<
  typeof Collapsible
> {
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

export interface ReasoningTriggerProps extends Omit<
  React.ComponentProps<typeof CollapsibleTrigger>,
  "title"
> {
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
        "flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent p-0 text-left text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12",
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
                (title ??
                (duration !== undefined
                  ? `Thought for ${duration}s`
                  : "Thought"))
              )}
            </span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 transition-transform duration-200 group-data-open/reasoning:rotate-90" />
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
      className="h-(--collapsible-panel-height) overflow-clip transition-[height,opacity] duration-200 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none"
      {...props}
    >
      <div
        data-slot="ai-reasoning-content-inner"
        className={cn(
          "relative min-w-0 pt-0.5 pb-4 text-[13px] leading-relaxed wrap-break-word text-muted-foreground [&_[data-octop-tool-renderer]>div]:mt-0 [&_[data-slot=ai-tool]]:mt-0 [&_[data-slot=ai-tool]]:-ml-1.5 [&_[data-slot=ai-tool]]:w-[calc(100%+0.375rem)] [&_[data-slot=ai-tool]]:overflow-clip [&_[data-slot=ai-tool]]:rounded-lg [&_[data-slot=ai-tool]]:border [&_[data-slot=ai-tool]]:border-transparent [&_[data-slot=ai-tool]]:bg-transparent [&_[data-slot=ai-tool]]:shadow-none [&_[data-slot=ai-tool][data-open]]:mt-0 [&_[data-slot=ai-tool][data-open]]:mb-2 [&_[data-slot=ai-tool][data-open]]:border-border/80 [&_[data-slot=ai-tool][data-open]]:bg-card [&_[data-slot=ai-tool-header]]:min-h-8 [&_[data-slot=ai-tool-header]]:rounded-lg [&_[data-slot=ai-tool-header]]:border-0 [&_[data-slot=ai-tool-header]]:bg-transparent [&_[data-slot=ai-tool-header]]:px-1.5 [&_[data-slot=ai-tool-header]]:py-1 [&_[data-slot=ai-tool-header]]:text-[13px] [&_[data-slot=ai-tool-header]]:leading-normal [&_[data-slot=ai-tool-header]]:font-normal [&_[data-slot=ai-tool-header]]:text-muted-foreground [&_[data-slot=ai-tool-header]]:shadow-none [&_[data-slot=ai-tool-header]]:hover:bg-muted/70 [&_[data-slot=ai-tool-header]]:hover:text-foreground [&_[data-slot=ai-tool-header]_code]:font-sans [&_[data-slot=ai-tool-header]_code]:text-[13px] [&_[data-slot=ai-tool-header]_code]:text-inherit [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-header]]:rounded-b-none [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-header]]:text-foreground [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-content]]:mt-0 [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-content]]:rounded-none [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-content]]:border-0 [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-content]]:border-t [&_[data-slot=ai-tool][data-open]_[data-slot=ai-tool-content]]:border-border/75",
          className,
        )}
      >
        {children}
      </div>
    </CollapsiblePrimitive.Panel>
  );
}

export { Reasoning, ReasoningTrigger, ReasoningContent };
