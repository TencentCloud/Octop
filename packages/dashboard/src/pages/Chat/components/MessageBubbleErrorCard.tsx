import { Badge, Button } from "@octop/ui";
import { RotateCcw, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { chatStreamErrorAction } from "@/utils/chatStreamError";
import type { ChatMessage } from "../hooks/useChat";
import { ConnectorAuthAction } from "./ConnectorAuthAction";
import { ERROR_RETRY_BTN_CLASS } from "./MessageBubbleParts";

interface MessageBubbleErrorCardProps {
  message: ChatMessage;
  errorBodyText: string;
  errorDebugTags: string[];
  errorAction: ReturnType<typeof chatStreamErrorAction>;
  connectorAuthError: boolean;
  onRegenerate?: (messageId: string) => void;
  onDisableStreamUsage?: () => Promise<boolean>;
}

export function MessageBubbleErrorCard({
  message,
  errorBodyText,
  errorDebugTags,
  errorAction,
  connectorAuthError,
  onRegenerate,
  onDisableStreamUsage,
}: MessageBubbleErrorCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/35 bg-primary/5 px-3.5 py-3">
      <div className="flex items-center gap-1.5">
        <span className="text-sm text-primary">⚠</span>
        <span className="text-sm font-semibold text-primary">
          {t("chat.errorOccurred", "出现错误")}
        </span>
      </div>
      {errorBodyText && (
        <div className="text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground">
          {errorBodyText}
        </div>
      )}
      {errorDebugTags.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {errorDebugTags.map((tag) => (
            <Badge
              key={tag}
              variant="outline"
              className="rounded-full text-[10px] text-destructive select-text"
            >
              {tag}
            </Badge>
          ))}
        </div>
      )}
      {(errorAction || onRegenerate || connectorAuthError) && (
        <div className="flex flex-wrap gap-2 self-start">
          {connectorAuthError ? (
            <ConnectorAuthAction
              details={message.errorInfo?.details}
              onAuthorized={
                onRegenerate ? () => onRegenerate(message.id) : undefined
              }
            />
          ) : null}
          {errorAction?.fix === "disable_stream_usage" &&
          onDisableStreamUsage ? (
            <Button
              variant="outline"
              size="sm"
              className={ERROR_RETRY_BTN_CLASS}
              onClick={() => {
                void onDisableStreamUsage().then((ok) => {
                  if (ok) onRegenerate?.(message.id);
                });
              }}
              type="button"
            >
              <RotateCcw className="size-3.5" />
              {t(errorAction.labelKey)}
            </Button>
          ) : errorAction ? (
            <Button
              variant="outline"
              size="sm"
              className={ERROR_RETRY_BTN_CLASS}
              onClick={() => navigate(errorAction.path)}
              type="button"
            >
              <Settings className="size-3.5" />
              {t(errorAction.labelKey)}
            </Button>
          ) : null}
          {onRegenerate && (
            <Button
              variant="outline"
              size="sm"
              className={ERROR_RETRY_BTN_CLASS}
              onClick={() => onRegenerate(message.id)}
              type="button"
            >
              <RotateCcw className="size-3.5" />
              {t("chat.retry", "重试")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
