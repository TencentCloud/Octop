import { Alert } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { HitlActionRequest } from "@/api/types/hitl";
import type { HitlDecisionHandler } from "@/utils/hitlSessionPolicy";
import HitlApprovalCard from "@/components/hitl/HitlApprovalCard";

interface ScheduledRunBannerProps {
  phase: "idle" | "queued" | "running" | "waiting_approval";
  partialText: string;
  actions: HitlActionRequest[];
  pendingId?: string;
  showCard: boolean;
  onDecision: HitlDecisionHandler;
}

export default function ScheduledRunBanner({
  phase,
  partialText,
  actions,
  pendingId,
  showCard,
  onDecision,
}: ScheduledRunBannerProps) {
  const { t } = useTranslation();
  if (phase === "idle") return null;
  const hint =
    phase === "waiting_approval"
      ? t("cronJobs.runs.approvalHint")
      : phase === "queued"
        ? t("cronJobs.runs.queuedHint")
        : t("cronJobs.runs.runningHint");
  return (
    <div className="scheduled-run-banner box-border mb-2 w-full px-(--chat-column-pad-x,32px) max-md:px-3">
      <div className="scheduled-run-banner-track box-border mx-auto w-full min-w-70 max-w-(--chat-column-max,960px)">
        <Alert type="info" showIcon message={hint} />
        {phase !== "waiting_approval" && partialText ? (
          <div className="mt-2 text-[13px] whitespace-pre-wrap text-muted-foreground">
            {partialText}
          </div>
        ) : null}
        {phase === "waiting_approval" && showCard && actions.length > 0 ? (
          <div className="mt-2">
            <HitlApprovalCard
              actions={actions}
              status="pending"
              pendingId={pendingId}
              onDecision={onDecision}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
