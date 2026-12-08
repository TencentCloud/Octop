import { CornerDownLeft, Paperclip, Pencil, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@octop/ui";
import type { QueuedChatItem } from "../hooks/useChatMessageQueue";

const QUEUED_ICON_BTN_CLASS =
  "size-7 shrink-0 rounded-full text-muted-foreground hover:bg-accent hover:text-foreground";

interface ChatQueuedMessagesProps {
  items: QueuedChatItem[];
  onRemove: (id: string) => void;
  onReclaim: (id: string) => void;
  /** Commit a local draft as a mid-turn steer. */
  onSteer?: (id: string) => void;
}

function previewText(item: QueuedChatItem): string {
  return item.text.trim().replace(/\s+/g, " ");
}

export default function ChatQueuedMessages({
  items,
  onRemove,
  onReclaim,
  onSteer,
}: ChatQueuedMessagesProps) {
  const { t } = useTranslation();

  if (items.length === 0) return null;

  return (
    <div
      className="chat-thin-scrollbar flex max-h-[120px] w-full shrink-0 flex-col gap-0 overflow-y-auto border-b border-border bg-muted/50"
      role="list"
      aria-label={t("chat.queue.label")}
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

        return (
          <div
            key={item.id}
            className="octop-chip-in flex min-w-0 items-center gap-2 py-2 pr-2.5 pl-3.5"
            role="listitem"
          >
            {items.length > 1 ? (
              <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[11px] font-semibold text-muted-foreground">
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
            <div className="inline-flex shrink-0 items-center gap-1">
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
