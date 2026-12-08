import type { ReactNode } from "react";
import { Button, Tooltip } from "@/ui";
import { cn } from "@octop/ui";

import { useIsMobile } from "../../hooks/useIsMobile";

export interface SetupGuideStep {
  label: string;
  detail?: string;
}

export interface SetupGuideAction {
  label: ReactNode;
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  type?: "primary" | "default";
  danger?: boolean;
  title?: string;
}

interface StreamSetupGuideProps {
  icon: ReactNode;
  title?: string;
  description?: string;
  steps: SetupGuideStep[];
  primaryAction?: SetupGuideAction;
  secondaryAction?: SetupGuideAction;
  /** Optional third action (e.g. uninstall) rendered after the main pair. */
  extraAction?: SetupGuideAction;
  /** Further actions rendered after ``extraAction``. */
  moreActions?: SetupGuideAction[];
  /** Callout rendered immediately above the action buttons. */
  notice?: ReactNode;
  className?: string;
  /** Widen the card for longer explanatory copy. */
  wide?: boolean;
  /**
   * Borderless tip layout (no card chrome), closer to Tasks empty state.
   * Prefer for page-level empty guides that sit directly in PageShell.
   */
  plain?: boolean;
}

function ActionButton({ action }: { action: SetupGuideAction }) {
  const isMobile = useIsMobile();
  const button = (
    <Button
      block={isMobile}
      autoInsertSpace={false}
      type={action.type ?? "primary"}
      danger={action.danger}
      icon={action.icon}
      loading={action.loading}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
  if (!action.title) return button;
  // Span wrapper so tooltips still work on disabled buttons.
  return (
    <Tooltip title={action.title}>
      <span className="inline-flex max-md:block max-md:w-full">{button}</span>
    </Tooltip>
  );
}

export default function StreamSetupGuide({
  icon,
  title,
  description,
  steps,
  primaryAction,
  secondaryAction,
  extraAction,
  moreActions,
  notice,
  className,
  wide,
  plain,
}: StreamSetupGuideProps) {
  const hasActions =
    primaryAction || secondaryAction || extraAction || moreActions?.length;
  return (
    <div
      className={cn(
        "box-border flex items-center justify-center",
        plain
          ? "size-full items-start justify-center px-6 pt-16 pb-12 max-md:px-4 max-md:pt-3 max-md:pb-6"
          : "h-full min-h-[240px] w-full p-6 max-md:items-start max-md:px-4 max-md:pt-3 max-md:pb-4",
        className,
      )}
    >
      <div
        className={cn(
          "flex flex-col items-center text-center",
          plain
            ? "w-[min(100%,440px)] gap-3 rounded-none border-0 bg-transparent p-0 shadow-none"
            : cn(
                "gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-[0_1px_2px_0_rgba(0,0,0,0.05)] max-md:px-4 max-md:py-5",
                wide ? "w-[min(100%,480px)]" : "w-[min(100%,420px)]",
              ),
        )}
      >
        <div className="flex items-center justify-center text-muted-foreground/70">
          {icon}
        </div>
        {title ? (
          <h3
            className={cn(
              "m-0 text-lg leading-[1.25] font-semibold text-foreground",
              plain && "mt-2 max-md:mt-0",
            )}
          >
            {title}
          </h3>
        ) : null}
        {description ? (
          <p
            className={cn(
              "m-0 text-sm leading-[1.6] text-muted-foreground",
              plain && "mb-2",
            )}
          >
            {description}
          </p>
        ) : null}
        {steps.length > 0 ? (
          <ol
            className={cn(
              "m-0 flex w-full list-none flex-col gap-2.5 p-0 text-left",
              plain ? "my-2" : "mt-1",
            )}
          >
            {steps.map((step, index) => (
              <li key={index} className="flex items-start gap-2.5">
                <span className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary dark:bg-primary/15">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 pt-px">
                  <div className="text-sm leading-normal font-medium text-foreground">
                    {step.label}
                  </div>
                  {step.detail ? (
                    <div className="mt-0.5 text-xs leading-normal text-muted-foreground">
                      {step.detail}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        ) : null}
        {notice ? (
          <div className="flex w-full justify-center">{notice}</div>
        ) : null}
        {hasActions ? (
          <div
            className={cn(
              "flex w-full flex-wrap justify-center gap-2 max-md:grid max-md:grid-cols-1",
              plain ? "mt-3" : "mt-1",
            )}
          >
            {primaryAction ? <ActionButton action={primaryAction} /> : null}
            {secondaryAction ? <ActionButton action={secondaryAction} /> : null}
            {extraAction ? <ActionButton action={extraAction} /> : null}
            {moreActions?.map((action) => (
              <ActionButton key={String(action.label)} action={action} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
