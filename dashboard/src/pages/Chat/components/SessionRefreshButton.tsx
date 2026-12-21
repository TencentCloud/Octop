import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "../index.module.less";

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
      className={styles.expertSortBtn}
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={onClick}
    >
      <RefreshCw
        size={14}
        strokeWidth={2}
        className={busy ? styles.spinIcon : undefined}
        aria-hidden
      />
    </button>
  );
}
