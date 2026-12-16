import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Skeleton } from "@/ui";
import { useTranslation } from "react-i18next";
import type { AtomItem } from "../../../api/modules/memoryDashboard";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { formatServerYmd } from "../../../utils/formatMessageTime";
import PortraitFigure from "./PortraitFigure";
import { memoryPortraitStyles as styles } from "./memoryPortraitStyles";

interface PortraitProps {
  items: AtomItem[] | null;
  task?: AtomItem | null;
  loading: boolean;
  onOpen: (atom: AtomItem) => void;
  onRetry: () => void;
}

export default function MemoryPortrait({
  items,
  task,
  loading,
  onOpen,
  onRetry,
}: PortraitProps) {
  const { t } = useTranslation();
  const zone = useServerTimezone();
  const [selectedId, setSelectedId] = useState<string>();
  const records = [...(items ?? []), ...(task ? [task] : [])];
  const selected = records.find((item) => item.id === selectedId) ?? records[0];
  const quote = selected?.verbatim_quote?.trim();
  const sourceDate =
    selected &&
    formatServerYmd(selected.occurred_at || selected.created_at, zone);
  function entry(atom: AtomItem) {
    return (
      <button
        key={atom.id}
        type="button"
        className={styles.entry}
        aria-pressed={selected?.id === atom.id}
        onClick={() => setSelectedId(atom.id)}
      >
        <span className={styles.mark} aria-hidden="true" />
        <span>{atom.assertion}</span>
      </button>
    );
  }
  return (
    <div className={styles.portrait}>
      <div className={styles.composition}>
        <PortraitFigure
          records={records}
          selectedId={selected?.id}
          label={t("memory.portrait.figure", "由记忆纹路组成的人像")}
        />
        <div className={styles.content}>
          <h3>{t("memory.portrait.headline", "Octop 记住的你")}</h3>
          {loading ? (
            <Skeleton active title={false} paragraph={{ rows: 2 }} />
          ) : (
            <>
              <h4>{t("memory.portrait.preferences", "你的偏好")}</h4>
              {items === null ? (
                <p>{t("memory.summary.failed", "暂时无法读取用户画像。")}</p>
              ) : items.length ? (
                items.map(entry)
              ) : (
                <p>
                  {t("memory.summary.empty", "还没有可明确归到你名下的偏好。")}
                </p>
              )}
              <h4>{t("memory.portrait.focus", "最近在做")}</h4>
              {task ? (
                entry(task)
              ) : (
                <p>
                  {task === null
                    ? t("memory.portrait.focusFailed", "暂时无法读取近期任务。")
                    : t("memory.terminal.emptyFocus", "暂时没有进行中的任务")}
                </p>
              )}
              {(items === null || task === null) && (
                <button type="button" className={styles.link} onClick={onRetry}>
                  {t("memory.digest.retry", "重试")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {!loading && selected && (
        <div className={styles.evidence}>
          <div aria-live="polite" aria-atomic="true" className={styles.detail}>
            <div className={styles.evidenceHeader}>
              <div className={styles.evidenceMeta}>
                <span className={styles.caption}>
                  {t("memory.portrait.evidence", "记忆依据")}
                </span>
                {sourceDate && (
                  <>
                    <span aria-hidden>·</span>
                    <time
                      dateTime={selected.occurred_at || selected.created_at}
                    >
                      {t(
                        selected.occurred_at
                          ? "memory.portrait.occurred"
                          : "memory.portrait.recorded",
                        { date: sourceDate },
                      )}
                    </time>
                  </>
                )}
              </div>
              <button
                className={styles.link}
                type="button"
                onClick={() => onOpen(selected)}
              >
                {t("memory.portrait.details", "查看记忆详情")}{" "}
                <ArrowUpRight size={13} aria-hidden />
              </button>
            </div>
            {quote ? (
              <blockquote>{quote}</blockquote>
            ) : (
              <p>{t("memory.portrait.noQuote", "这条记忆没有附带原话。")}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
