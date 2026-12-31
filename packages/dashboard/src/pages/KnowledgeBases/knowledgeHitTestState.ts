import type {
  KnowledgeBase,
  KnowledgeBaseConfig,
  KnowledgeBaseQueryConfig,
  KnowledgeCapability,
  KnowledgeRetrievalMode,
} from "@/api/modules/knowledgeBases";
import { normalizeKnowledgeBaseConfig } from "./KnowledgeBaseConfigFields";

export type TriState = "inherit" | "enabled" | "disabled";
export type ResultStatusFilter = "all" | "kept" | "dropped";

export interface HitTestQueryDraft {
  retrieval_mode: KnowledgeRetrievalMode;
  retrieval_k: number | null;
  context_char_budget: number | null;
  score_threshold: number;
  rerank_enabled: boolean | null;
  rerank_score_threshold: number;
  rerank_candidate_k: number | null;
  graph_enabled: boolean | null;
  graph_max_facts: number | null;
}

export const DEFAULT_RETRIEVAL_K = 8;
export const DEFAULT_CONTEXT_CHAR_BUDGET = 6000;
export const DEFAULT_GRAPH_MAX_FACTS = 8;

export function toTriState(value: boolean | null | undefined): TriState {
  if (value === true) return "enabled";
  if (value === false) return "disabled";
  return "inherit";
}

export function fromTriState(value: TriState): boolean | null {
  if (value === "enabled") return true;
  if (value === "disabled") return false;
  return null;
}

export function initialHitTestQueryDraft(
  base: KnowledgeBase,
): HitTestQueryDraft {
  const stored = base.config?.query;
  const effective = base.effective_config?.query;
  return {
    retrieval_mode:
      effective?.retrieval_mode ?? stored?.retrieval_mode ?? "vector",
    retrieval_k:
      typeof stored?.retrieval_k === "number" ? stored.retrieval_k : null,
    context_char_budget:
      typeof stored?.context_char_budget === "number"
        ? stored.context_char_budget
        : null,
    score_threshold:
      typeof effective?.score_threshold === "number"
        ? effective.score_threshold
        : typeof stored?.score_threshold === "number"
          ? stored.score_threshold
          : 0,
    rerank_enabled:
      typeof stored?.rerank_enabled === "boolean"
        ? stored.rerank_enabled
        : null,
    rerank_score_threshold:
      typeof effective?.rerank_score_threshold === "number"
        ? effective.rerank_score_threshold
        : typeof stored?.rerank_score_threshold === "number"
          ? stored.rerank_score_threshold
          : 0,
    rerank_candidate_k:
      typeof stored?.rerank_candidate_k === "number"
        ? stored.rerank_candidate_k
        : null,
    graph_enabled:
      typeof stored?.graph_enabled === "boolean" ? stored.graph_enabled : null,
    graph_max_facts:
      typeof stored?.graph_max_facts === "number"
        ? stored.graph_max_facts
        : null,
  };
}

export function hasHitTestDraftChanges(
  draft: HitTestQueryDraft,
  baseline: HitTestQueryDraft,
): boolean {
  return (
    draft.retrieval_mode !== baseline.retrieval_mode ||
    draft.retrieval_k !== baseline.retrieval_k ||
    draft.context_char_budget !== baseline.context_char_budget ||
    draft.score_threshold !== baseline.score_threshold ||
    draft.rerank_enabled !== baseline.rerank_enabled ||
    draft.rerank_score_threshold !== baseline.rerank_score_threshold ||
    draft.rerank_candidate_k !== baseline.rerank_candidate_k ||
    draft.graph_enabled !== baseline.graph_enabled ||
    draft.graph_max_facts !== baseline.graph_max_facts
  );
}

/**
 * Build a flat query override for `POST /knowledge-bases/{id}/hit-test`.
 *
 * When the user resets a base-overridden field back to "follow global" (`null`),
 * the backend's merge layer ignores `None` in overrides and would keep the
 * persisted base override. Pass the resolved global fallback value instead so
 * the temporary test accurately previews "follow global".
 */
export function buildHitTestOverride(
  draft: HitTestQueryDraft,
  baseline: HitTestQueryDraft,
  capability?: KnowledgeCapability | null,
): KnowledgeBaseQueryConfig | undefined {
  const override: KnowledgeBaseQueryConfig = {};

  if (draft.retrieval_mode !== baseline.retrieval_mode) {
    override.retrieval_mode = draft.retrieval_mode;
  }
  if (draft.score_threshold !== baseline.score_threshold) {
    override.score_threshold = draft.score_threshold;
  }
  if (draft.rerank_score_threshold !== baseline.rerank_score_threshold) {
    override.rerank_score_threshold = draft.rerank_score_threshold;
  }

  if (draft.retrieval_k !== baseline.retrieval_k) {
    override.retrieval_k =
      draft.retrieval_k ?? capability?.retrieval_k ?? DEFAULT_RETRIEVAL_K;
  }
  if (draft.context_char_budget !== baseline.context_char_budget) {
    override.context_char_budget =
      draft.context_char_budget ??
      capability?.context_char_budget ??
      DEFAULT_CONTEXT_CHAR_BUDGET;
  }
  if (
    draft.rerank_candidate_k !== baseline.rerank_candidate_k &&
    draft.rerank_candidate_k !== null
  ) {
    override.rerank_candidate_k = draft.rerank_candidate_k;
  }
  if (draft.rerank_enabled !== baseline.rerank_enabled) {
    override.rerank_enabled =
      draft.rerank_enabled !== null
        ? draft.rerank_enabled
        : Boolean(capability?.rerank?.enabled);
  }
  if (draft.graph_enabled !== baseline.graph_enabled) {
    override.graph_enabled =
      draft.graph_enabled !== null
        ? draft.graph_enabled
        : Boolean(capability?.graph?.enabled);
  }
  if (draft.graph_max_facts !== baseline.graph_max_facts) {
    override.graph_max_facts = draft.graph_max_facts ?? DEFAULT_GRAPH_MAX_FACTS;
  }

  return Object.keys(override).length > 0 ? override : undefined;
}

export function buildAppliedBaseConfig(
  base: KnowledgeBase,
  draft: HitTestQueryDraft,
): KnowledgeBaseConfig {
  return normalizeKnowledgeBaseConfig({
    preset: "custom",
    index: base.config?.index,
    query: {
      retrieval_mode: draft.retrieval_mode,
      retrieval_k: draft.retrieval_k,
      context_char_budget: draft.context_char_budget,
      score_threshold: draft.score_threshold,
      rerank_enabled: draft.rerank_enabled,
      rerank_score_threshold: draft.rerank_score_threshold,
      rerank_candidate_k: draft.rerank_candidate_k,
      graph_enabled: draft.graph_enabled,
      graph_max_facts: draft.graph_max_facts,
    },
  });
}

export function formatHitScore(score: number): string {
  return score.toFixed(3);
}
