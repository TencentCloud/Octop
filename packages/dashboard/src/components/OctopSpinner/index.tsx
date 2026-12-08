import { cn } from "@octop/ui";

interface OctopSpinnerProps {
  /** antd appends `${prefixCls}-dot` when this is the ConfigProvider indicator. */
  className?: string;
}

/**
 * Loading indicator wired globally as the antd Spin indicator: a faint
 * track with a short brand arc and an empty center. The logo splash stays
 * on the first-paint boot screen in index.html.
 */
export default function OctopSpinner({ className }: OctopSpinnerProps) {
  return (
    <span
      className={cn(
        "relative inline-block size-[var(--octop-spinner-size,32px)] align-middle text-[0px]",
        className,
      )}
    >
      <span className="box-border absolute inset-0 rounded-full border-[length:var(--octop-spinner-ring-width,2.5px)] border-[color-mix(in_srgb,var(--primary)_14%,transparent)]" />
      <span className="octop-spinner-ring absolute inset-0 rounded-full" />
    </span>
  );
}
