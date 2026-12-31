import { Alert, Button, cn } from "@octop/ui";
import { useLayoutMode } from "@/context/LayoutModeContext";
import AskQuestionCard from "@/components/hitl/AskQuestionCard";
import * as chatStore from "../hooks/chatStore";
import PlanReadyCard from "./PlanReadyCard";
import ScheduledRunBanner from "./ScheduledRunBanner";
import TodoProgressDock from "./TodoProgressDock";
import type { ChatPageViewProps } from "../ChatPageView";

export function ChatComposerDocks({ outer }: { outer: ChatPageViewProps }) {
  const { layoutMode } = useLayoutMode();
  const minimal = layoutMode === "project";
  return (
    <>
      {outer.pendingAsk && !minimal ? (
        <div className={cn("ask-question-dock", outer.DOCK_BAR_CLASS)}>
          <div className={cn(outer.DOCK_BAR_INNER_CLASS, "overflow-visible")}>
            <AskQuestionCard
              key={outer.pendingAsk.pendingId || outer.pendingAsk.messageId}
              questions={outer.pendingAsk.questions}
              status="pending"
              docked
              onSubmit={(answer) =>
                outer.pendingAsk &&
                outer.handleHitlDecision(
                  outer.pendingAsk.actions.map(() => ({
                    type: "respond",
                    message: answer,
                  })),
                  undefined,
                  outer.pendingAsk.pendingId,
                )
              }
              onDismiss={() =>
                outer.pendingAsk &&
                outer.handleAskDismiss(
                  outer.pendingAsk.actions,
                  outer.pendingAsk.pendingId,
                )
              }
            />
          </div>
        </div>
      ) : null}
      {outer.conversationMode === "plan" && outer.pendingPlanPath ? (
        <div className={cn("ask-question-dock", outer.DOCK_BAR_CLASS)}>
          <div className={cn(outer.DOCK_BAR_INNER_CLASS, "overflow-visible")}>
            <PlanReadyCard
              path={outer.pendingPlanPath}
              onExecute={() => {
                const path = outer.pendingPlanPath;
                if (outer.activeThreadId) {
                  chatStore.setPendingPlanPath(outer.activeThreadId, null);
                }
                outer.handleConversationModeChange("craft", {
                  persist: false,
                });
                outer.wrappedHandleSend(
                  outer.t("chat.conversationMode.executeUtterance", {
                    path,
                  }),
                  undefined,
                  { conversationMode: "craft" },
                );
              }}
              onKeepEditing={() => outer.chatInputRef.current?.focusComposer()}
            />
          </div>
        </div>
      ) : null}
      {!outer.showWelcome &&
      !outer.isManagedChat &&
      outer.modelsReady &&
      outer.availableModels.length === 0 ? (
        <div className={cn("model-config-dock", outer.DOCK_BAR_CLASS)}>
          <div className={outer.DOCK_BAR_INNER_CLASS}>
            <Alert
              type="info"
              showIcon
              message={outer.t("modelConfig.promptTitle")}
              description={
                outer.canConfigureModels
                  ? outer.t("modelConfig.promptMessage")
                  : outer.t("modelConfig.promptMessageNoPermission")
              }
              action={
                outer.canConfigureModels ? (
                  <Button
                    type="primary"
                    size="small"
                    onClick={() => outer.navigate("/admin/models")}
                  >
                    {outer.t("modelConfig.configureButton")}
                  </Button>
                ) : null
              }
            />
          </div>
        </div>
      ) : null}
      <ScheduledRunBanner
        phase={outer.scheduledRun.phase}
        partialText={outer.isStreaming ? "" : outer.scheduledRun.partial_text}
        actions={outer.scheduledRun.action_requests ?? []}
        pendingId={outer.scheduledRun.pending_id}
        showCard={!outer.hasPendingHitlPause}
        onDecision={outer.handleHitlDecision}
      />
      <TodoProgressDock
        key={outer.activeThreadId ?? ""}
        messages={outer.messages}
        isStreaming={outer.isStreaming || outer.liveSpeakers.length > 0}
        turnStatus={
          outer.hasPendingHitlPause || outer.pendingAsk
            ? "running"
            : outer.lastTurn?.status
        }
      />
    </>
  );
}
