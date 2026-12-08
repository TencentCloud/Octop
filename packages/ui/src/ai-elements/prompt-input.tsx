import * as React from "react";
import { ArrowUpIcon, Loader2Icon, SquareIcon } from "lucide-react";
import { Button } from "@octop/ui/components/button";
import { Textarea } from "@octop/ui/components/textarea";
import { cn } from "@octop/ui/lib/utils";

const PromptInput = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-prompt-input"
    className={cn(
      "flex w-full flex-col overflow-hidden rounded-[16px] border border-border bg-card shadow-[var(--shadow-surface)] transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--octop-ease)] focus-within:border-[var(--border-strong)] focus-within:ring-[3px] focus-within:ring-[color-mix(in_srgb,var(--focus-accent)_14%,transparent)] dark:bg-card",
      className,
    )}
    {...props}
  >
    {children}
  </div>
));
PromptInput.displayName = "PromptInput";

function PromptInputHeader({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="ai-prompt-input-header"
      className={cn(
        "flex flex-wrap items-center gap-1.5 px-3 pt-2.5 pb-1",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

const PromptInputBody = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-prompt-input-body"
    className={cn("flex min-w-0 flex-1 flex-col", className)}
    {...props}
  >
    {children}
  </div>
));

PromptInputBody.displayName = "PromptInputBody";

const PromptInputTextarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<typeof Textarea>
>(({ className, ...props }, ref) => (
  <Textarea
    ref={ref}
    data-slot="ai-prompt-input-textarea"
    className={cn(
      "min-h-11 w-full resize-none border-0 bg-transparent px-3.5 py-2.5 text-sm shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent",
      className,
    )}
    {...props}
  />
));

PromptInputTextarea.displayName = "PromptInputTextarea";

const PromptInputFooter = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-prompt-input-footer"
    className={cn(
      "flex items-center justify-between gap-2 px-3 pb-2.5 pt-1",
      className,
    )}
    {...props}
  >
    {children}
  </div>
));

PromptInputFooter.displayName = "PromptInputFooter";

const PromptInputTools = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-prompt-input-tools"
    className={cn("flex min-w-0 items-center gap-1", className)}
    {...props}
  >
    {children}
  </div>
));

PromptInputTools.displayName = "PromptInputTools";

const PromptInputButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<typeof Button>
>(({ variant = "ghost", size = "sm", className, ...props }, ref) => (
  <Button
    ref={ref}
    type="button"
    variant={variant}
    size={size}
    data-slot="ai-prompt-input-button"
    className={cn(
      "text-muted-foreground hover:bg-accent hover:text-foreground",
      className,
    )}
    {...props}
  />
));

PromptInputButton.displayName = "PromptInputButton";

export type PromptInputStatus = "ready" | "submitted" | "streaming" | "error";

export interface PromptInputSubmitProps
  extends React.ComponentProps<typeof Button> {
  status?: PromptInputStatus;
}

const PromptInputSubmit = React.forwardRef<
  HTMLButtonElement,
  PromptInputSubmitProps
>(
  (
    {
      status = "ready",
      variant = "default",
      size = "icon",
      className,
      children,
      ...props
    },
    ref,
  ) => {
    let icon = <ArrowUpIcon className="size-4" />;
    if (status === "submitted") {
      icon = <Loader2Icon className="size-4 animate-spin" />;
    } else if (status === "streaming") {
      icon = <SquareIcon className="size-3.5 fill-current" />;
    }

    return (
      <Button
        ref={ref}
        type="button"
        variant={variant}
        size={size}
        data-slot="ai-prompt-input-submit"
        className={cn(
          "size-8 rounded-[10px] transition-[opacity,background-color,box-shadow,transform] duration-150 ease-[var(--octop-ease)] active:enabled:scale-95",
          className,
        )}
        {...props}
      >
        {children ?? icon}
      </Button>
    );
  },
);

PromptInputSubmit.displayName = "PromptInputSubmit";

export {
  PromptInput,
  PromptInputHeader,
  PromptInputBody,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputTools,
  PromptInputButton,
  PromptInputSubmit,
};
