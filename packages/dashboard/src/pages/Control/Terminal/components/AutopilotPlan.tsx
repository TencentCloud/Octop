import { Button } from "@/ui";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  AutopilotStatus,
  AutopilotStep,
} from "../../../../hooks/useTerminalAutopilot";

interface AutopilotPlanProps {
  status: AutopilotStatus;
  steps: AutopilotStep[];
  currentIndex: number;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onRetry: () => void;
  onSkip: () => void;
  canStart: boolean;
}

export default function AutopilotPlan({
  status,
  steps,
  currentIndex,
  onStart,
  onPause,
  onResume,
  onStop,
  onRetry,
  onSkip,
  canStart,
}: AutopilotPlanProps) {
  const { t } = useTranslation();

  const total = steps.length;
  const current = total > 0 ? currentIndex + 1 : 0;

  return (
    <div className="shrink-0 rounded-[10px] bg-muted px-2.5 pt-[9px] pb-2.5">
      {steps.length > 0 && (
        <>
          <div className="mb-1 text-[12px] font-semibold text-muted-foreground">
            {t("terminal.ai.autopilotPlan")}
          </div>
          <div className="mb-1.5 text-[11px] text-muted-foreground">
            {t("terminal.ai.autopilotStepOf", { current, total })}
          </div>
          <ol className="mt-0 mr-0 mb-2 ml-0 max-h-[120px] overflow-y-auto pl-[18px]">
            {steps.map((step, idx) => (
              <li
                key={step.id}
                className={cn(
                  "mb-1 text-[11px] text-muted-foreground",
                  idx === currentIndex && "text-foreground",
                )}
              >
                <code className="break-all font-['JetBrains_Mono','Consolas',monospace]">
                  {step.command}
                </code>
              </li>
            ))}
          </ol>
        </>
      )}

      {status === "done" && (
        <div className="mb-2 text-[12px] text-success">
          {t("terminal.ai.autopilotDone")}
        </div>
      )}
      {status === "failed" && (
        <div className="mb-2 text-[12px] text-destructive">
          {t("terminal.ai.autopilotFailed")}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {(status === "idle" || status === "done" || status === "failed") && (
          <Button
            type="primary"
            size="small"
            disabled={!canStart}
            onClick={onStart}
          >
            {t("terminal.ai.autopilotStart")}
          </Button>
        )}
        {status === "running" && (
          <Button size="small" onClick={onPause}>
            {t("terminal.ai.autopilotPause")}
          </Button>
        )}
        {status === "paused" && (
          <Button type="primary" size="small" onClick={onResume}>
            {t("terminal.ai.autopilotResume")}
          </Button>
        )}
        {(status === "running" ||
          status === "paused" ||
          status === "planning") && (
          <Button size="small" danger onClick={onStop}>
            {t("terminal.ai.autopilotStop")}
          </Button>
        )}
        {status === "failed" && (
          <>
            <Button size="small" onClick={onRetry}>
              {t("terminal.ai.autopilotRetry")}
            </Button>
            <Button size="small" onClick={onSkip}>
              {t("terminal.ai.autopilotSkip")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
