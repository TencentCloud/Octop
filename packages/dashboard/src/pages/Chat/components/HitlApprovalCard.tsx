import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, Card, CardContent, cn } from "@octop/ui";
import type { HitlActionRequest } from "../../../api/types/hitl";
import { useToolDisplayNames } from "../hooks/toolDisplayNames";
import type { HitlRequestResolution } from "../hooks/sseHelpers";
import type { HitlDecisionHandler } from "../utils/hitlSessionPolicy";
import {
  summarizeHitlAction,
  type HitlTranslate,
} from "../utils/summarizeHitlAction";

export interface HitlApprovalCardProps {
  actions: HitlActionRequest[];
  status: "pending" | "approved" | "rejected";
  resolution?: HitlRequestResolution;
  onDecision?: HitlDecisionHandler;
  pendingId?: string;
  /** Team member who asked for this approval. */
  speakerName?: string;
}

function uniqueToolNames(actions: HitlActionRequest[]): string[] {
  return [
    ...new Set(
      actions
        .map((action) => action.name.trim())
        .filter((name) => name.length > 0),
    ),
  ];
}

export default function HitlApprovalCard({
  actions,
  status,
  resolution,
  onDecision,
  pendingId,
  speakerName,
}: HitlApprovalCardProps) {
  const { t } = useTranslation();
  const toolLabelOf = useToolDisplayNames();
  const interactive = status === "pending" && Boolean(onDecision);
  const emit = (
    decisions: Array<{ type: string; message?: string }>,
    policy?: Parameters<NonNullable<HitlDecisionHandler>>[1],
  ) => {
    if (pendingId) onDecision?.(decisions, policy, pendingId);
    else if (policy) onDecision?.(decisions, policy);
    else onDecision?.(decisions);
  };
  const toolNames = uniqueToolNames(actions);
  const allowToolsLabel =
    toolNames.length > 1
      ? t("chat.hitl.allowTools", "Allow these tools for this chat")
      : t("chat.hitl.allowTool", "Allow this tool for this chat");

  const resolvedLabel =
    status === "rejected"
      ? t("chat.hitl.rejectedLabel", "Rejected")
      : resolution === "allow_all"
        ? t("chat.hitl.allowedAll", "Allowed all for this chat")
        : resolution === "allow_tool"
          ? toolNames.length > 1
            ? t("chat.hitl.allowedTools", "Allowed these tools for this chat")
            : t("chat.hitl.allowedTool", "Allowed this tool for this chat")
          : t("chat.hitl.approved", "Approved");

  return (
    <Card
      className="octop-blur-in box-border w-full max-w-(--chat-column-max,960px) gap-0 border-primary/35 bg-primary/5 py-0 shadow-xs transition-[border-color,background-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
      role="status"
    >
      <CardContent className="p-4 max-md:p-3">
        <div className="mb-2.5 flex items-center gap-2">
          <span
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
            aria-hidden="true"
          >
            <ShieldAlert className="size-4" strokeWidth={2} />
          </span>
          <div className="text-sm font-semibold text-foreground">
            {t("chat.hitl.title", "Confirm this action")}
          </div>
        </div>
        {speakerName ? (
          <p className="-mt-0.5 mr-0 mb-2.5 ml-9 text-sm leading-snug text-muted-foreground">
            {t("chat.hitl.memberRequest", {
              name: speakerName,
              defaultValue: "{{name}} is asking to run this",
            })}
          </p>
        ) : null}
        {actions.map((action, idx) => {
          const view = summarizeHitlAction(
            action.name,
            action.args,
            t as HitlTranslate,
            toolLabelOf(action.name),
            action.description,
          );
          return (
            <div
              key={`${action.name}-${idx}`}
              className="[&+&]:mt-3 [&+&]:border-t [&+&]:border-border [&+&]:pt-3"
            >
              <div className="mb-1 text-sm font-semibold text-primary">
                {view.toolLabel}
              </div>
              {view.summary && view.summary !== view.toolLabel ? (
                <p className="m-0 mb-2.5 text-sm leading-relaxed text-foreground">
                  {view.summary}
                </p>
              ) : null}
              {view.rows.length > 0 ? (
                <dl className="m-0 flex flex-col gap-1.5">
                  {view.rows.map((row, rowIdx) => (
                    <div
                      key={`${row.label}-${rowIdx}`}
                      className="grid grid-cols-[minmax(64px,72px)_minmax(0,1fr)] items-start gap-2.5 text-sm leading-normal max-md:grid-cols-1 max-md:gap-0.5"
                    >
                      <dt className="m-0 font-normal text-muted-foreground">
                        {row.label}
                      </dt>
                      <dd
                        className={cn(
                          "m-0 wrap-anywhere whitespace-pre-wrap text-foreground",
                          row.mono && "font-mono text-xs",
                        )}
                      >
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
          );
        })}
        {interactive ? (
          <>
            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-3 max-[421px]:grid-cols-1">
              <Button
                type="button"
                size="sm"
                onClick={() => emit(actions.map(() => ({ type: "approve" })))}
              >
                {t("chat.hitl.approve", "Approve")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                title={allowToolsLabel}
                onClick={() =>
                  emit(
                    actions.map(() => ({ type: "approve" })),
                    {
                      mode: "allow_tools",
                      tools: toolNames,
                    },
                  )
                }
              >
                {t("chat.hitl.allowSession", "Allow for this chat")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-destructive/40 text-destructive hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() =>
                  emit(
                    actions.map(() => ({
                      type: "reject",
                      message: t("chat.hitl.rejected", "Rejected by user"),
                    })),
                  )
                }
              >
                {t("chat.hitl.reject", "Reject")}
              </Button>
            </div>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="mt-2 h-auto p-0 text-xs text-muted-foreground underline underline-offset-2 hover:text-primary"
              onClick={() =>
                emit(
                  actions.map(() => ({ type: "approve" })),
                  {
                    mode: "allow_all",
                  },
                )
              }
            >
              {t("chat.hitl.allowAllLink", "Allow all tools in this chat")}
            </Button>
          </>
        ) : status !== "pending" ? (
          <div
            className={cn(
              "mt-2 text-sm font-medium",
              status === "approved"
                ? "text-success-foreground"
                : "text-destructive-foreground",
            )}
          >
            {resolvedLabel}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
