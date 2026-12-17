import * as React from "react";
import { Button } from "@octop/ui/components/button";
import { cn } from "@octop/ui/lib/utils";

function Suggestions({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="ai-suggestions"
      className={cn(
        "flex flex-wrap items-center justify-center gap-2",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface SuggestionProps extends Omit<
  React.ComponentProps<typeof Button>,
  "onClick"
> {
  suggestion?: string;
  onSelectSuggestion?: (suggestion: string) => void;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}

function Suggestion({
  suggestion,
  onSelectSuggestion,
  onClick,
  variant = "outline",
  size = "sm",
  className,
  children,
  ...props
}: SuggestionProps) {
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      data-slot="ai-suggestion"
      className={cn(
        "h-auto rounded-full border-border bg-background px-3.5 py-1.5 text-xs font-normal text-foreground shadow-none transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-px hover:bg-accent active:scale-[0.98]",
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        if (suggestion) {
          onSelectSuggestion?.(suggestion);
        }
      }}
      {...props}
    >
      {children ?? suggestion}
    </Button>
  );
}

export { Suggestions, Suggestion };
