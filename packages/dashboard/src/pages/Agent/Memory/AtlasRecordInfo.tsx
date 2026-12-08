import { useTranslation } from "react-i18next";
import { AudioLines, GitMerge, Quote } from "lucide-react";
import {
  isCandidate,
  type AtlasRecord,
  type AtlasIndexRecord,
} from "./memoryAtlasLayout";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";

export function toneOf(record: AtlasIndexRecord) {
  if (!isCandidate(record)) return "memory";
  if (record.status === "promoted" || record.status === "rejected")
    return "history";
  if (
    record.status === "conflict" ||
    record.candidate_type === "ConflictCandidate"
  )
    return "conflict";
  return "candidate";
}
export function evidenceCount(record: AtlasRecord) {
  return new Set(
    [
      ...(record.raw_event_ids ?? []),
      ...(isCandidate(record)
        ? [
            record.quote_event_id,
            ...Object.keys(record.payload?.evidence_quotes ?? {}),
          ]
        : []),
    ].filter(Boolean),
  ).size;
}
export function Signals({ record }: { record: AtlasRecord }) {
  const { t } = useTranslation();
  const level = (v: string | undefined) =>
    t("memory.atlas.levels." + (v || "unknown"), "—");
  return (
    <span className={styles.signals}>
      <span data-importance={record.importance}>
        <i aria-hidden /> {t("memory.atlas.importance", "重要性")}{" "}
        <b>{level(record.importance)}</b>
      </span>
      <span data-confidence={record.confidence}>
        <i aria-hidden /> {t("memory.atlas.confidence", "置信度")}{" "}
        <b>{level(record.confidence)}</b>
      </span>
    </span>
  );
}
export function AtlasRecordPeek({
  record,
  topic,
  linked,
}: {
  record: AtlasRecord;
  topic: string;
  linked: number;
}) {
  const { t } = useTranslation();
  const draft = isCandidate(record);
  const quote =
    record.verbatim_quote ||
    (draft &&
      Object.values(record.payload?.evidence_quotes ?? {}).find(Boolean));
  return (
    <aside
      className={styles.peek}
      data-tone={toneOf(record)}
      aria-label={t("memory.atlas.inspect", "卡片信息")}
    >
      <div className={styles.peekHead}>
        <span className={styles.dot} />
        <b>
          {draft
            ? t("memory.atlas.states." + record.status, record.status)
            : t("memory.atlas.formal", "记忆")}
        </b>
        <span>{topic}</span>
      </div>
      <strong>{record.assertion || (draft && record.title)}</strong>
      <Signals record={record} />
      {quote && (
        <blockquote>
          <Quote size={13} aria-hidden />
          {quote}
        </blockquote>
      )}
      <div className={styles.peekFoot}>
        <AudioLines size={13} />
        {t("memory.atlas.events", "{{n}} 个来源事件", {
          n: evidenceCount(record),
        })}
        {linked > 0 && (
          <span>
            <GitMerge size={13} />
            {draft
              ? t("memory.atlas.derived", "形成 {{n}} 条记忆", { n: linked })
              : t("memory.atlas.hasDraft", "可追溯至草稿")}
          </span>
        )}
        <time>{record.created_at?.slice(0, 10)}</time>
      </div>
    </aside>
  );
}
