import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { EntityItem } from "../../../api/modules/memoryDashboard";
import { memoryFocusStyles as styles } from "./memoryFocusStyles";

const PAGE_SIZE = 50;

interface Props {
  topics: EntityItem[];
  selectedId?: string;
  onSelect: (id: string) => void;
  filter: ReactNode;
}

export default function TopicDirectory({
  topics,
  selectedId,
  onSelect,
  filter,
}: Props) {
  const { i18n } = useTranslation();
  const zh = i18n.language?.startsWith("zh");
  const title = zh ? "主题" : "Topics";
  const [limit, setLimit] = useState(PAGE_SIZE);
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const end = Math.max(limit, topics.findIndex((e) => e.id === selectedId) + 1);
  const label = zh ? "记忆主题" : "Memory topics";
  useEffect(() => {
    const rail = scrollRef.current;
    const row = selectedRef.current;
    if (!rail || !row) return;
    // Keep the active topic visible when the directory's viewport resizes.
    const observer = new ResizeObserver(() => {
      if (!rail.clientHeight) return;
      const viewport = rail.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      if (bounds.top < viewport.top) {
        rail.scrollTop -= Math.ceil(viewport.top - bounds.top);
      } else if (bounds.bottom > viewport.bottom) {
        rail.scrollTop += Math.ceil(bounds.bottom - viewport.bottom);
      }
    });
    observer.observe(rail);
    return () => observer.disconnect();
  }, [selectedId]);

  const entries = topics.slice(0, end).map((item) => (
    <button
      key={item.id}
      ref={item.id === selectedId ? selectedRef : undefined}
      type="button"
      className={styles.topicRow}
      aria-pressed={item.id === selectedId}
      title={item.canonical_name}
      onClick={() => onSelect(item.id)}
    >
      <span>{item.canonical_name}</span>
      <small>{item.atom_count}</small>
    </button>
  ));

  return (
    <nav className={styles.directory} aria-label={label}>
      <div className={styles.directoryHead}>
        <div className={styles.directoryTitle}>
          <span>{title}</span> <small>{topics.length}</small>
        </div>
        <select
          className={styles.mobilePicker}
          aria-label={zh ? "选择主题" : "Choose a topic"}
          disabled={!topics.length}
          value={selectedId ?? ""}
          onChange={(event) => onSelect(event.target.value)}
        >
          {!selectedId && (
            <option value="" disabled>
              {topics.length
                ? zh
                  ? "选择主题"
                  : "Choose a topic"
                : zh
                  ? "无匹配主题"
                  : "No matching topics"}
            </option>
          )}
          {topics.map((item) => (
            <option value={item.id} key={item.id}>
              {item.canonical_name} · {item.atom_count}
            </option>
          ))}
        </select>
        {filter}
      </div>
      <div className={styles.topicScroll} ref={scrollRef}>
        {entries}
        {!topics.length && (
          <p className={styles.note}>
            {zh ? "没有匹配的主题" : "No matching topics"}
          </p>
        )}
        {end < topics.length && (
          <button
            className={styles.more}
            type="button"
            onClick={() => setLimit(end + PAGE_SIZE)}
          >
            {zh ? "显示更多主题" : "Show more topics"}
          </button>
        )}
      </div>
    </nav>
  );
}
