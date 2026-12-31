import * as React from "react";
import { Loader2Icon } from "lucide-react";
import { cn } from "../lib/utils";

export interface LoaderProps extends React.ComponentProps<"span"> {
  size?: number;
}

function Loader({ size = 16, className, ...props }: LoaderProps) {
  return (
    <span
      data-slot="ai-loader"
      className={cn("inline-flex items-center justify-center", className)}
      {...props}
    >
      <Loader2Icon
        style={{ width: size, height: size }}
        className="animate-spin text-muted-foreground"
      />
    </span>
  );
}

function Shimmer({
  className,
  children,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="ai-shimmer"
      className={cn("inline-block shimmer", className)}
      {...props}
    >
      {children}
    </span>
  );
}

export { Loader, Shimmer };
