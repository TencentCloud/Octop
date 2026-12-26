import { describe, expect, it } from "vitest";
import {
  defaultKnowledgeBaseConfig,
  KB_PRESET_CONFIGS,
  normalizeKnowledgeBaseConfig,
  validateKnowledgeBaseConfigClient,
} from "./KnowledgeBaseConfigFields";

describe("KnowledgeBaseConfigFields helpers", () => {
  it("strips null and undefined values when normalizing config", () => {
    const normalized = normalizeKnowledgeBaseConfig({
      preset: "custom",
      index: {
        pdf_parse_mode: "force_ocr",
        chunk_size: null,
        chunk_overlap: 100,
      },
      query: {
        retrieval_mode: "vector",
        retrieval_k: null,
        score_threshold: 0.4,
        rerank_enabled: null,
        graph_enabled: false,
      },
    });
    expect(normalized).toEqual({
      preset: "custom",
      index: {
        pdf_parse_mode: "force_ocr",
        chunk_overlap: 100,
      },
      query: {
        retrieval_mode: "vector",
        score_threshold: 0.4,
        graph_enabled: false,
      },
    });
  });

  it("preserves hybrid and keyword retrieval modes when normalizing config", () => {
    expect(
      normalizeKnowledgeBaseConfig({
        preset: "custom",
        query: { retrieval_mode: "hybrid", score_threshold: 0.2 },
      }),
    ).toEqual({
      preset: "custom",
      query: { retrieval_mode: "hybrid", score_threshold: 0.2 },
    });

    expect(
      normalizeKnowledgeBaseConfig({
        preset: "custom",
        query: { retrieval_mode: "keyword" },
      }),
    ).toEqual({
      preset: "custom",
      query: { retrieval_mode: "keyword" },
    });
  });

  it("validates chunk_overlap against effective chunk_size and rerank_candidate_k against retrieval_k", () => {
    expect(
      validateKnowledgeBaseConfigClient(
        { index: { chunk_size: 400, chunk_overlap: 400 } },
        { chunk_size: 800, retrieval_k: 8 },
      ),
    ).toBe("overlap");

    expect(
      validateKnowledgeBaseConfigClient(
        { index: { chunk_overlap: 800 } },
        { chunk_size: 800, retrieval_k: 8 },
      ),
    ).toBe("overlap");

    expect(
      validateKnowledgeBaseConfigClient(
        { query: { retrieval_k: 10, rerank_candidate_k: 5 } },
        { chunk_size: 800, retrieval_k: 8 },
      ),
    ).toBe("candidateK");

    expect(
      validateKnowledgeBaseConfigClient(KB_PRESET_CONFIGS.strict_qa, {
        chunk_size: 800,
        retrieval_k: 8,
      }),
    ).toBeNull();

    expect(
      validateKnowledgeBaseConfigClient(defaultKnowledgeBaseConfig()),
    ).toBeNull();
  });
});
