import { Button, cn } from "@octop/ui";
import { AlertCircle, AlertTriangle, Info, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TurnOutcome } from "@/api/modules/octopThreads";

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
  return <RefreshCw size={13} strokeWidth={2} className="animate-spin" />;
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
    <div className="box-border w-full px-(--chat-column-pad-x,32px) max-md:px-3">
      <div className="mx-auto max-w-(--chat-column-max,960px) min-w-70 pb-3 pl-[calc(var(--chat-msg-avatar-slot,48px)+var(--chat-msg-gutter,4px))]">
        <div
          className={cn(
            "inline-flex w-fit max-w-full box-border items-center gap-[7px] rounded-full border border-border/60 bg-muted/60 px-3 py-[5px] text-xs leading-normal text-muted-foreground",
            `turnOutcome_${tone}`,
            tone === "aborted" &&
              "rounded-none border-0 bg-transparent p-0 text-[13px] text-muted-foreground",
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
                "break-words",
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
