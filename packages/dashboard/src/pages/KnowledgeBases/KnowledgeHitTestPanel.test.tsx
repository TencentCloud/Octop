import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntdApp } from "@octop/ui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  KnowledgeBase,
  KnowledgeCapability,
  KnowledgeHitTestResponse,
} from "@/api/modules/knowledgeBases";

const mocks = vi.hoisted(() => ({
  hitTest: vi.fn(),
}));

const stableT = (key: string, opts?: Record<string, unknown>) => {
  if (!opts) return key;
  const suffix = Object.entries(opts)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(",");
  return `${key}(${suffix})`;
};
const stableTranslation = { t: stableT, i18n: { language: "en" } };

vi.mock("react-i18next", () => ({
  useTranslation: () => stableTranslation,
}));

vi.mock("@/api/modules/knowledgeBases", async () => {
  const actual = await vi.importActual<
    typeof import("@/api/modules/knowledgeBases")
  >("@/api/modules/knowledgeBases");
  return {
    ...actual,
    knowledgeBasesApi: {
      ...actual.knowledgeBasesApi,
      hitTest: mocks.hitTest,
    },
  };
});

import { KnowledgeHitTestPanel } from "./KnowledgeHitTestPanel";
import {
  buildAppliedBaseConfig,
  buildHitTestOverride,
  hasHitTestDraftChanges,
  initialHitTestQueryDraft,
} from "./knowledgeHitTestState";

function makeBase(overrides: Partial<KnowledgeBase> = {}): KnowledgeBase {
  return {
    id: "kb-1",
    owner_user_id: 1,
    name: "Engineering Docs",
    description: "Runbooks",
    default_open: false,
    shared: false,
    icon_name: "book-open",
    embedding_model: "BAAI/bge-small-zh-v1.5",
    embedding_dim: 512,
    doc_count: 3,
    max_documents: 100,
    config: {
      preset: "custom",
      index: { pdf_parse_mode: "force_ocr", chunk_size: 1000 },
      query: {
        retrieval_mode: "vector",
        retrieval_k: 10,
        score_threshold: 0.3,
        rerank_enabled: true,
      },
    },
    effective_config: {
      preset: "custom",
      index: {
        pdf_parse_mode: "force_ocr",
        chunk_size: 1000,
        chunk_overlap: 120,
      },
      query: {
        retrieval_mode: "vector",
        retrieval_k: 10,
        context_char_budget: 6000,
        score_threshold: 0.3,
        rerank_enabled: true,
        rerank_score_threshold: 0,
        rerank_candidate_k: null,
        graph_enabled: null,
        graph_max_facts: 8,
      },
    },
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

function makeCapability(
  overrides: Partial<KnowledgeCapability> = {},
): KnowledgeCapability {
  return {
    feature_enabled: true,
    backend: "onnx",
    selected_model: "BAAI/bge-small-zh-v1.5",
    provider_id: "",
    prerequisites_ok: true,
    usable: true,
    checks: {
      model_selected: true,
      model_downloaded: true,
      deps_available: true,
      provider_ready: true,
    },
    ocr: {
      enabled: false,
      backend: "onnx",
      model: "",
      provider_id: "",
      prerequisites_ok: true,
      usable: false,
      checks: { deps_available: true, provider_ready: false },
    },
    rerank: {
      enabled: false,
      provider_id: "",
      model: "",
      ready: false,
      usable: false,
    },
    graph: {
      enabled: true,
      provider_id: "p1",
      model: "gpt",
      ready: true,
      usable: true,
    },
    chunk_size: 800,
    chunk_overlap: 120,
    retrieval_k: 8,
    context_char_budget: 6000,
    ...overrides,
  };
}

function makeHitTestResponse(): KnowledgeHitTestResponse {
  return {
    kb_id: "kb-1",
    query: "ERR-9527",
    effective_config: {
      retrieval_mode: "hybrid",
      retrieval_k: 10,
      context_char_budget: 6000,
      score_threshold: 0.3,
      rerank_enabled: true,
      rerank_score_threshold: 0,
      rerank_candidate_k: null,
      graph_enabled: false,
      graph_max_facts: 8,
    },
    timings_ms: {
      embed_ms: 12,
      search_ms: 8,
      graph_ms: 5,
      rerank_ms: 15,
      total_ms: 40,
    },
    hits: [
      {
        kb_id: "kb-1",
        kb_name: "Engineering Docs",
        doc_id: "doc-1",
        filename: "db-runbook.md",
        chunk_id: "c1",
        ordinal: 2,
        text: "ERR-9527 indicates database connection timeout during pool warmup.",
        source: "hybrid",
        vector_score: 0.812,
        keyword_score: 0.032,
        rerank_score: 0.941,
        status: "kept",
      },
      {
        kb_id: "kb-1",
        kb_name: "Engineering Docs",
        doc_id: "doc-2",
        filename: "faq.md",
        chunk_id: "c2",
        ordinal: 7,
        text: "Unrelated networking note dropped by score threshold.",
        source: "vector",
        vector_score: 0.21,
        keyword_score: null,
        rerank_score: null,
        status: "filtered_score",
      },
    ],
    facts: ["ERR-9527 -> belongs_to -> ConnectionPool"],
    formatted_context_chars: 185,
  };
}

describe("KnowledgeHitTestPanel helpers", () => {
  it("computes query overrides including resetting base-overridden fields to global fallback", () => {
    const base = makeBase();
    const capability = makeCapability({
      retrieval_k: 6,
      rerank: {
        enabled: false,
        provider_id: "",
        model: "",
        ready: false,
        usable: false,
      },
    });
    const baseline = initialHitTestQueryDraft(base);
    expect(
      buildHitTestOverride(baseline, baseline, capability),
    ).toBeUndefined();

    const changed = {
      ...baseline,
      retrieval_mode: "hybrid" as const,
      retrieval_k: null,
      rerank_enabled: null,
      score_threshold: 0.15,
    };
    expect(hasHitTestDraftChanges(changed, baseline)).toBe(true);
    expect(buildHitTestOverride(changed, baseline, capability)).toEqual({
      retrieval_mode: "hybrid",
      retrieval_k: 6,
      rerank_enabled: false,
      score_threshold: 0.15,
    });
  });

  it("preserves existing index config when applying query overrides back to the knowledge base", () => {
    const base = makeBase();
    const draft = {
      ...initialHitTestQueryDraft(base),
      retrieval_mode: "keyword" as const,
      score_threshold: 0,
      retrieval_k: null,
    };

    expect(buildAppliedBaseConfig(base, draft)).toEqual({
      preset: "custom",
      index: { pdf_parse_mode: "force_ocr", chunk_size: 1000 },
      query: {
        retrieval_mode: "keyword",
        score_threshold: 0,
        rerank_enabled: true,
        rerank_score_threshold: 0,
      },
    });
  });
});

describe("KnowledgeHitTestPanel component", () => {
  beforeEach(() => {
    mocks.hitTest.mockReset();
  });

  it("runs hit test, renders scores/timings/facts, filters by status, and opens source documents", async () => {
    mocks.hitTest.mockResolvedValue(makeHitTestResponse());
    const onInspectDocument = vi.fn();

    render(
      <AntdApp>
        <KnowledgeHitTestPanel
          base={makeBase()}
          capability={makeCapability()}
          canWrite
          onInspectDocument={onInspectDocument}
        />
      </AntdApp>,
    );

    const textarea = screen.getByLabelText("knowledgeBases.hitTestQueryLabel");
    fireEvent.change(textarea, { target: { value: "ERR-9527" } });
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.hitTestRun" }),
    );

    await waitFor(() => {
      expect(mocks.hitTest).toHaveBeenCalledWith(
        "kb-1",
        { query: "ERR-9527", include_filtered: true },
        expect.any(AbortSignal),
      );
    });

    expect(await screen.findByText("db-runbook.md")).toBeInTheDocument();
    expect(screen.getByText("faq.md")).toBeInTheDocument();
    expect(
      screen.getByText("ERR-9527 -> belongs_to -> ConnectionPool"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.hitTestTimingTotal(ms=40)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.hitTestScoreVector(score=0.812)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.hitTestScoreKeyword(score=0.032)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.hitTestScoreRerank(score=0.941)"),
    ).toBeInTheDocument();

    // Filter to kept only
    fireEvent.click(
      screen.getByRole("radio", {
        name: "knowledgeBases.hitTestFilterKept(count=1)",
      }),
    );
    expect(screen.getByText("db-runbook.md")).toBeInTheDocument();
    expect(screen.queryByText("faq.md")).not.toBeInTheDocument();

    // Inspect document click
    fireEvent.click(screen.getByText("db-runbook.md"));
    expect(onInspectDocument).toHaveBeenCalledWith("doc-1", "db-runbook.md");
  });

  it("hides Apply button for read-only users and renders errors from failed hit tests", async () => {
    mocks.hitTest.mockRejectedValue(
      new Error('{"detail":"Embedding model unavailable"}'),
    );

    render(
      <AntdApp>
        <KnowledgeHitTestPanel
          base={makeBase()}
          capability={makeCapability()}
          canWrite={false}
          onApplyConfig={vi.fn()}
        />
      </AntdApp>,
    );

    expect(
      screen.queryByRole("button", {
        name: "knowledgeBases.hitTestApplyConfig",
      }),
    ).not.toBeInTheDocument();

    const textarea = screen.getByLabelText("knowledgeBases.hitTestQueryLabel");
    fireEvent.change(textarea, { target: { value: "timeout" } });
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.hitTestRun" }),
    );

    expect(
      await screen.findByText("Embedding model unavailable"),
    ).toBeInTheDocument();
  });

  it("enables Reset and Apply when temporary overrides change and persists merged config", async () => {
    const onApplyConfig = vi.fn().mockResolvedValue(undefined);
    render(
      <AntdApp>
        <KnowledgeHitTestPanel
          base={makeBase()}
          capability={makeCapability()}
          canWrite
          onApplyConfig={onApplyConfig}
        />
      </AntdApp>,
    );

    const resetBtn = screen.getByRole("button", {
      name: "knowledgeBases.hitTestResetParams",
    });
    const applyBtn = screen.getByRole("button", {
      name: "knowledgeBases.hitTestApplyConfig",
    });
    expect(resetBtn).toBeDisabled();
    expect(applyBtn).toBeDisabled();

    // Change vector score threshold to 0.50
    const inputs = screen.getAllByRole("spinbutton");
    // Order: retrieval_k, score_threshold, rerank_score_threshold, rerank_candidate_k, context_char_budget, graph_max_facts
    fireEvent.change(inputs[1], { target: { value: "0.5" } });
    fireEvent.blur(inputs[1]);

    await waitFor(() => {
      expect(applyBtn).not.toBeDisabled();
      expect(resetBtn).not.toBeDisabled();
    });

    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(onApplyConfig).toHaveBeenCalledWith({
        preset: "custom",
        index: { pdf_parse_mode: "force_ocr", chunk_size: 1000 },
        query: {
          retrieval_mode: "vector",
          retrieval_k: 10,
          score_threshold: 0.5,
          rerank_enabled: true,
          rerank_score_threshold: 0,
        },
      });
    });
  });
});
