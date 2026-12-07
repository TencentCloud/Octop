import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { EntityItem } from "../../../api/modules/memoryDashboard";
import styles from "./MemoryFocus.module.less";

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
  const end = Math.max(limit, topics.findIndex((e) => e.id === selectedId) + 1);

  return (
    <nav
      className={styles.directory}
      aria-label={zh ? "记忆主题" : "Memory topics"}
    >
      <div className={styles.directoryContent}>
        <div className={styles.directoryHead}>
          <div className={styles.directoryTitle}>
            {title} <small>{topics.length}</small>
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
        <div className={styles.topicScroll}>
          {topics.slice(0, end).map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.topicRow}
              aria-pressed={item.id === selectedId}
              title={item.canonical_name}
              onClick={() => onSelect(item.id)}
            >
              <span>{item.canonical_name}</span>
              <small>{item.atom_count}</small>
            </button>
          ))}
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
      </div>
    </nav>
  );
}
