import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

/** Reloads the session lists under the experts in the chat nav. */
export default function SessionRefreshButton({
  busy = false,
  onClick,
}: {
  busy?: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  const label = t("chat.refreshSessions", "刷新会话");
  return (
    <button
      type="button"
      className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] border border-border bg-card p-0 text-muted-foreground shadow-[var(--shadow-surface)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--chip)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-[1px] disabled:cursor-default disabled:opacity-65"
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={onClick}
    >
      <RefreshCw
        size={14}
        strokeWidth={2}
        className={busy ? "animate-spin" : undefined}
        aria-hidden
      />
    </button>
  );
}
