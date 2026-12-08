import { Loader2, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SessionWorkStatus } from "../utils/sessionWorkStatus";

export default function SessionWorkStatusIcon({
  status,
}: {
  status: SessionWorkStatus;
}) {
  const { t } = useTranslation();
  if (status === "idle") return null;
  if (status === "waiting") {
    const label = t("chat.sessionWaiting");
    return (
      <span
        className="inline-flex size-3 shrink-0 items-center justify-center text-muted-foreground"
        title={label}
        aria-label={label}
      >
        <Clock size={12} strokeWidth={2.25} aria-hidden />
      </span>
    );
  }
  const label = t("chat.sessionWorking");
  return (
    <span
      className="inline-flex size-3 shrink-0 animate-[chatSessionWorkingSpin_0.8s_linear_infinite] items-center justify-center text-primary motion-reduce:animate-none"
      title={label}
      aria-label={label}
    >
      <Loader2 size={12} strokeWidth={2.25} aria-hidden />
    </span>
  );
}
