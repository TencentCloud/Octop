import { Share2 } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * Shared-session mark — same compact Share icon for owners and viewers.
 */
export default function SessionShareMark({
  contributed,
  owned,
}: {
  contributed?: boolean;
  owned?: boolean;
}) {
  const { t } = useTranslation();
  if (!contributed) return null;
  const label =
    owned === false
      ? t("chat.sharedSession")
      : t("sharedResource.shared", "已共享");
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center text-muted-foreground opacity-70"
      title={label}
      aria-label={label}
    >
      <Share2 size={12} strokeWidth={2} aria-hidden />
    </span>
  );
}
