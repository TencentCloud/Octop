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
    <div className="run-usage-bar relative z-[1] mx-auto my-2 flex w-[calc(100%-2*var(--chat-column-pad-x,32px))] max-w-[var(--chat-column-max,960px)] shrink-0 box-border items-center gap-1.5 px-0.5 py-0 text-[12px] text-muted-foreground select-none max-md:w-[calc(100%-24px)] max-md:text-[13px]">
      {t("chatUsage.sessionTotal")}: {sessionUsageLabel}
    </div>
  );
}
