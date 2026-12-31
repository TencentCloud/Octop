import { useState, type DragEvent } from "react";
import {
  CornerDownLeft,
  GripVertical,
  Paperclip,
  Pencil,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, cn } from "@octop/ui";
import type { QueuedChatItem } from "../hooks/useChatMessageQueue";

const QUEUED_ICON_BTN_CLASS =
  "size-7 shrink-0 rounded-full text-muted-foreground hover:bg-accent hover:text-foreground";

interface ChatQueuedMessagesProps {
  items: QueuedChatItem[];
  onRemove: (id: string) => void;
  onReclaim: (id: string) => void;
  /** Commit a local draft as a mid-turn steer. */
  onSteer?: (id: string) => void;
  /** Reorder queued items via drag-and-drop. */
  onReorder?: (fromIndex: number, toIndex: number) => void;
}

function previewText(item: QueuedChatItem): string {
  return item.text.trim().replace(/\s+/g, " ");
}

export default function ChatQueuedMessages({
  items,
  onRemove,
  onReclaim,
  onSteer,
  onReorder,
}: ChatQueuedMessagesProps) {
  const { t } = useTranslation();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (items.length === 0) return null;

  const canReorder = Boolean(onReorder && items.length > 1);

  const resetDrag = () => {
    setDragIndex(null);
    setOverIndex(null);
  };

  const handleDragStart = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (!canReorder) return;
    e.stopPropagation();
    setDragIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (!canReorder || dragIndex === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (index !== overIndex) setOverIndex(index);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (!canReorder || dragIndex === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (index !== overIndex) setOverIndex(index);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>, targetIndex: number) => {
    if (!canReorder || !onReorder) return;
    e.preventDefault();
    e.stopPropagation();
    const raw = e.dataTransfer.getData("text/plain");
    const parsed = raw !== "" ? Number.parseInt(raw, 10) : NaN;
    const fromIndex =
      dragIndex !== null ? dragIndex : Number.isInteger(parsed) ? parsed : null;
    if (fromIndex !== null && fromIndex !== targetIndex) {
      onReorder(fromIndex, targetIndex);
    }
    resetDrag();
  };

  return (
    <div
      className="chat-thin-scrollbar flex max-h-44 w-full shrink-0 flex-col divide-y divide-border/40 overflow-y-auto bg-white/95 dark:divide-white/6 dark:bg-zinc-900/95"
      role="list"
      aria-label={t("chat.queue.label")}
      onDragOver={(e) => {
        if (dragIndex !== null) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        if (dragIndex !== null) {
          e.preventDefault();
          e.stopPropagation();
          resetDrag();
        }
      }}
    >
      {items.map((item, index) => {
        const text = previewText(item);
        const attachmentCount = item.attachments?.length ?? 0;
        const label =
          text ||
          (attachmentCount > 0
            ? t("chat.queue.attachmentsOnly", {
                count: attachmentCount,
              })
            : t("chat.queue.emptyItem"));
        const canSteer = Boolean(onSteer);
        const isDragging = dragIndex === index;
        const isDropTarget =
          overIndex === index && dragIndex !== null && dragIndex !== index;

        return (
          <div
            key={item.id}
            data-testid={`queued-message-item-${index}`}
            draggable={canReorder}
            onDragStart={(e) => handleDragStart(e, index)}
            onDragEnter={(e) => handleDragEnter(e, index)}
            onDragOver={(e) => handleDragOver(e, index)}
            onDrop={(e) => handleDrop(e, index)}
            onDragEnd={resetDrag}
            className={cn(
              "octop-chip-in flex min-w-0 items-center gap-2 py-2 pr-2 pl-3 transition-colors",
              canReorder && "cursor-grab active:cursor-grabbing",
              isDragging && "opacity-45",
              isDropTarget && "bg-accent/60",
              isDropTarget &&
                dragIndex !== null &&
                dragIndex > index &&
                "shadow-[inset_0_2px_0_0_var(--primary)]",
              isDropTarget &&
                dragIndex !== null &&
                dragIndex < index &&
                "shadow-[inset_0_-2px_0_0_var(--primary)]",
            )}
            role="listitem"
          >
            {canReorder ? (
              <GripVertical
                className="size-3.5 shrink-0 text-muted-foreground/60"
                aria-hidden
              />
            ) : null}
            {items.length > 1 ? (
              <span className="inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background text-[11px] font-medium text-muted-foreground">
                {index + 1}
              </span>
            ) : null}
            <div className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-foreground">
              <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm leading-snug">
                {label}
              </span>
              {attachmentCount > 0 && text && (
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
                  title={t("chat.queue.attachmentCount", {
                    count: attachmentCount,
                  })}
                >
                  <Paperclip className="size-3" />
                  {attachmentCount}
                </span>
              )}
            </div>
            <div className="inline-flex shrink-0 items-center gap-0.5">
              {canSteer ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={QUEUED_ICON_BTN_CLASS}
                  onClick={() => onSteer?.(item.id)}
                  title={t("chat.steer.hint")}
                  aria-label={t("chat.steer.action", "Steer")}
                >
                  <CornerDownLeft className="size-3.5" aria-hidden />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={QUEUED_ICON_BTN_CLASS}
                onClick={() => onReclaim(item.id)}
                aria-label={t("chat.queue.reclaim")}
                title={t("chat.queue.reclaim")}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={QUEUED_ICON_BTN_CLASS}
                onClick={() => onRemove(item.id)}
                aria-label={t("chat.queue.remove")}
                title={t("chat.queue.remove")}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
