import { useTranslation } from "react-i18next";
import {
  Button,
  Loader,
  Message,
  MessageAvatar,
  MessageContent,
  Shimmer,
} from "@octop/ui";
import { useElapsedSince } from "../../../hooks/useElapsedSeconds";
import { brandMark, useBranding } from "../../../context/branding";

interface ThinkingBubbleProps {
  onCancel?: () => void;
  startedAt: number;
}

export default function ThinkingBubble({
  onCancel,
  startedAt,
}: ThinkingBubbleProps) {
  const customMark = brandMark(useBranding());
  const { t } = useTranslation();
  const typingSrc = `${import.meta.env.BASE_URL}octop-mascot-type.webp`;
  const elapsed = useElapsedSince(startedAt);

  return (
    <Message
      from="assistant"
      className="octop-blur-in mb-4 items-start gap-3"
    >
      <MessageAvatar className="size-9 border border-border bg-background [&_img]:size-[22px] [&_img]:object-contain">
        <img
          src={customMark ?? typingSrc}
          alt=""
          aria-hidden
          draggable={false}
        />
      </MessageAvatar>
      <MessageContent className="w-fit flex-row items-center gap-2 rounded-2xl rounded-tl-sm border border-border bg-muted/60 px-4 py-2.5">
        <Loader size={14} />
        <Shimmer className="text-sm text-muted-foreground animate-[chatThinkingFadeInOut_2s_ease-in-out_infinite]">
          {t("chat.thinking")}
          {` · ${elapsed}s`}
        </Shimmer>
        {onCancel && (
          <Button
            variant="outline"
            size="sm"
            className="ml-2 h-7 rounded-full px-2.5 text-xs text-muted-foreground hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={onCancel}
            type="button"
            title={t("common.cancel")}
          >
            {t("common.cancel")}
          </Button>
        )}
      </MessageContent>
    </Message>
  );
}
