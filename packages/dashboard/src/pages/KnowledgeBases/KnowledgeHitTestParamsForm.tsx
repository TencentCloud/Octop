import type { Dispatch, SetStateAction } from "react";
import { Button, InputNumber, Select, Switch } from "@octop/ui";
import {
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KnowledgeRetrievalMode } from "@/api/modules/knowledgeBases";
import {
  DEFAULT_GRAPH_MAX_FACTS,
  fromTriState,
  toTriState,
  type HitTestQueryDraft,
  type TriState,
} from "./knowledgeHitTestState";

interface KnowledgeHitTestParamsFormProps {
  draft: HitTestQueryDraft;
  setDraft: Dispatch<SetStateAction<HitTestQueryDraft>>;
  baseline: HitTestQueryDraft;
  defaultRetrievalK: number;
  defaultBudget: number;
  includeFiltered: boolean;
  setIncludeFiltered: (checked: boolean) => void;
  paramsOpen: boolean;
  setParamsOpen: Dispatch<SetStateAction<boolean>>;
  isDirty: boolean;
  applying: boolean;
  canApply: boolean;
  onApplyConfig: () => void;
}

export function KnowledgeHitTestParamsForm({
  draft,
  setDraft,
  baseline,
  defaultRetrievalK,
  defaultBudget,
  includeFiltered,
  setIncludeFiltered,
  paramsOpen,
  setParamsOpen,
  isDirty,
  applying,
  canApply,
  onApplyConfig,
}: KnowledgeHitTestParamsFormProps) {
  const { t } = useTranslation();

  const triStateOptions = [
    { value: "inherit", label: t("knowledgeBases.configInheritGlobal") },
    { value: "enabled", label: t("knowledgeBases.configForceEnabled") },
    { value: "disabled", label: t("knowledgeBases.configForceDisabled") },
  ];

  return (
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
              {t(`knowledgeBases.retrievalModeHint_${draft.retrieval_mode}`)}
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
            {canApply ? (
              <Button
                size="small"
                type="primary"
                icon={<Save size={13} />}
                loading={applying}
                disabled={!isDirty}
                onClick={onApplyConfig}
              >
                {t("knowledgeBases.hitTestApplyConfig")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
