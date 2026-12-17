import { cn } from "@octop/ui";
import { OctopEmptyMascot } from "../EmptyState/OctopEmptyMascot";

export interface ErrorFallbackAction {
  label: string;
  onClick: () => void;
  /** ``primary`` is the one action the page wants you to take. */
  variant?: "primary" | "default";
}

interface ErrorFallbackProps {
  title: string;
  subtitle: string;
  /** What the app actually threw. Hidden unless asked for — it is for a bug
   *  report, not for the person staring at the screen. */
  detail?: string | null;
  /** Label for the disclosure that hides ``detail``. */
  detailsLabel: string;
  /** Buttons, in reading order. */
  actions: ErrorFallbackAction[];
  /** Fill parent content pane instead of 100dvh when rendered inside MainLayout. */
  compact?: boolean;
}

/**
 * Full-viewport failure surface: mascot, one title, one sentence, actions.
 *
 * It follows the same shape as the boot splash, the offline panel and the 404
 * page, because four failure renders that each invent their own layout is what
 * makes an app feel assembled from parts. The raw exception is deliberately
 * demoted into a disclosure — it used to be the subtitle, which meant a user
 * whose tab lost a chunk was greeted by "Failed to fetch dynamically imported
 * module".
 *
 * The buttons are plain ones rather than antd's: this component renders *above*
 * the ConfigProvider, so an antd Button here inherits none of the app's theme
 * and arrives in stock blue with the stock prefix. A crash page is the last
 * place that should look like a different product — and the last place worth
 * depending on the theme layer, which may itself be what broke.
 */
export default function ErrorFallback({
  title,
  subtitle,
  detail,
  detailsLabel,
  actions,
  compact = false,
}: ErrorFallbackProps) {
  return (
    <div
      className={
        compact
          ? "box-border flex h-full w-full min-h-0 flex-1 items-center justify-center p-6"
          : "box-border flex min-h-dvh items-center justify-center p-6"
      }
      role="alert"
    >
      <div className="flex max-w-[460px] flex-col items-center text-center">
        <OctopEmptyMascot size={132} className="mx-auto my-0 block" />
        <h1 className="mt-2 mb-0 text-[22px] leading-[1.4] font-semibold text-foreground">
          {title}
        </h1>
        <p className="mt-2 mb-0 text-sm leading-[1.6] text-foreground/80">
          {subtitle}
        </p>
        <div className="mt-[22px] flex flex-wrap items-center justify-center gap-2.5">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              className={cn(
                "h-9 cursor-pointer rounded-[10px] px-[18px] font-sans text-sm leading-none font-medium transition-[background-color,border-color,opacity] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                action.variant === "primary"
                  ? "border border-transparent bg-primary text-primary-foreground hover:opacity-88"
                  : "border border-border/60 bg-transparent text-foreground hover:border-primary hover:text-primary",
              )}
            >
              {action.label}
            </button>
          ))}
        </div>
        {detail ? (
          <details className="group mt-[26px] w-full">
            <summary className="cursor-pointer list-none text-[12.5px] text-muted-foreground select-none before:me-1.5 before:inline-block before:transition-transform before:duration-150 before:content-['›'] group-open:before:rotate-90 hover:text-foreground/80 [&::-webkit-details-marker]:hidden">
              {detailsLabel}
            </summary>
            <pre className="mt-2.5 mb-0 max-h-[180px] overflow-auto rounded-lg bg-muted p-2.5 text-start text-xs leading-[1.55] break-words whitespace-pre-wrap text-foreground/80">
              {detail}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}
