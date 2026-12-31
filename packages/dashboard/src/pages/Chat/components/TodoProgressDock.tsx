import { useMemo } from "react";
import type { TurnOutcome } from "@/api/modules/octopThreads";
import { TodoListView } from "@/components/TodoProgressPanel";
import {
  latestTodoPlan,
  type TodoPlanMessageSource,
} from "@/utils/parseWriteTodos";

export default function TodoProgressDock({
  messages,
  isStreaming,
  turnStatus,
}: {
  messages: readonly TodoPlanMessageSource[];
  isStreaming: boolean;
  turnStatus?: TurnOutcome["status"];
}) {
  const plan = useMemo(() => latestTodoPlan(messages), [messages]);
  if (!plan?.inLatestTurn) return null;
  // The last tool update can precede the final answer. Older history has no
  // turn outcome, so use the idle state there and keep interrupted turns visible.
  const finished = !isStreaming && (!turnStatus || turnStatus === "done");
  if (finished && plan.items.every((item) => item.status === "completed")) {
    return null;
  }

  return (
    <div className="box-border w-full shrink-0 px-(--chat-column-pad-x,32px) max-md:px-3">
      <div className="mx-auto max-w-(--chat-column-max,1000px) min-w-70 px-3">
        <TodoListView
          items={plan.items}
          isStreaming={isStreaming}
          interrupted={
            turnStatus === "aborted" ||
            turnStatus === "failed" ||
            turnStatus === "limit_reached" ||
            (turnStatus !== "done" && plan.interrupted)
          }
        />
      </div>
    </div>
  );
}
