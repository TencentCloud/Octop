import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import type { KnowledgeDocumentChunks } from "../../api/modules/knowledgeBases";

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
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1.5 text-[13px] [&_span]:text-muted-foreground">
        <strong>
          {t("knowledgeBases.segmentCounts", {
            parents: groups.length,
            children: data.chunks.length,
          })}
        </strong>
        <span>{t("knowledgeBases.segmentHelp")}</span>
      </div>
      {groups.map((group, index) => (
        <article
          key={group.ordinal}
          className="rounded-lg border border-border bg-muted px-3 py-2.5"
        >
          <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere] [&_strong]:text-primary [&_span:last-child]:ms-auto">
            <strong>
              {t("knowledgeBases.parentSegment", { n: index + 1 })}
            </strong>
            {group.section && <span>{group.section}</span>}
            {group.reason && (
              <span>{t("knowledgeBases.segmentReasons." + group.reason)}</span>
            )}
          </div>
          {markdown ? (
            <div className="text-sm leading-[1.65] [overflow-wrap:anywhere] [&_:is(h1,h2,h3,h4,h5,h6,p,ul,ol,pre)]:my-1 [&_:is(h1,h2,h3,h4,h5,h6,p,ul,ol,pre)]:text-[length:inherit] [&_:is(ul,ol)]:ps-[1.6em] [&_pre]:whitespace-pre-wrap">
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
            <pre className="m-0 text-[13px] leading-[1.6] break-words whitespace-pre-wrap">
              {group.text}
            </pre>
          )}
          <details className="mt-2 text-xs [&_summary]:w-fit [&_summary]:cursor-pointer [&_summary]:text-primary [&_span]:text-muted-foreground">
            <summary>
              {t("knowledgeBases.showChildren", { n: group.members.length })}
            </summary>
            {group.members.map((ordinal) => (
              <div
                key={ordinal}
                className="mt-2 border-l-2 border-border px-2.5 py-1"
              >
                <span>
                  {t("knowledgeBases.childSegment", { n: ordinal + 1 })}
                </span>
                <pre className="m-0 text-[13px] leading-[1.6] break-words whitespace-pre-wrap">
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
