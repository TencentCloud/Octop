import { useTranslation } from "react-i18next";

/** Clickable unread count. Opens that expert's unread thread. */
export default function AgentUnreadBadge({
  count,
  onOpen,
}: {
  count: number;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  if (!count || count <= 0) return null;
  const text = count > 99 ? "99+" : count;
  return (
    <button
      type="button"
      className="ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[9px] border-0 bg-[#ef4444] px-[5px] font-[inherit] text-[11px] leading-none font-semibold text-white"
      aria-label={t("chat.unreadMessages", "未读消息")}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {text}
    </button>
  );
}
