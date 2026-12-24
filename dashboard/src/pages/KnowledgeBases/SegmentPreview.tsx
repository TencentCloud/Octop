import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import type { KnowledgeDocumentChunks } from "../../api/modules/knowledgeBases";
import styles from "./index.module.less";

export default function SegmentPreview({
  data,
}: {
  data: KnowledgeDocumentChunks;
}) {
  const { t } = useTranslation();
  const children = new Map(
    data.chunks.map(({ ordinal, text }) => [ordinal, text]),
  );
  const groups =
    data.groups ??
    data.chunks.map((chunk) => ({
      ...chunk,
      members: [chunk.ordinal],
      reason: null,
      section: null,
    }));
  const markdown = /\.(md|markdown)$/i.test(data.filename);
  return (
    <>
      <div className={styles.segmentStats}>
        <strong>
          {t("knowledgeBases.segmentCounts", {
            parents: groups.length,
            children: data.chunks.length,
          })}
        </strong>
        <span>{t("knowledgeBases.segmentHelp")}</span>
      </div>
      {groups.map((group, index) => (
        <article key={group.ordinal} className={styles.chunkCard}>
          <div className={styles.chunkCardLabel}>
            <strong>
              {t("knowledgeBases.parentSegment", { n: index + 1 })}
            </strong>
            {group.section && <span>{group.section}</span>}
            {group.reason && (
              <span>{t("knowledgeBases.segmentReasons." + group.reason)}</span>
            )}
          </div>
          {markdown ? (
            <div className={styles.segmentBody}>
              <ReactMarkdown
                components={{
                  img: ({ alt }) => <>{alt}</>,
                  a: ({ children }) => <strong>{children}</strong>,
                }}
              >
                {group.text}
              </ReactMarkdown>
            </div>
          ) : (
            <pre className={styles.chunkCardText}>{group.text}</pre>
          )}
          <details className={styles.segmentChildren}>
            <summary>
              {t("knowledgeBases.showChildren", { n: group.members.length })}
            </summary>
            {group.members.map((ordinal) => (
              <div key={ordinal}>
                <span>
                  {t("knowledgeBases.childSegment", { n: ordinal + 1 })}
                </span>
                <pre className={styles.chunkCardText}>
                  {children.get(ordinal)}
                </pre>
              </div>
            ))}
          </details>
        </article>
      ))}
    </>
  );
}
