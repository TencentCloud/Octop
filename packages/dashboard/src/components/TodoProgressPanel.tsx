import { useId, useState, type CSSProperties } from "react";
import { Check, ChevronDown, ListTodo, X } from "lucide-react";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  countCompletedTodos,
  type TodoListItem,
} from "../utils/parseWriteTodos";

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
      <span className="inline-flex size-4 items-center justify-center rounded-full bg-success/15 text-success">
        <Check size={10} strokeWidth={3} />
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span className="inline-flex size-4 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <X size={10} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-block size-3.5 rounded-full border-2",
        status === "pending" ? "border-muted-foreground/40" : "border-info",
        running && "animate-spin border-t-transparent",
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
  variant = "inline",
}: {
  items: readonly TodoListItem[];
  /** The turn is still running: the current step spins. */
  isStreaming?: boolean;
  /** There is positive evidence that the plan’s turn failed or was stopped. */
  interrupted?: boolean;
  className?: string;
  variant?: "inline" | "panel";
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
      className={cn(
        "mb-2 overflow-hidden rounded-[10px] border border-border/70 bg-card/95 shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
        variant === "panel" && "mt-0 mb-2.5",
        className,
      )}
      aria-label={title}
      data-tone={tone}
    >
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-muted/40"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span
          aria-hidden
          className={cn(
            "inline-flex size-5 shrink-0 items-center justify-center rounded-full border",
            allDone
              ? "border-success/40 bg-success/12 text-success"
              : stopped
                ? "border-warning/40 bg-warning/12 text-warning"
                : "border-info/40 bg-info/12 text-info",
          )}
          style={{ "--todo-progress": `${progress}%` } as CSSProperties}
        >
          {allDone ? (
            <Check size={11} strokeWidth={2.5} />
          ) : (
            <ListTodo size={11} strokeWidth={2.25} />
          )}
        </span>
        <span className="shrink-0 font-semibold text-foreground/90">
          {title}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-muted-foreground"
          title={current?.content}
        >
          {current && !allDone ? current.content : ""}
        </span>
        <span
          className="inline-flex shrink-0 items-center gap-1.5 text-[11px] whitespace-nowrap text-muted-foreground"
          title={[summary, endLabel].filter(Boolean).join(" · ")}
        >
          {endLabel ? (
            <span className={stopped ? "text-warning" : undefined}>
              {endLabel}
            </span>
          ) : null}
          <span className="tabular-nums">
            {completed}/{total}
          </span>
        </span>
        <ChevronDown
          size={14}
          aria-hidden
          className={cn(
            "shrink-0 text-muted-foreground transition-transform duration-150",
            expanded && "rotate-180",
          )}
        />
      </button>
      {expanded ? (
        <ul
          id={listId}
          className="m-0 flex list-none flex-col gap-1.5 border-t border-border/50 px-3 py-2"
          aria-label={title}
        >
          {items.map((item) => {
            const running = item.status === "in_progress" && isStreaming;
            return (
              <li
                key={item.id}
                className="flex items-start gap-2 text-[13px] leading-[1.45]"
                data-status={item.status}
                data-running={running || undefined}
              >
                <span
                  className="mt-0.5 inline-flex shrink-0 items-center justify-center"
                  role="img"
                  aria-label={t(`chatUsage.todoStatus.${item.status}`, {
                    defaultValue: item.status,
                  })}
                >
                  <StepGlyph status={item.status} running={running} />
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 wrap-break-word",
                    isSettled(item.status)
                      ? "text-muted-foreground line-through"
                      : "text-foreground",
                  )}
                  title={item.content}
                >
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

export function TodoProgressPanel({
  items,
  isStreaming = false,
  followingProcessSummary = false,
}: {
  items: readonly TodoListItem[];
  isStreaming?: boolean;
  followingProcessSummary?: boolean;
}) {
  return (
    <TodoListView
      items={items}
      isStreaming={isStreaming}
      variant="panel"
      className={followingProcessSummary ? "mt-1.5" : undefined}
    />
  );
}
