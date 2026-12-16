import { useCallback, useState } from "react";
import { Button } from "@/ui";
import { cn } from "@octop/ui";
import { Wand2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  textAssistApi,
  type TextAssistKind,
} from "../../api/modules/textAssist";
import { apiErrorMessage } from "../../utils/apiError";
import { message } from "@/utils/message";

export type TextAssistBarProps = {
  kind: TextAssistKind;
  /** Current field draft (may be empty → generate from name). */
  getText: () => string;
  /** Entity name used as generation context (required by backend). */
  getName: () => string;
  onApply: (text: string) => void;
  disabled?: boolean;
  className?: string;
  /** Render only the action button for compact placements. */
  compact?: boolean;
};

export function TextAssistBar({
  kind,
  getText,
  getName,
  onApply,
  disabled = false,
  className,
  compact = false,
}: TextAssistBarProps) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(false);

  const handleClick = useCallback(async () => {
    if (loading || disabled) return;
    const name = (getName() || "").trim();
    if (!name) {
      message.warning(t("textAssist.nameRequired"));
      return;
    }
    const text = (getText() || "").trim();
    setLoading(true);
    try {
      const result = await textAssistApi.assist({
        kind,
        text,
        context: { name },
        locale: i18n.language?.startsWith("zh") ? "zh" : "en",
      });
      const next = (result.text || "").trim();
      if (!next) {
        message.error(t("textAssist.emptyResult"));
        return;
      }
      onApply(next);
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("textAssist.failed"), t));
    } finally {
      setLoading(false);
    }
  }, [disabled, getName, getText, i18n.language, kind, loading, onApply, t]);

  return (
    <div
      className={cn(
        "flex items-center gap-3",
        compact
          ? "m-0 min-h-0 justify-end"
          : "mt-0 mr-0 mb-3.5 ml-0 min-h-7 justify-between",
        className,
      )}
    >
      {compact ? null : (
        <span className="min-w-0 flex-1 text-xs leading-[1.4] text-muted-foreground">
          {t("textAssist.hint")}
        </span>
      )}
      <Button
        type="link"
        size="small"
        className="!h-[26px] shrink-0 rounded-md !px-2 !text-xs font-medium text-[var(--fn-text-brand,var(--primary))] hover:bg-accent/65 hover:no-underline"
        icon={<Wand2 size={13} />}
        loading={loading}
        disabled={disabled || loading}
        onClick={() => void handleClick()}
      >
        {t("textAssist.action")}
      </Button>
    </div>
  );
}

export default TextAssistBar;
