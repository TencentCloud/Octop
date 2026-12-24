import { useMemo } from "react";
import type { TurnOutcome } from "../../../api/modules/octopThreads";
import { TodoListView } from "../../../components/TodoProgressPanel";
import {
  latestTodoPlan,
  type TodoPlanMessageSource,
} from "../../../utils/parseWriteTodos";
import styles from "../index.module.less";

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
    <div className={styles.taskDock}>
      <div className={styles.composerTaskDock}>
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
