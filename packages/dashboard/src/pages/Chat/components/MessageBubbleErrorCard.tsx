import { Button } from "@octop/ui";
import { AlertTriangle, RotateCcw, Settings } from "lucide-react";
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
  errorAction,
  connectorAuthError,
  onRegenerate,
  onDisableStreamUsage,
}: MessageBubbleErrorCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border/60 bg-muted/40 px-4 py-3">
      <div className="flex items-center gap-2">
        <AlertTriangle
          className="size-4 shrink-0 text-amber-500 dark:text-amber-400"
          aria-hidden
        />
        <span className="text-sm font-medium text-foreground">
          {t("chat.errorOccurred", "出现错误")}
        </span>
      </div>
      {errorBodyText && (
        <div className="text-[13px] leading-relaxed wrap-break-word whitespace-pre-wrap text-muted-foreground">
          {errorBodyText}
        </div>
      )}
      {(errorAction || onRegenerate || connectorAuthError) && (
        <div className="mt-0.5 flex flex-wrap gap-2 self-start">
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
