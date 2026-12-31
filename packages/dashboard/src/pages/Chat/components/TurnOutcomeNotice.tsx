import { Button, cn } from "@octop/ui";
import {
  AlertCircle,
  AlertTriangle,
  CircleSlash,
  Info,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TurnOutcome } from "@/api/modules/octopThreads";
import { TURN_INSET_CLASS } from "./messageListRender";

export interface TurnOutcomeNoticeProps {
  lastTurn: TurnOutcome;
  canResume: boolean;
  isStreaming: boolean;
  onResume: (resumeTurnId: string) => void;
  /**
   * "inline" drops the list-footer chrome: the caller renders it inside the
   * turn itself (above the message action row), so it must not carry the
   * turn-inset grid or the negative margin that tightens the footer gap.
   */
  variant?: "footer" | "inline";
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
  return <RefreshCw size={13} strokeWidth={2} className="animate-spin" />;
}

/**
 * Inline (in-turn) tint per tone. The aborted label is a quiet terminal state,
 * so it reads in the secondary text color with a muted mark instead of body
 * foreground — it must not be mistaken for part of the reply.
 */
const INLINE_TONE_CLASS: Record<TurnOutcomeTone, string> = {
  aborted: "text-muted-foreground/65",
  error: "text-destructive",
  warning: "text-warning-foreground",
  info: "text-muted-foreground",
};

function renderInlineIcon(tone: TurnOutcomeTone) {
  if (tone === "error") {
    return <AlertCircle size={13} strokeWidth={2} aria-hidden />;
  }
  if (tone === "warning") {
    return <AlertTriangle size={13} strokeWidth={2} aria-hidden />;
  }
  if (tone === "aborted") {
    return <CircleSlash size={14} strokeWidth={2} aria-hidden />;
  }
  return <Info size={13} strokeWidth={2} aria-hidden />;
}

export default function TurnOutcomeNotice({
  lastTurn,
  canResume,
  isStreaming,
  onResume,
  variant = "footer",
}: TurnOutcomeNoticeProps) {
  const { t } = useTranslation();
  if (!shouldShowTurnOutcome(lastTurn)) return null;
  const showResume = Boolean(canResume && lastTurn.can_resume);
  if (lastTurn.status === "failed" && variant === "inline") {
    return showResume ? (
      <Button
        size="small"
        className="h-6"
        disabled={isStreaming}
        onClick={() => onResume(lastTurn.id)}
      >
        {t("chat.turn.resume")}
      </Button>
    ) : null;
  }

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

  const hasBody = Boolean(description || showResume);
  const icon = renderToneIcon(lastTurn, tone);

  if (variant === "inline") {
    return (
      <div
        role="status"
        className={cn(
          `turnOutcome_${tone}`,
          "flex min-w-0 items-start gap-1.5 text-xs leading-[1.5]",
          tone === "aborted" && "text-[13px]",
          INLINE_TONE_CLASS[tone],
        )}
      >
        <span className="inline-flex h-[1.5em] flex-none items-center justify-center opacity-80">
          {renderInlineIcon(tone)}
        </span>
        <div className="min-w-0">
          <span className="wrap-break-word">{message}</span>
          {description ? (
            <span className="ms-1.5 opacity-80">{description}</span>
          ) : null}
          {showResume ? (
            <Button
              size="small"
              className="ms-2 h-6 align-baseline"
              disabled={isStreaming}
              onClick={() => onResume(lastTurn.id)}
            >
              {t(
                lastTurn.status === "limit_reached"
                  ? "chat.turn.newBudget"
                  : "chat.turn.resume",
              )}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className={cn(TURN_INSET_CLASS, "-mt-2.5")}>
      <div className="min-w-0 pb-3">
        <div
          className={cn(
            "inline-flex w-fit max-w-full box-border items-center gap-[7px] rounded-full border border-border/60 bg-muted/60 px-3 py-[5px] text-xs leading-normal text-muted-foreground",
            `turnOutcome_${tone}`,
            tone === "aborted" &&
              "rounded-none border-0 bg-transparent p-0 text-[13px] text-muted-foreground/65",
            tone === "error" &&
              "border-[color-mix(in_srgb,var(--ant-color-error,#ff4d4f)_24%,transparent)] bg-[color-mix(in_srgb,var(--ant-color-error,#ff4d4f)_8%,transparent)] text-foreground",
            tone === "warning" &&
              "border-[color-mix(in_srgb,var(--ant-color-warning,#faad14)_24%,transparent)] bg-[color-mix(in_srgb,var(--ant-color-warning,#faad14)_9%,transparent)] text-foreground",
            tone === "info" &&
              "border-[color-mix(in_srgb,var(--ant-color-info,#1677ff)_24%,transparent)] bg-[color-mix(in_srgb,var(--ant-color-info,#1677ff)_8%,transparent)] text-foreground",
            hasBody &&
              "turnOutcomeBlock flex items-start rounded-[10px] px-3 py-2",
          )}
          role="status"
        >
          {icon ? (
            <span
              className={cn(
                "mt-px inline-flex flex-none items-center justify-center",
                tone === "error" && "text-[#ff4d4f]",
                tone === "warning" && "text-[#faad14]",
                tone === "info" && "text-[#1677ff]",
              )}
              aria-hidden
            >
              {icon}
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <div
              className={cn(
                "wrap-break-word",
                tone === "aborted" ? "font-normal" : "font-medium",
              )}
            >
              {message}
            </div>
            {description ? (
              <div className="mt-0.5 text-xs text-muted-foreground">
                {description}
              </div>
            ) : null}
          </div>
          {showResume ? (
            <div className="ms-1.5 flex-none self-center">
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
