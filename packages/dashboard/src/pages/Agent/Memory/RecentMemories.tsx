import { Skeleton } from "@/ui";
import { ArrowRight, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AtomItem } from "../../../api/modules/memoryDashboard";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import {
  formatServerIsoDateTime,
  formatServerYmd,
} from "../../../utils/formatMessageTime";
import { MEMORY_MORE_LINK_CLASS } from "./memoryStyles";

interface Props {
  items: AtomItem[] | null;
  covered: boolean;
  loading: boolean;
  onOpen: (item: AtomItem) => void;
  onViewAll?: () => void;
  onRetry: () => void;
}

export default function RecentMemories({
  items,
  covered,
  loading,
  onOpen,
  onViewAll,
  onRetry,
}: Props) {
  const { t } = useTranslation();
  const zone = useServerTimezone();
  const title = t("memory.digest.recent", "最近记住");
  return (
    <section
      className="mx-[var(--digest-pad)] border-t border-border/80 py-3.5"
      aria-label={title}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="m-0 inline-flex items-center gap-2 text-[13px] leading-[1.4] font-semibold text-foreground">
          <span className="inline-flex size-6 flex-none items-center justify-center rounded-md bg-secondary text-muted-foreground">
            <History size={13} strokeWidth={1.8} aria-hidden />
          </span>
          {title}
        </h3>
        {onViewAll && (
          <button
            type="button"
            className="-mr-2 inline-flex cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-2 py-1 font-[inherit] text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground pointer-coarse:min-h-[40px]"
            onClick={onViewAll}
          >
            {t("memory.digest.viewAll", "查看全部记忆")}{" "}
            <ArrowRight size={13} aria-hidden />
          </button>
        )}
      </div>
      <div>
        {loading ? (
          <Skeleton active title={false} paragraph={{ rows: 2 }} />
        ) : items === null ? (
          <p className="m-0 text-[13px] leading-[1.6] text-muted-foreground">
            {t("memory.digest.failed", "暂时无法读取最近记忆。")}{" "}
            <button
              type="button"
              className={MEMORY_MORE_LINK_CLASS}
              onClick={onRetry}
            >
              {t("memory.digest.retry", "重试")}
            </button>
          </p>
        ) : !items.length ? (
          <p className="m-0 text-[13px] leading-[1.6] text-muted-foreground">
            {covered
              ? t("memory.summary.alreadyShown", "最近的记录已列在上方。")
              : t(
                  "memory.digest.empty",
                  "还没有在用的长期记忆。首次沉淀后，记住的内容会出现在这里。",
                )}
          </p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-0.5 p-0">
            {items.map((atom) => (
              <li key={atom.id}>
                <button
                  type="button"
                  className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-baseline gap-3 rounded-[9px] border-0 bg-transparent px-2.5 py-2 text-start font-[inherit] text-[13px] leading-[1.55] text-foreground/90 transition-colors hover:bg-muted/65 hover:text-foreground focus-visible:bg-muted/65 @max-[621px]/memory:mx-0 @max-[621px]/memory:w-full @max-[621px]/memory:px-1.5 pointer-coarse:min-h-[40px] [&>span]:line-clamp-2 [&>span]:min-w-0 [&>span]:flex-1 [&>span]:text-pretty [&>span]:[overflow-wrap:anywhere] [&_time]:min-w-[40px] [&_time]:flex-none [&_time]:text-xs [&_time]:tabular-nums [&_time]:text-muted-foreground"
                  onClick={() => onOpen(atom)}
                >
                  <time
                    dateTime={atom.created_at}
                    title={formatServerIsoDateTime(atom.created_at, zone)}
                  >
                    {formatServerYmd(atom.created_at, zone)
                      .slice(5)
                      .replace("-", "/")}
                  </time>
                  <span>{atom.assertion}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
