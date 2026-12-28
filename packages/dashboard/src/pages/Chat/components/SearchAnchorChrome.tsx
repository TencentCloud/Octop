import { useTranslation } from "react-i18next";

export function SearchAnchorBanners({
  anchorStale,
  anchorNotice,
  hasMessages,
}: {
  anchorStale?: boolean;
  anchorNotice?: "stale" | "empty" | "generation" | null;
  hasMessages: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(anchorStale || anchorNotice === "stale") && hasMessages ? (
        <div
          className="flex items-center justify-center gap-2 py-2 text-[12px] text-muted-foreground"
          role="status"
        >
          {t(
            "chat.globalSearch.anchorStale",
            "这条命中已过期，已定位到附近消息。",
          )}
        </div>
      ) : null}
      {anchorNotice === "empty" ? (
        <div
          className="flex items-center justify-center gap-2 py-2 text-[12px] text-muted-foreground"
          role="status"
        >
          {t(
            "chat.globalSearch.anchorEmpty",
            "没有找到这条命中附近的消息，已回到最新记录。",
          )}
        </div>
      ) : null}
      {anchorNotice === "generation" ? (
        <div
          className="flex items-center justify-center gap-2 py-2 text-[12px] text-muted-foreground"
          role="status"
        >
          {t(
            "chat.globalSearch.anchorGeneration",
            "会话记录已更新，已停止拼接旧窗口并回到最新记录。",
          )}
        </div>
      ) : null}
    </>
  );
}
