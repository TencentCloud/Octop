import { useId, useState, type CSSProperties } from "react";
import { Check, ChevronDown, ListTodo, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import {
  countCompletedTodos,
  type TodoListItem,
} from "../utils/parseWriteTodos";
import styles from "./TodoProgressPanel.module.less";

function isSettled(status: TodoListItem["status"]): boolean {
  return status === "completed" || status === "cancelled";
}

function StepGlyph({
  status,
  running,
}: {
  status: TodoListItem["status"];
  running: boolean;
}) {
  if (status === "completed") {
    return (
      <span className={styles.check}>
        <Check size={10} strokeWidth={3} />
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span className={styles.cancel}>
        <X size={10} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span
      className={cx(
        styles.ring,
        status === "pending" && styles.ringPending,
        running && styles.ringRunning,
      )}
    />
  );
}

/**
 * Collapsible task card, open by default: the header shows a ring meter, the
 * step the agent is on and `done/total`; the body lists the steps on a timeline.
 */
export function TodoListView({
  items,
  isStreaming = false,
  interrupted = false,
  className,
}: {
  items: readonly TodoListItem[];
  /** The turn is still running: the current step spins. */
  isStreaming?: boolean;
  /** There is positive evidence that the plan’s turn failed or was stopped. */
  interrupted?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const listId = useId();
  if (items.length === 0) return null;

  const total = items.length;
  const completed = countCompletedTodos(items);
  const allDone = items.every((item) => isSettled(item.status));
  const unfinished = !isStreaming && !allDone;
  const stopped = unfinished && interrupted;
  const progress = Math.round((completed / total) * 100);
  const current =
    items.find((item) => item.status === "in_progress") ??
    items.find((item) => item.status === "pending");
  const tone = allDone ? "done" : stopped ? "alert" : "active";
  const title = t("chatUsage.todoListTitle", "Task progress");
  const summary = t("chatUsage.todoListSummary", {
    completed,
    total,
    defaultValue: "{{completed}}/{{total}} done",
  });
  const endLabel = !unfinished
    ? ""
    : stopped
    ? t("chatUsage.todoStopped", "Stopped")
    : t("chatUsage.todoNotUpdated", "Progress not updated");

  return (
    <section
      className={cx(styles.todoCard, className)}
      aria-label={title}
      data-tone={tone}
    >
      <button
        type="button"
        className={styles.header}
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span
          aria-hidden
          className={styles.meter}
          style={{ "--todo-progress": `${progress}%` } as CSSProperties}
        >
          {allDone ? (
            <Check size={11} strokeWidth={2.5} />
          ) : (
            <ListTodo size={11} strokeWidth={2.25} />
          )}
        </span>
        <span className={styles.title}>{title}</span>
        <span className={styles.current} title={current?.content}>
          {current && !allDone ? current.content : ""}
        </span>
        <span
          className={styles.summary}
          title={[summary, endLabel].filter(Boolean).join(" · ")}
        >
          {endLabel ? (
            <span className={styles.endLabel}>{endLabel}</span>
          ) : null}
          <span className={styles.fraction}>
            {completed}/{total}
          </span>
        </span>
        <ChevronDown
          size={14}
          aria-hidden
          className={cx(styles.chevron, expanded && styles.chevronOpen)}
        />
      </button>
      {expanded ? (
        <ul id={listId} className={styles.list} aria-label={title}>
          {items.map((item) => {
            const running = item.status === "in_progress" && isStreaming;
            return (
              <li
                key={item.id}
                className={styles.step}
                data-status={item.status}
                data-running={running || undefined}
              >
                <span
                  className={styles.glyph}
                  role="img"
                  aria-label={t(`chatUsage.todoStatus.${item.status}`, {
                    defaultValue: item.status,
                  })}
                >
                  <StepGlyph status={item.status} running={running} />
                </span>
                <span className={styles.text} title={item.content}>
                  {item.content}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
