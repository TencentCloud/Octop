import { cn } from "@octop/ui";

interface AutoModelIconProps {
  className?: string;
  size?: number;
}

/**
 * Custom mark for automatic model routing:
 * symmetric orbital arcs (auto-switching) framing a 4-point spark (AI model).
 */
export function AutoModelIcon({ className, size = 16 }: AutoModelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      {/* Top orbital arc */}
      <path
        d="M4.6 8.4A8.2 8.2 0 0 1 19.4 8.4"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M17.2 8.9L19.6 8.6L19.4 6.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Bottom orbital arc */}
      <path
        d="M19.4 15.6A8.2 8.2 0 0 1 4.6 15.6"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M6.8 15.1L4.4 15.4L4.6 17.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Center 4-point AI spark */}
      <path
        d="M12 7.2L13.35 10.65L16.8 12L13.35 13.35L12 16.8L10.65 13.35L7.2 12L10.65 10.65L12 7.2Z"
        fill="currentColor"
      />
    </svg>
  );
}
