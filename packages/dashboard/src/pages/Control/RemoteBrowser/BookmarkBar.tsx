import { Tooltip } from "@/ui";

import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RemoteBrowserBookmark } from "../../../api/modules/preferences";

// ---------- BookmarkBar ----------

export function BookmarkBar({
  bookmarks,
  onOpen,
  onRemove,
}: {
  bookmarks: RemoteBrowserBookmark[];
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="navigation"
      aria-label={t("remoteBrowser.bookmarkBarTitle", "书签栏")}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        overflowX: "auto",
        padding: "2px 8px",
        scrollbarWidth: "none",
        background: "var(--background)",
        borderBottom: "none",
        minHeight: 28,
      }}
    >
      {bookmarks.map((bm) => (
        <Tooltip key={bm.url} title={bm.url} mouseEnterDelay={0.5}>
          <div
            onClick={() => onOpen(bm.url)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "2px 8px",
              borderRadius: 4,
              cursor: "pointer",
              whiteSpace: "nowrap",
              maxWidth: 160,
              fontSize: 12,
              background: "var(--background)",
              border: "1px solid var(--border)",
              color: "var(--muted-foreground)",
              userSelect: "none",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--foreground)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--muted-foreground)";
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {bm.title}
            </span>
            <button
              type="button"
              aria-label={t("remoteBrowser.bookmarkRemove", "移除书签")}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(bm.url);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                padding: 0,
                border: "none",
                background: "transparent",
                cursor: "pointer",
                color: "inherit",
                opacity: 0.7,
                flexShrink: 0,
              }}
            >
              <X size={12} />
            </button>
          </div>
        </Tooltip>
      ))}
    </div>
  );
}
