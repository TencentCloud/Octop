import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  App as AntdApp,
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  InputNumber,
  Segmented,
  Select,
  Spin,
  Switch,
  cn,
} from "@octop/ui";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  GitFork,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeBaseConfig,
  type KnowledgeCapability,
  type KnowledgeDiagnosticHit,
  type KnowledgeHitSource,
  type KnowledgeHitStatus,
  type KnowledgeHitTestResponse,
  type KnowledgeRetrievalMode,
} from "@/api/modules/knowledgeBases";
import { apiErrorMessage } from "@/utils/apiError";
import { validateKnowledgeBaseConfigClient } from "./KnowledgeBaseConfigFields";
import {
  buildAppliedBaseConfig,
  buildHitTestOverride,
  DEFAULT_CONTEXT_CHAR_BUDGET,
  DEFAULT_GRAPH_MAX_FACTS,
  DEFAULT_RETRIEVAL_K,
  formatHitScore,
  fromTriState,
  hasHitTestDraftChanges,
  initialHitTestQueryDraft,
  toTriState,
  type HitTestQueryDraft,
  type ResultStatusFilter,
  type TriState,
} from "./knowledgeHitTestState";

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

function HitCard({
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
              className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 truncate border-0 bg-transparent p-0 text-left text-[13px] font-medium text-foreground hover:text-primary hover:underline"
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
          className="mt-1.5 inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-medium text-primary hover:underline"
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
  const { message } = AntdApp.useApp();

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

  const triStateOptions = [
    { value: "inherit", label: t("knowledgeBases.configInheritGlobal") },
    { value: "enabled", label: t("knowledgeBases.configForceEnabled") },
    { value: "disabled", label: t("knowledgeBases.configForceDisabled") },
  ];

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

        <div className="border-t border-border pt-3">
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-between border-0 bg-transparent p-0 text-left"
            onClick={() => setParamsOpen((prev) => !prev)}
            aria-expanded={paramsOpen}
          >
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
              <SlidersHorizontal size={14} className="text-muted-foreground" />
              {t("knowledgeBases.hitTestParamsTitle")}
            </span>
            {paramsOpen ? (
              <ChevronUp size={15} className="text-muted-foreground" />
            ) : (
              <ChevronDown size={15} className="text-muted-foreground" />
            )}
          </button>
          <p className="mt-1 mb-0 text-xs leading-normal text-muted-foreground">
            {t("knowledgeBases.hitTestParamsHint")}
          </p>

          {paramsOpen ? (
            <div className="mt-3 flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-foreground">
                  {t("knowledgeBases.retrievalMode")}
                </label>
                <Select
                  value={draft.retrieval_mode}
                  onChange={(mode) =>
                    setDraft((prev) => ({
                      ...prev,
                      retrieval_mode: mode as KnowledgeRetrievalMode,
                    }))
                  }
                  options={[
                    {
                      value: "vector",
                      label: t("knowledgeBases.retrievalModeVector"),
                    },
                    {
                      value: "hybrid",
                      label: t("knowledgeBases.retrievalModeHybrid"),
                    },
                    {
                      value: "keyword",
                      label: t("knowledgeBases.retrievalModeKeyword"),
                    },
                  ]}
                  style={{ width: "100%" }}
                />
                <span className="text-[11px] leading-normal text-muted-foreground">
                  {t(
                    `knowledgeBases.retrievalModeHint_${draft.retrieval_mode}`,
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.retrievalK")}
                  </label>
                  <InputNumber
                    min={1}
                    max={20}
                    precision={0}
                    value={draft.retrieval_k}
                    placeholder={String(defaultRetrievalK)}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        retrieval_k: typeof v === "number" ? v : null,
                      }))
                    }
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.scoreThreshold")}
                  </label>
                  <InputNumber
                    min={0}
                    max={1}
                    step={0.05}
                    precision={2}
                    value={draft.score_threshold}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        score_threshold: typeof v === "number" ? v : 0,
                      }))
                    }
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.rerankOverride")}
                  </label>
                  <Select
                    value={toTriState(draft.rerank_enabled)}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        rerank_enabled: fromTriState(v as TriState),
                      }))
                    }
                    options={triStateOptions}
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.rerankScoreThreshold")}
                  </label>
                  <InputNumber
                    min={0}
                    max={1}
                    step={0.05}
                    precision={2}
                    value={draft.rerank_score_threshold}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        rerank_score_threshold: typeof v === "number" ? v : 0,
                      }))
                    }
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.rerankCandidateK")}
                  </label>
                  <InputNumber
                    min={1}
                    max={100}
                    precision={0}
                    value={draft.rerank_candidate_k}
                    placeholder={t("knowledgeBases.configInheritGlobal")}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        rerank_candidate_k: typeof v === "number" ? v : null,
                      }))
                    }
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.contextCharBudget")}
                  </label>
                  <InputNumber
                    min={500}
                    max={50000}
                    step={500}
                    precision={0}
                    value={draft.context_char_budget}
                    placeholder={String(defaultBudget)}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        context_char_budget: typeof v === "number" ? v : null,
                      }))
                    }
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.graphOverride")}
                  </label>
                  <Select
                    value={toTriState(draft.graph_enabled)}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        graph_enabled: fromTriState(v as TriState),
                      }))
                    }
                    options={triStateOptions}
                    style={{ width: "100%" }}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-foreground">
                    {t("knowledgeBases.graphMaxFacts")}
                  </label>
                  <InputNumber
                    min={0}
                    max={32}
                    precision={0}
                    value={draft.graph_max_facts}
                    placeholder={String(DEFAULT_GRAPH_MAX_FACTS)}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        graph_max_facts: typeof v === "number" ? v : null,
                      }))
                    }
                    style={{ width: "100%" }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2">
                <span className="text-xs text-foreground">
                  {t("knowledgeBases.hitTestIncludeFiltered")}
                </span>
                <Switch
                  size="small"
                  checked={includeFiltered}
                  onChange={setIncludeFiltered}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button
                  size="small"
                  icon={<RotateCcw size={13} />}
                  disabled={!isDirty || applying}
                  onClick={() => setDraft(baseline)}
                >
                  {t("knowledgeBases.hitTestResetParams")}
                </Button>
                {canWrite && onApplyConfig ? (
                  <Button
                    size="small"
                    type="primary"
                    icon={<Save size={13} />}
                    loading={applying}
                    disabled={!isDirty}
                    onClick={() => void handleApplyConfig()}
                  >
                    {t("knowledgeBases.hitTestApplyConfig")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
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
                  <HitCard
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
