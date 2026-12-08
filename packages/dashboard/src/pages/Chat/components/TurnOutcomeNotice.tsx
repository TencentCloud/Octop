import { Button } from "antd";
import cx from "classnames";
import { AlertCircle, AlertTriangle, Info, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TurnOutcome } from "../../../api/modules/octopThreads";
import styles from "../index.module.less";

export interface TurnOutcomeNoticeProps {
  lastTurn: TurnOutcome;
  canResume: boolean;
  isStreaming: boolean;
  onResume: (resumeTurnId: string) => void;
}

export function shouldShowTurnOutcome(
  lastTurn: TurnOutcome | null | undefined,
): boolean {
  return Boolean(
    lastTurn &&
      lastTurn.status !== "done" &&
      (lastTurn.status !== "running" ||
        ["waiting", "resuming", "unconfirmed"].includes(lastTurn.phase)),
  );
}

type TurnOutcomeTone = "aborted" | "error" | "warning" | "info";

function resolveTone(lastTurn: TurnOutcome): TurnOutcomeTone {
  if (lastTurn.status === "aborted") return "aborted";
  if (lastTurn.status === "failed") return "error";
  if (lastTurn.status === "limit_reached") return "warning";
  return "info";
}

function renderToneIcon(lastTurn: TurnOutcome, tone: TurnOutcomeTone) {
  if (tone === "aborted") return null;
  if (tone === "error") return <AlertCircle size={14} strokeWidth={1.9} />;
  if (tone === "warning") return <AlertTriangle size={14} strokeWidth={1.9} />;
  if (lastTurn.phase === "unconfirmed") {
    return <Info size={14} strokeWidth={1.9} />;
  }
  return (
    <RefreshCw size={13} strokeWidth={2} className={styles.turnOutcomeSpin} />
  );
}

export default function TurnOutcomeNotice({
  lastTurn,
  canResume,
  isStreaming,
  onResume,
}: TurnOutcomeNoticeProps) {
  const { t } = useTranslation();
  if (!shouldShowTurnOutcome(lastTurn)) return null;

  const tone = resolveTone(lastTurn);
  const message =
    lastTurn.status === "running"
      ? t(
          lastTurn.phase === "unconfirmed"
            ? "chat.turn.unconfirmed"
            : lastTurn.phase === "waiting"
            ? "chat.turn.waiting"
            : "chat.turn.resuming",
          {
            current:
              lastTurn.resume_count + (lastTurn.phase === "waiting" ? 1 : 0),
            max: lastTurn.max_attempts,
            seconds: Math.ceil(lastTurn.retry_after || 0),
          },
        )
      : t("chat.turn." + lastTurn.status) +
        (lastTurn.provider_status
          ? " (HTTP " + lastTurn.provider_status + ")"
          : lastTurn.recursion_limit
          ? " (" + lastTurn.recursion_limit + ")"
          : "");

  const description =
    lastTurn.status === "limit_reached" && !lastTurn.can_resume
      ? t("chat.turn.limitHint")
      : undefined;

  const showResume = Boolean(canResume && lastTurn.can_resume);
  const hasBody = Boolean(description || showResume);
  const icon = renderToneIcon(lastTurn, tone);

  return (
    <div className={styles.turnInset}>
      <div className={styles.turnOutcomeSlot}>
        <div
          className={cx(
            styles.turnOutcomeNotice,
            styles[`turnOutcome_${tone}`],
            hasBody && styles.turnOutcomeBlock,
          )}
          role="status"
        >
          {icon ? (
            <span className={styles.turnOutcomeIcon} aria-hidden>
              {icon}
            </span>
          ) : null}
          <div className={styles.turnOutcomeContent}>
            <div className={styles.turnOutcomeTitle}>{message}</div>
            {description ? (
              <div className={styles.turnOutcomeDesc}>{description}</div>
            ) : null}
          </div>
          {showResume ? (
            <div className={styles.turnOutcomeAction}>
              <Button
                size="small"
                disabled={isStreaming}
                onClick={() => onResume(lastTurn.id)}
              >
                {t(
                  lastTurn.status === "limit_reached"
                    ? "chat.turn.newBudget"
                    : "chat.turn.resume",
                )}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
