import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Segmented,
  Spin,
  cn,
  message,
} from "@octop/ui";
import { Clock, GitFork, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeBaseConfig,
  type KnowledgeCapability,
  type KnowledgeHitTestResponse,
} from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { validateKnowledgeBaseConfigClient } from "./KnowledgeBaseConfigFields";
import {
  buildAppliedBaseConfig,
  buildHitTestOverride,
  DEFAULT_CONTEXT_CHAR_BUDGET,
  DEFAULT_RETRIEVAL_K,
  hasHitTestDraftChanges,
  initialHitTestQueryDraft,
  type HitTestQueryDraft,
  type ResultStatusFilter,
} from "./knowledgeHitTestState";
import { KnowledgeHitTestCard } from "./KnowledgeHitTestCard";
import { KnowledgeHitTestParamsForm } from "./KnowledgeHitTestParamsForm";

export function KnowledgeHitTestPanel({
  base,
  capability,
  canWrite,
  onApplyConfig,
  onInspectDocument,
}: {
  base: KnowledgeBase;
  capability: KnowledgeCapability | null;
  canWrite: boolean;
  onApplyConfig?: (config: KnowledgeBaseConfig) => Promise<void>;
  onInspectDocument?: (docId: string, filename: string) => void;
}) {
  const { t } = useTranslation();

  const baseline = useMemo(() => initialHitTestQueryDraft(base), [base]);
  const [draft, setDraft] = useState<HitTestQueryDraft>(baseline);
  const [query, setQuery] = useState("");
  const [includeFiltered, setIncludeFiltered] = useState(true);
  const [statusFilter, setStatusFilter] = useState<ResultStatusFilter>("all");
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<KnowledgeHitTestResponse | null>(null);
  const [paramsOpen, setParamsOpen] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const prevBaseIdRef = useRef<string>(base.id);

  useEffect(() => {
    setDraft(baseline);
    if (prevBaseIdRef.current !== base.id) {
      prevBaseIdRef.current = base.id;
      abortRef.current?.abort();
      setRunning(false);
      setError(null);
      setResult(null);
      setStatusFilter("all");
    }
  }, [base.id, baseline]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const isDirty = useMemo(
    () => hasHitTestDraftChanges(draft, baseline),
    [draft, baseline],
  );

  const defaultRetrievalK = capability?.retrieval_k ?? DEFAULT_RETRIEVAL_K;
  const defaultBudget =
    capability?.context_char_budget ?? DEFAULT_CONTEXT_CHAR_BUDGET;

  const shortcutLabel =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/i.test(navigator.platform)
      ? "⌘ Enter"
      : "Ctrl+Enter";

  const validateDraft = (): boolean => {
    const err = validateKnowledgeBaseConfigClient(
      { query: draft },
      capability ?? undefined,
    );
    if (err === "candidateK") {
      message.error(t("knowledgeBases.rerankCandidateKLimit"));
      return false;
    }
    return true;
  };

  const runHitTest = async () => {
    const trimmed = query.trim();
    if (!trimmed || !validateDraft()) return;

    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    setRunning(true);
    setError(null);

    try {
      const override = buildHitTestOverride(draft, baseline, capability);
      const response = await knowledgeBasesApi.hitTest(
        base.id,
        {
          query: trimmed,
          include_filtered: includeFiltered,
          ...(override ? { config_override: override } : {}),
        },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      setResult(response);
      setStatusFilter("all");
    } catch (err) {
      if (abort.signal.aborted) return;
      setError(apiErrorMessage(err, t("knowledgeBases.hitTestRunFailed"), t));
    } finally {
      if (abortRef.current === abort) {
        setRunning(false);
      }
    }
  };

  const handleApplyConfig = async () => {
    if (!onApplyConfig || !canWrite || !validateDraft()) return;
    setApplying(true);
    try {
      await onApplyConfig(buildAppliedBaseConfig(base, draft));
    } finally {
      setApplying(false);
    }
  };

  const keptHits = useMemo(
    () => (result ? result.hits.filter((hit) => hit.status === "kept") : []),
    [result],
  );
  const droppedHits = useMemo(
    () => (result ? result.hits.filter((hit) => hit.status !== "kept") : []),
    [result],
  );
  const visibleHits = useMemo(() => {
    if (!result) return [];
    if (statusFilter === "kept") return keptHits;
    if (statusFilter === "dropped") return droppedHits;
    return result.hits;
  }, [droppedHits, keptHits, result, statusFilter]);

  const effectiveBudget =
    result?.effective_config?.context_char_budget ??
    draft.context_char_budget ??
    defaultBudget;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden lg:grid-cols-[340px_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-card p-3.5">
        <div className="flex flex-col gap-2">
          <label
            htmlFor="kb-hit-test-query"
            className="text-[13px] font-semibold text-foreground"
          >
            {t("knowledgeBases.hitTestQueryLabel")}
          </label>
          <Input.TextArea
            id="kb-hit-test-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("knowledgeBases.hitTestQueryPlaceholder")}
            autoSize={{ minRows: 3, maxRows: 6 }}
            maxLength={4000}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void runHitTest();
              }
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              {t("knowledgeBases.hitTestShortcutHint", {
                shortcut: shortcutLabel,
              })}
            </span>
            <Button
              type="primary"
              icon={<Search size={14} />}
              loading={running}
              disabled={!query.trim()}
              onClick={() => void runHitTest()}
            >
              {t("knowledgeBases.hitTestRun")}
            </Button>
          </div>
        </div>

        <KnowledgeHitTestParamsForm
          draft={draft}
          setDraft={setDraft}
          baseline={baseline}
          defaultRetrievalK={defaultRetrievalK}
          defaultBudget={defaultBudget}
          includeFiltered={includeFiltered}
          setIncludeFiltered={setIncludeFiltered}
          paramsOpen={paramsOpen}
          setParamsOpen={setParamsOpen}
          isDirty={isDirty}
          applying={applying}
          canApply={Boolean(canWrite && onApplyConfig)}
          onApplyConfig={() => void handleApplyConfig()}
        />
      </aside>

      <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto pr-0.5">
        {base.doc_count === 0 ? (
          <Alert
            type="info"
            showIcon
            message={t("knowledgeBases.hitTestNoDocsNotice")}
          />
        ) : null}

        {error ? <Alert type="error" showIcon message={error} /> : null}

        {running && !result ? (
          <div className="flex min-h-60 flex-1 items-center justify-center rounded-lg border border-border bg-card">
            <Spin />
          </div>
        ) : !result ? (
          <Empty bordered className="min-h-60 bg-card/50">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Search className="size-5" aria-hidden />
              </EmptyMedia>
              <EmptyTitle>{t("knowledgeBases.hitTestEmptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("knowledgeBases.hitTestEmptyDesc")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-foreground tabular-nums">
                    {t("knowledgeBases.hitTestSummaryKept", {
                      kept: keptHits.length,
                      total: result.hits.length,
                    })}
                  </span>
                  {droppedHits.length > 0 ? (
                    <span className="text-muted-foreground tabular-nums">
                      ·{" "}
                      {t("knowledgeBases.hitTestSummaryFiltered", {
                        count: droppedHits.length,
                      })}
                    </span>
                  ) : null}
                  <span className="text-muted-foreground tabular-nums">
                    ·{" "}
                    {t("knowledgeBases.hitTestSummaryBudget", {
                      used: result.formatted_context_chars,
                      budget: effectiveBudget,
                    })}
                  </span>
                </div>

                {result.hits.length > 0 ? (
                  <Segmented
                    size="small"
                    value={statusFilter}
                    onChange={(v) => setStatusFilter(v as ResultStatusFilter)}
                    options={[
                      {
                        value: "all",
                        label: t("knowledgeBases.hitTestFilterAll", {
                          count: result.hits.length,
                        }),
                      },
                      {
                        value: "kept",
                        label: t("knowledgeBases.hitTestFilterKept", {
                          count: keptHits.length,
                        }),
                      },
                      {
                        value: "dropped",
                        label: t("knowledgeBases.hitTestFilterDropped", {
                          count: droppedHits.length,
                        }),
                      },
                    ]}
                  />
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <Clock size={12} />
                  {t("knowledgeBases.hitTestTimingTotal", {
                    ms: result.timings_ms.total_ms,
                  })}
                </span>
                <span>
                  {t("knowledgeBases.hitTestTimingEmbed", {
                    ms: result.timings_ms.embed_ms,
                  })}
                </span>
                <span>
                  {t("knowledgeBases.hitTestTimingSearch", {
                    ms: result.timings_ms.search_ms,
                  })}
                </span>
                <span>
                  {t("knowledgeBases.hitTestTimingGraph", {
                    ms: result.timings_ms.graph_ms,
                  })}
                </span>
                <span>
                  {t("knowledgeBases.hitTestTimingRerank", {
                    ms: result.timings_ms.rerank_ms,
                  })}
                </span>
              </div>
            </div>

            {result.facts.length > 0 ? (
              <div className="rounded-lg border border-violet-500/25 bg-violet-500/5 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
                  <GitFork size={13} />
                  {t("knowledgeBases.hitTestFactsTitle", {
                    count: result.facts.length,
                  })}
                </div>
                <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-xs leading-relaxed text-foreground/90">
                  {result.facts.map((fact, idx) => (
                    <li key={`${idx}:${fact}`}>{fact}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {visibleHits.length === 0 ? (
              <Empty bordered className="min-h-45 bg-card/50">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Search className="size-5" aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>
                    {t("knowledgeBases.hitTestNoHitsTitle")}
                  </EmptyTitle>
                  <EmptyDescription>
                    {t("knowledgeBases.hitTestNoHitsDesc")}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div
                className={cn(
                  "flex flex-col gap-2.5",
                  running && "opacity-60 transition-opacity",
                )}
              >
                {visibleHits.map((hit, index) => (
                  <KnowledgeHitTestCard
                    key={`${hit.doc_id}:${hit.chunk_id}:${hit.ordinal}:${index}`}
                    hit={hit}
                    rank={index + 1}
                    onInspectDocument={onInspectDocument}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
