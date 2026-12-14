import { Alert } from "antd";
import { useTranslation } from "react-i18next";
import type { HitlActionRequest } from "../../../api/types/hitl";
import type { HitlDecisionHandler } from "../utils/hitlSessionPolicy";
import HitlApprovalCard from "./HitlApprovalCard";
import styles from "../index.module.less";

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
    <div className={styles.scheduledRunBanner}>
      <div className={styles.scheduledRunBannerTrack}>
        <Alert type="info" showIcon message={hint} />
        {phase !== "waiting_approval" && partialText ? (
          <div className={styles.scheduledRunPartial}>{partialText}</div>
        ) : null}
        {phase === "waiting_approval" && showCard && actions.length > 0 ? (
          <div className={styles.scheduledRunApproval}>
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
