import { useTranslation } from "react-i18next";

interface ChatComposerChromeProps {
  sessionUsageLabel: string | null;
}

export default function ChatComposerChrome({
  sessionUsageLabel,
}: ChatComposerChromeProps) {
  const { t } = useTranslation();

  if (!sessionUsageLabel) {
    return null;
  }

  return (
    <div className="run-usage-dock box-border w-full shrink-0 bg-background px-[var(--chat-column-pad-x,24px)] pt-1.5 pb-0 max-md:px-3 max-md:pt-1">
      <div className="run-usage-bar relative z-[1] mx-auto box-border flex w-full max-w-[var(--chat-column-max,960px)] min-w-0 items-center gap-1.5 px-1 py-0 text-xs text-muted-foreground opacity-[0.72] transition-[opacity,color] duration-200 select-none hover:text-foreground/80 hover:opacity-95 max-md:text-[13px]">
        {t("chatUsage.sessionTotal")}: {sessionUsageLabel}
      </div>
    </div>
  );
}
