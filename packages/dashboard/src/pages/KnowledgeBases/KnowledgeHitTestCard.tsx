import { useState } from "react";
import { Badge, cn } from "@octop/ui";
import { Check, ChevronDown, ChevronUp, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  KnowledgeDiagnosticHit,
  KnowledgeHitSource,
  KnowledgeHitStatus,
} from "@/api/modules/knowledgeBases";
import { formatHitScore } from "./knowledgeHitTestState";

const PASSAGE_COLLAPSE_THRESHOLD = 320;

function sourceBadgeClass(source: KnowledgeHitSource): string {
  switch (source) {
    case "hybrid":
      return "border-primary/30 bg-primary/10 text-primary";
    case "keyword":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "graph":
      return "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300";
    default:
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  }
}

function statusBadgeClass(status: KnowledgeHitStatus): string {
  if (status === "kept") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  return "border-border bg-muted text-muted-foreground";
}

export function KnowledgeHitTestCard({
  hit,
  rank,
  onInspectDocument,
}: {
  hit: KnowledgeDiagnosticHit;
  rank: number;
  onInspectDocument?: (docId: string, filename: string) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const longText = hit.text.length > PASSAGE_COLLAPSE_THRESHOLD;
  const displayText =
    longText && !expanded
      ? `${hit.text.slice(0, PASSAGE_COLLAPSE_THRESHOLD).trimEnd()}…`
      : hit.text;
  const isDropped = hit.status !== "kept";

  return (
    <article
      data-testid="hit-test-card"
      data-status={hit.status}
      data-source={hit.source}
      className={cn(
        "rounded-lg border border-border bg-card p-3.5 transition-colors",
        isDropped && "bg-muted/35 opacity-80",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="inline-flex h-5 min-w-6 items-center justify-center rounded bg-muted px-1.5 font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
            #{rank}
          </span>
          {onInspectDocument ? (
            <button
              type="button"
              className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 truncate border-0 bg-transparent p-0 text-left text-[13px] font-medium text-foreground transition-colors duration-150 hover:text-primary"
              onClick={() => onInspectDocument(hit.doc_id, hit.filename)}
              title={t("knowledgeBases.hitTestOpenDocument")}
            >
              <FileText size={13} className="shrink-0 text-muted-foreground" />
              <span className="truncate">{hit.filename}</span>
            </button>
          ) : (
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[13px] font-medium text-foreground">
              <FileText size={13} className="shrink-0 text-muted-foreground" />
              <span className="truncate">{hit.filename}</span>
            </span>
          )}
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            {t("knowledgeBases.hitTestChunkOrdinal", { ordinal: hit.ordinal })}
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            className={cn(
              "px-1.5 py-0 text-[11px] font-medium",
              sourceBadgeClass(hit.source),
            )}
          >
            {t(`knowledgeBases.hitTestSource_${hit.source}`)}
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "px-1.5 py-0 text-[11px] font-medium",
              statusBadgeClass(hit.status),
            )}
          >
            {hit.status === "kept" ? (
              <Check size={11} className="mr-0.5 inline" />
            ) : null}
            {t(`knowledgeBases.hitTestStatus_${hit.status}`)}
          </Badge>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground tabular-nums">
        {hit.vector_score !== null ? (
          <span>
            {t("knowledgeBases.hitTestScoreVector", {
              score: formatHitScore(hit.vector_score),
            })}
          </span>
        ) : null}
        {hit.keyword_score !== null ? (
          <span>
            {t("knowledgeBases.hitTestScoreKeyword", {
              score: formatHitScore(hit.keyword_score),
            })}
          </span>
        ) : null}
        {hit.rerank_score !== null ? (
          <span className="font-medium text-foreground">
            {t("knowledgeBases.hitTestScoreRerank", {
              score: formatHitScore(hit.rerank_score),
            })}
          </span>
        ) : null}
      </div>

      <p className="mt-2 mb-0 text-[13px] leading-relaxed whitespace-pre-wrap wrap-break-word text-foreground/90">
        {displayText}
      </p>

      {longText ? (
        <button
          type="button"
          className="mt-1.5 inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-medium text-primary transition-opacity duration-150 hover:opacity-75"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>
              <ChevronUp size={13} />
              {t("knowledgeBases.hitTestCollapse")}
            </>
          ) : (
            <>
              <ChevronDown size={13} />
              {t("knowledgeBases.hitTestExpand")}
            </>
          )}
        </button>
      ) : null}
    </article>
  );
}
