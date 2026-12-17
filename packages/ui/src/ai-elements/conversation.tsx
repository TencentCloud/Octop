import * as React from "react";
import { ArrowDownIcon } from "lucide-react";
import { Button } from "@octop/ui/components/button";
import { cn } from "@octop/ui/lib/utils";

const Conversation = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-conversation"
    className={cn(
      "relative flex min-h-0 flex-1 flex-col overflow-hidden",
      className,
    )}
    {...props}
  >
    {children}
  </div>
));
Conversation.displayName = "Conversation";

const ConversationContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-conversation-content"
    className={cn("flex flex-col gap-6 px-4 py-6 md:px-6", className)}
    {...props}
  >
    {children}
  </div>
));
ConversationContent.displayName = "ConversationContent";

export interface ConversationEmptyStateProps extends Omit<
  React.ComponentProps<"div">,
  "title"
> {
  title?: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
}

function ConversationEmptyState({
  title,
  description,
  icon,
  className,
  children,
  ...props
}: ConversationEmptyStateProps) {
  return (
    <div
      data-slot="ai-conversation-empty-state"
      className={cn(
        "flex w-full flex-col items-center justify-center gap-3 p-6 text-center",
        className,
      )}
      {...props}
    >
      {icon ? (
        <div
          data-slot="ai-conversation-empty-icon"
          className="flex size-12 items-center justify-center rounded-2xl border border-border bg-card text-foreground shadow-xs"
        >
          {icon}
        </div>
      ) : null}
      {title || description ? (
        <div className="space-y-1">
          {title ? (
            <h3 className="text-lg font-semibold tracking-tight text-foreground">
              {title}
            </h3>
          ) : null}
          {description ? (
            <p className="text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

export interface ConversationScrollButtonProps extends React.ComponentProps<
  typeof Button
> {
  unreadCount?: number;
}

function ConversationScrollButton({
  className,
  unreadCount = 0,
  children,
  ...props
}: ConversationScrollButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      data-slot="ai-conversation-scroll-button"
      className={cn(
        "relative size-9 rounded-full border-border bg-background/95 text-foreground shadow-md backdrop-blur-sm hover:bg-accent",
        className,
      )}
      {...props}
    >
      {children ?? <ArrowDownIcon className="size-4" />}
      {unreadCount > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -top-1.5 -right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium tabular-nums text-primary-foreground"
        >
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      ) : null}
    </Button>
  );
}

export {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
};
