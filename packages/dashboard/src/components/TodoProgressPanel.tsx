import {
  CheckCircle2,
  Circle,
  CircleDot,
  Loader2,
  XCircle,
} from "lucide-react";
import { cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import {
  countCompletedTodos,
  type TodoListItem,
} from "../utils/parseWriteTodos";

function statusIcon(status: TodoListItem["status"], isStreaming: boolean) {
  if (status === "in_progress" && isStreaming) {
    return <Loader2 size={16} className="animate-spin text-info" />;
  }
  switch (status) {
    case "completed":
      return <CheckCircle2 size={16} className="text-success" />;
    case "in_progress":
      return <CircleDot size={16} className="text-info" />;
    case "cancelled":
      return <XCircle size={16} className="text-destructive" />;
    default:
      return <Circle size={16} className="text-muted-foreground" />;
  }
}

export function TodoListView({
  items,
  isStreaming = false,
  className,
  variant = "inline",
}: {
  items: readonly TodoListItem[];
  isStreaming?: boolean;
  className?: string;
  variant?: "inline" | "panel";
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;

  const completed = countCompletedTodos(items);

  return (
    <div
      className={cn(
        "mt-2 rounded-[10px] border border-border/60 bg-muted px-3 py-2.5",
        variant === "panel" &&
          "mt-0 mb-2.5 border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
        className,
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="text-xs font-semibold text-foreground/80">
          {t("chatUsage.todoListTitle", "Task progress")}
        </div>
        <div className="text-[11px] whitespace-nowrap text-muted-foreground">
          {t("chatUsage.todoListSummary", {
            completed,
            total: items.length,
            defaultValue: "{{completed}}/{{total}} done",
          })}
        </div>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((item) => (
          <li
            key={item.id}
            className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-2"
          >
            <span className="mt-px inline-flex">
              {statusIcon(item.status, isStreaming)}
            </span>
            <span
              className={cn(
                "text-[13px] leading-[1.45] wrap-break-word",
                item.status === "completed" || item.status === "cancelled"
                  ? "text-muted-foreground line-through"
                  : "text-foreground",
              )}
            >
              {item.content}
            </span>
            <span className="text-[11px] whitespace-nowrap text-muted-foreground">
              {t(`chatUsage.todoStatus.${item.status}`, item.status)}
            </span>
          </li>
        ))}
      </ul>
    </div>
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
