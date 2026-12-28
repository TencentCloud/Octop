import { Collapse, InputNumber, Select } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type {
  KnowledgeAdvancedSettings,
  KnowledgeBaseConfig,
  KnowledgeBaseConfigPreset,
  KnowledgeBaseIndexConfig,
  KnowledgeBaseQueryConfig,
  KnowledgePdfParseMode,
  KnowledgeRetrievalMode,
} from "@/api/modules/knowledgeBases";

export const KB_PRESET_CONFIGS: Record<
  Exclude<KnowledgeBaseConfigPreset, "custom">,
  KnowledgeBaseConfig
> = {
  general: {
    preset: "general",
    index: { pdf_parse_mode: "auto_per_page" },
    query: {
      retrieval_mode: "vector",
      score_threshold: 0,
      rerank_score_threshold: 0,
    },
  },
  strict_qa: {
    preset: "strict_qa",
    index: { pdf_parse_mode: "auto_per_page" },
    query: {
      retrieval_mode: "vector",
      score_threshold: 0.35,
      rerank_enabled: true,
      rerank_score_threshold: 0.5,
    },
  },
  scanned_docs: {
    preset: "scanned_docs",
    index: { pdf_parse_mode: "force_ocr" },
    query: {
      retrieval_mode: "vector",
      score_threshold: 0,
      rerank_score_threshold: 0,
    },
  },
};

export function defaultKnowledgeBaseConfig(): KnowledgeBaseConfig {
  return {
    preset: "general",
    index: { pdf_parse_mode: "auto_per_page" },
    query: {
      retrieval_mode: "vector",
      score_threshold: 0,
      rerank_score_threshold: 0,
    },
  };
}

export function normalizeKnowledgeBaseConfig(
  config?: KnowledgeBaseConfig | null,
): KnowledgeBaseConfig {
  const index: KnowledgeBaseIndexConfig = {};
  const query: KnowledgeBaseQueryConfig = {};
  if (config?.index) {
    if (config.index.pdf_parse_mode) {
      index.pdf_parse_mode = config.index.pdf_parse_mode;
    }
    if (typeof config.index.chunk_size === "number") {
      index.chunk_size = config.index.chunk_size;
    }
    if (typeof config.index.chunk_overlap === "number") {
      index.chunk_overlap = config.index.chunk_overlap;
    }
  }
  if (config?.query) {
    if (config.query.retrieval_mode) {
      query.retrieval_mode = config.query.retrieval_mode;
    }
    if (typeof config.query.retrieval_k === "number") {
      query.retrieval_k = config.query.retrieval_k;
    }
    if (typeof config.query.context_char_budget === "number") {
      query.context_char_budget = config.query.context_char_budget;
    }
    if (typeof config.query.score_threshold === "number") {
      query.score_threshold = config.query.score_threshold;
    }
    if (typeof config.query.rerank_enabled === "boolean") {
      query.rerank_enabled = config.query.rerank_enabled;
    }
    if (typeof config.query.rerank_score_threshold === "number") {
      query.rerank_score_threshold = config.query.rerank_score_threshold;
    }
    if (typeof config.query.rerank_candidate_k === "number") {
      query.rerank_candidate_k = config.query.rerank_candidate_k;
    }
    if (typeof config.query.graph_enabled === "boolean") {
      query.graph_enabled = config.query.graph_enabled;
    }
    if (typeof config.query.graph_max_facts === "number") {
      query.graph_max_facts = config.query.graph_max_facts;
    }
  }
  const out: KnowledgeBaseConfig = {};
  if (config?.preset) out.preset = config.preset;
  if (Object.keys(index).length > 0) out.index = index;
  if (Object.keys(query).length > 0) out.query = query;
  return out;
}

export function validateKnowledgeBaseConfigClient(
  config: KnowledgeBaseConfig,
  globalDefaults?: Partial<KnowledgeAdvancedSettings>,
): "overlap" | "candidateK" | null {
  const effectiveSize =
    config.index?.chunk_size ?? globalDefaults?.chunk_size ?? 800;
  if (
    typeof config.index?.chunk_overlap === "number" &&
    config.index.chunk_overlap >= effectiveSize
  ) {
    return "overlap";
  }
  const effectiveK =
    config.query?.retrieval_k ?? globalDefaults?.retrieval_k ?? 8;
  if (
    typeof config.query?.rerank_candidate_k === "number" &&
    config.query.rerank_candidate_k < effectiveK
  ) {
    return "candidateK";
  }
  return null;
}

type TriState = "inherit" | "enabled" | "disabled";

function toTriState(value: boolean | null | undefined): TriState {
  if (value === true) return "enabled";
  if (value === false) return "disabled";
  return "inherit";
}

function fromTriState(value: TriState): boolean | null {
  if (value === "enabled") return true;
  if (value === "disabled") return false;
  return null;
}

export function KnowledgeBaseConfigFields({
  value,
  globalDefaults,
  isEditing,
  onChange,
}: {
  value: KnowledgeBaseConfig;
  globalDefaults?: Partial<KnowledgeAdvancedSettings>;
  isEditing?: boolean;
  onChange: (next: KnowledgeBaseConfig) => void;
}) {
  const { t } = useTranslation();
  const preset: KnowledgeBaseConfigPreset = value.preset ?? "general";

  const updateIndex = (patch: Partial<KnowledgeBaseIndexConfig>) => {
    onChange({
      ...value,
      preset: "custom",
      index: { ...value.index, ...patch },
    });
  };

  const updateQuery = (patch: Partial<KnowledgeBaseQueryConfig>) => {
    onChange({
      ...value,
      preset: "custom",
      query: { ...value.query, ...patch },
    });
  };

  const handlePresetChange = (nextPreset: KnowledgeBaseConfigPreset) => {
    if (nextPreset === "custom") {
      onChange({ ...value, preset: "custom" });
      return;
    }
    const template = KB_PRESET_CONFIGS[nextPreset];
    onChange({
      preset: nextPreset,
      index: { ...template.index },
      query: { ...template.query },
    });
  };

  const triStateOptions = [
    { value: "inherit", label: t("knowledgeBases.configInheritGlobal") },
    { value: "enabled", label: t("knowledgeBases.configForceEnabled") },
    { value: "disabled", label: t("knowledgeBases.configForceDisabled") },
  ];

  const defaultChunkSize = globalDefaults?.chunk_size ?? 800;
  const defaultChunkOverlap = globalDefaults?.chunk_overlap ?? 120;
  const defaultRetrievalK = globalDefaults?.retrieval_k ?? 8;
  const defaultBudget = globalDefaults?.context_char_budget ?? 6000;
  const retrievalMode: KnowledgeRetrievalMode =
    value.query?.retrieval_mode ?? "vector";

  return (
    <div className="mt-4 flex flex-col gap-2.5 border-t border-border pt-3.5">
      <div className="flex flex-col gap-1">
        <label className="text-[13px] font-medium text-foreground">
          {t("knowledgeBases.configPreset")}
        </label>
        <Select
          value={preset}
          onChange={(v) => handlePresetChange(v as KnowledgeBaseConfigPreset)}
          options={[
            {
              value: "general",
              label: t("knowledgeBases.configPresetGeneral"),
            },
            {
              value: "strict_qa",
              label: t("knowledgeBases.configPresetStrictQa"),
            },
            {
              value: "scanned_docs",
              label: t("knowledgeBases.configPresetScannedDocs"),
            },
            {
              value: "custom",
              label: t("knowledgeBases.configPresetCustom"),
            },
          ]}
          style={{ width: "100%" }}
        />
        <span className="text-xs leading-normal text-muted-foreground">
          {t(`knowledgeBases.configPresetHint_${preset}`)}
        </span>
      </div>

      <Collapse
        ghost
        size="small"
        className="-mx-3"
        defaultActiveKey={preset === "custom" ? ["advanced"] : []}
        items={[
          {
            key: "advanced",
            label: t("knowledgeBases.configAdvancedToggle"),
            children: (
              <div className="flex flex-col gap-4 pt-1">
                <div className="flex flex-col gap-2">
                  <div className="text-[13px] font-semibold text-foreground">
                    {t("knowledgeBases.configIndexGroup")}
                  </div>
                  <span className="text-xs leading-normal text-muted-foreground">
                    {t(
                      isEditing
                        ? "knowledgeBases.configIndexHintEdit"
                        : "knowledgeBases.configIndexHint",
                    )}
                  </span>
                  <div className="flex flex-col gap-1">
                    <label className="text-[13px] font-medium text-foreground">
                      {t("knowledgeBases.pdfParseMode")}
                    </label>
                    <Select
                      value={value.index?.pdf_parse_mode ?? "auto_per_page"}
                      onChange={(mode) =>
                        updateIndex({
                          pdf_parse_mode: mode as KnowledgePdfParseMode,
                        })
                      }
                      options={[
                        {
                          value: "auto_per_page",
                          label: t("knowledgeBases.pdfParseModeAuto"),
                        },
                        {
                          value: "text_only",
                          label: t("knowledgeBases.pdfParseModeTextOnly"),
                        },
                        {
                          value: "force_ocr",
                          label: t("knowledgeBases.pdfParseModeForceOcr"),
                        },
                      ]}
                      style={{ width: "100%" }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 max-[480px]:grid-cols-[minmax(0,1fr)]">
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.chunkSize")}
                      </label>
                      <InputNumber
                        min={100}
                        max={8000}
                        precision={0}
                        value={value.index?.chunk_size ?? null}
                        placeholder={String(defaultChunkSize)}
                        onChange={(v) =>
                          updateIndex({
                            chunk_size: typeof v === "number" ? v : null,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.chunkOverlap")}
                      </label>
                      <InputNumber
                        min={0}
                        max={7999}
                        precision={0}
                        value={value.index?.chunk_overlap ?? null}
                        placeholder={String(defaultChunkOverlap)}
                        onChange={(v) =>
                          updateIndex({
                            chunk_overlap: typeof v === "number" ? v : null,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="text-[13px] font-semibold text-foreground">
                    {t("knowledgeBases.configQueryGroup")}
                  </div>
                  <span className="text-xs leading-normal text-muted-foreground">
                    {t("knowledgeBases.configQueryHint")}
                  </span>
                  <div className="flex flex-col gap-1">
                    <label className="text-[13px] font-medium text-foreground">
                      {t("knowledgeBases.retrievalMode")}
                    </label>
                    <Select
                      value={retrievalMode}
                      onChange={(mode) =>
                        updateQuery({
                          retrieval_mode: mode as KnowledgeRetrievalMode,
                        })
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
                    <span className="text-xs leading-normal text-muted-foreground">
                      {t(`knowledgeBases.retrievalModeHint_${retrievalMode}`)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 max-[480px]:grid-cols-[minmax(0,1fr)]">
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.scoreThreshold")}
                      </label>
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.05}
                        precision={2}
                        value={value.query?.score_threshold ?? 0}
                        onChange={(v) =>
                          updateQuery({
                            score_threshold: typeof v === "number" ? v : 0,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.retrievalK")}
                      </label>
                      <InputNumber
                        min={1}
                        max={20}
                        precision={0}
                        value={value.query?.retrieval_k ?? null}
                        placeholder={String(defaultRetrievalK)}
                        onChange={(v) =>
                          updateQuery({
                            retrieval_k: typeof v === "number" ? v : null,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.rerankOverride")}
                      </label>
                      <Select
                        value={toTriState(value.query?.rerank_enabled)}
                        onChange={(v) =>
                          updateQuery({
                            rerank_enabled: fromTriState(v as TriState),
                          })
                        }
                        options={triStateOptions}
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.rerankScoreThreshold")}
                      </label>
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.05}
                        precision={2}
                        value={value.query?.rerank_score_threshold ?? 0}
                        onChange={(v) =>
                          updateQuery({
                            rerank_score_threshold:
                              typeof v === "number" ? v : 0,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.rerankCandidateK")}
                      </label>
                      <InputNumber
                        min={1}
                        max={100}
                        precision={0}
                        value={value.query?.rerank_candidate_k ?? null}
                        placeholder={t("knowledgeBases.configInheritGlobal")}
                        onChange={(v) =>
                          updateQuery({
                            rerank_candidate_k:
                              typeof v === "number" ? v : null,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.contextCharBudget")}
                      </label>
                      <InputNumber
                        min={500}
                        max={50000}
                        step={500}
                        precision={0}
                        value={value.query?.context_char_budget ?? null}
                        placeholder={String(defaultBudget)}
                        onChange={(v) =>
                          updateQuery({
                            context_char_budget:
                              typeof v === "number" ? v : null,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.graphOverride")}
                      </label>
                      <Select
                        value={toTriState(value.query?.graph_enabled)}
                        onChange={(v) =>
                          updateQuery({
                            graph_enabled: fromTriState(v as TriState),
                          })
                        }
                        options={triStateOptions}
                        style={{ width: "100%" }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[13px] font-medium text-foreground">
                        {t("knowledgeBases.graphMaxFacts")}
                      </label>
                      <InputNumber
                        min={0}
                        max={32}
                        precision={0}
                        value={value.query?.graph_max_facts ?? null}
                        placeholder="8"
                        onChange={(v) =>
                          updateQuery({
                            graph_max_facts: typeof v === "number" ? v : null,
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
