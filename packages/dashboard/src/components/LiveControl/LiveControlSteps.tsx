import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, CircleAlert, Loader2 } from "lucide-react";
import { cn } from "@octop/ui";
import {
  resolveDeferredToolLabel,
  resolveToolLabel,
  useToolDisplayNames,
} from "@/hooks/useToolDisplayNames";
import type { LiveStep } from "./liveControlModel";

/** The current step; the ones before it unfold below. */
export default function LiveControlSteps({ steps }: { steps: LiveStep[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const step = steps.at(-1);
  if (!step) return null;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-[13px] text-foreground"
        onClick={() => setOpen((value) => !value)}
      >
        <StepRow step={step} />
        <span className="ml-auto flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
          {t("liveControl.steps", { count: steps.length })}
          <ChevronDown
            size={13}
            className={cn("transition-transform", open && "rotate-180")}
          />
        </span>
      </button>
      {open && steps.length > 1 ? (
        <ol className="m-0 flex max-h-32 list-none flex-col gap-1 overflow-y-auto p-0 text-xs text-muted-foreground">
          {steps
            .slice(0, -1)
            .reverse()
            .map((item) => (
              <li key={item.id} className="flex min-w-0 items-center gap-2">
                <StepRow step={item} />
              </li>
            ))}
        </ol>
      ) : null}
    </>
  );
}

function StepRow({ step }: { step: LiveStep }) {
  const toolName = useToolDisplayNames();
  const label =
    resolveDeferredToolLabel(step.tool.name, step.tool.arguments, toolName) ??
    resolveToolLabel(step.tool.name, step.tool.displayName, toolName);
  return (
    <>
      <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
        {step.running ? (
          <Loader2 size={13} className="animate-spin text-(--focus-accent)" />
        ) : step.failed ? (
          <CircleAlert size={13} className="text-destructive" />
        ) : (
          <Check size={13} className="text-(--success)" />
        )}
      </span>
      <span className="min-w-0 truncate">
        {step.app ? `${label} · ${step.app}` : label}
      </span>
    </>
  );
}
