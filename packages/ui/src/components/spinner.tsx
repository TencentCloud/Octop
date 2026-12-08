import * as React from "react";
import { Loader2Icon } from "lucide-react";

import { cn } from "../lib/utils";

export interface SpinnerProps extends React.ComponentProps<"svg"> {
  size?: number;
}

function Spinner({ className, size, ...props }: SpinnerProps) {
  return (
    <Loader2Icon
      role="status"
      aria-label="Loading"
      data-slot="spinner"
      size={size}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
