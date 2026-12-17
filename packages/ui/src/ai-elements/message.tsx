import * as React from "react";
import { Button } from "@octop/ui/components/button";
import { cn } from "@octop/ui/lib/utils";

export type MessageRole = "user" | "assistant" | "system" | (string & {});

export interface MessageProps extends React.ComponentPropsWithoutRef<"div"> {
  from: MessageRole;
}

const Message = React.forwardRef<HTMLDivElement, MessageProps>(
  ({ from, className, children, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="ai-message"
      data-from={from}
      className={cn(
        "group/message octop-msg-in flex w-full gap-3",
        from === "user" ? "is-user justify-end" : "is-assistant justify-start",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  ),
);
Message.displayName = "Message";

const MessageContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<"div">
>(({ className, children, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="ai-message-content"
    className={cn(
      "flex min-w-0 max-w-full flex-col gap-2 text-sm leading-relaxed text-foreground",
      className,
    )}
    {...props}
  >
    {children}
  </div>
));
MessageContent.displayName = "MessageContent";

export interface MessageAvatarProps extends React.ComponentProps<"div"> {
  src?: string;
  alt?: string;
  name?: string;
  fallback?: React.ReactNode;
}

function MessageAvatar({
  src,
  alt,
  name,
  fallback,
  className,
  children,
  ...props
}: MessageAvatarProps) {
  const initial = name ? name.slice(0, 1).toUpperCase() : "AI";

  return (
    <div
      data-slot="ai-message-avatar"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground select-none",
        className,
      )}
      {...props}
    >
      {children ? (
        children
      ) : src ? (
        <img
          src={src}
          alt={alt ?? name ?? "avatar"}
          className="size-full object-cover"
        />
      ) : (
        <span>{fallback ?? initial}</span>
      )}
    </div>
  );
}

function MessageResponse({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="ai-message-response"
      className={cn(
        "min-w-0 wrap-break-word text-sm leading-relaxed",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

function MessageActions({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="ai-message-actions"
      className={cn("flex items-center gap-1", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface MessageActionProps extends React.ComponentProps<
  typeof Button
> {
  label?: string;
  tooltip?: string;
}

function MessageAction({
  label,
  tooltip,
  className,
  children,
  variant = "ghost",
  size = "icon",
  ...props
}: MessageActionProps) {
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      data-slot="ai-message-action"
      title={tooltip ?? label}
      aria-label={label ?? tooltip}
      className={cn(
        "size-7 text-muted-foreground transition-[background-color,color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-accent hover:text-foreground",
        className,
      )}
      {...props}
    >
      {children}
      {label ? <span className="sr-only">{label}</span> : null}
    </Button>
  );
}

export {
  Message,
  MessageContent,
  MessageAvatar,
  MessageResponse,
  MessageActions,
  MessageAction,
};
