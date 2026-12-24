import { useMemo } from "react";
import { TodoListView } from "../../../components/TodoProgressPanel";
import {
  latestTodoPlan,
  type TodoPlanMessageSource,
} from "../../../utils/parseWriteTodos";
import styles from "../index.module.less";

export default function TodoProgressDock({
  messages,
  isStreaming,
}: {
  messages: readonly TodoPlanMessageSource[];
  isStreaming: boolean;
}) {
  const plan = useMemo(() => latestTodoPlan(messages), [messages]);
  if (!plan?.inLatestTurn) return null;

  return (
    <div className={styles.taskDock}>
      <div className={styles.composerTaskDock}>
        <TodoListView items={plan.items} isStreaming={isStreaming} />
      </div>
    </div>
  );
}
