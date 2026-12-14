import { App, Button, Empty, Input, InputNumber, Segmented, Tag } from "antd";
import { ExternalLink, MessageSquareText, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  knowledgeBasesApi,
  type KnowledgeAskResult,
  type KnowledgeRetrievedPassage,
  type KnowledgeSearchResult,
} from "../../api/modules/knowledgeBases";
import Markdown from "../../components/Markdown";
import { isImeComposing } from "../../utils/ime";
import { apiErrorMessage } from "../../utils/apiError";
import styles from "./KnowledgeAskPanel.module.less";

type AskMode = "ask" | "search";

export function formatPassageScore(score: number | null): string {
  if (score === null || Number.isNaN(score)) return "—";
  return score.toFixed(3);
}

export function KnowledgeAskPanel({
  kbId,
  defaultK,
  onOpenDocument,
}: {
  kbId: string;
  defaultK?: number;
  onOpenDocument?: (passage: KnowledgeRetrievedPassage) => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [mode, setMode] = useState<AskMode>("ask");
  const [question, setQuestion] = useState("");
  const [k, setK] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<
    KnowledgeSearchResult | KnowledgeAskResult | null
  >(null);
  const [highlight, setHighlight] = useState<number | null>(null);

  const run = async () => {
    const text = question.trim();
    if (!text || running) return;
    setRunning(true);
    setHighlight(null);
    try {
      const body = k ? { k } : {};
      setResult(
        mode === "ask"
          ? await knowledgeBasesApi.ask(kbId, { question: text, ...body })
          : await knowledgeBasesApi.search(kbId, { query: text, ...body }),
      );
    } catch (error) {
      message.error(apiErrorMessage(error, t("knowledgeBases.askFailed"), t));
    } finally {
      setRunning(false);
    }
  };

  const answer = result && "answer" in result ? result : null;

  return (
    <div className={styles.panel}>
      <div className={styles.composer}>
        <div className={styles.composerTop}>
          <Segmented
            size="small"
            value={mode}
            onChange={(value) => {
              setMode(value as AskMode);
              setResult(null);
            }}
            options={[
              { value: "ask", label: t("knowledgeBases.askModeAnswer") },
              { value: "search", label: t("knowledgeBases.askModeSearch") },
            ]}
          />
          <span className={styles.hint}>
            {mode === "ask"
              ? t("knowledgeBases.askHintAnswer")
              : t("knowledgeBases.askHintSearch")}
          </span>
        </div>
        <Input.TextArea
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={t("knowledgeBases.askPlaceholder")}
          autoSize={{ minRows: 2, maxRows: 6 }}
          maxLength={2000}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !isImeComposing(event)
            ) {
              event.preventDefault();
              void run();
            }
          }}
        />
        <div className={styles.composerActions}>
          <label className={styles.kField}>
            {t("knowledgeBases.askTopK")}
            <InputNumber
              size="small"
              min={1}
              max={20}
              value={k}
              placeholder={defaultK ? String(defaultK) : undefined}
              onChange={(value) => setK(value)}
            />
          </label>
          <Button
            type="primary"
            icon={
              mode === "ask" ? (
                <MessageSquareText size={14} />
              ) : (
                <Search size={14} />
              )
            }
            loading={running}
            disabled={!question.trim()}
            onClick={() => void run()}
          >
            {mode === "ask"
              ? t("knowledgeBases.askSubmit")
              : t("knowledgeBases.searchSubmit")}
          </Button>
        </div>
      </div>

      {answer ? (
        <section className={styles.answer} aria-live="polite">
          <div className={styles.sectionTitle}>
            {t("knowledgeBases.askAnswer")}
            {answer.model ? (
              <span className={styles.meta}>{answer.model}</span>
            ) : null}
          </div>
          <Markdown content={answer.answer} />
        </section>
      ) : null}

      {result ? (
        <section className={styles.passages}>
          <div className={styles.sectionTitle}>
            {t("knowledgeBases.askPassages", {
              count: result.passages.length,
            })}
            {result.reranked ? (
              <Tag bordered={false} color="blue">
                {t("knowledgeBases.askReranked")}
              </Tag>
            ) : null}
          </div>
          {result.passages.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("knowledgeBases.askNoPassages")}
            />
          ) : (
            <ol className={styles.passageList}>
              {result.passages.map((passage) => (
                <li
                  key={`${passage.doc_id}:${passage.ordinal}`}
                  className={
                    highlight === passage.index
                      ? `${styles.passage} ${styles.passageActive}`
                      : styles.passage
                  }
                  onMouseEnter={() => setHighlight(passage.index)}
                  onMouseLeave={() => setHighlight(null)}
                >
                  <div className={styles.passageHead}>
                    <span className={styles.passageIndex}>
                      [{passage.index}]
                    </span>
                    <button
                      type="button"
                      className={styles.passageDoc}
                      onClick={() => onOpenDocument?.(passage)}
                      title={passage.path || passage.filename}
                    >
                      {passage.filename}
                    </button>
                    <span className={styles.meta}>
                      {t("knowledgeBases.askSlice", { n: passage.ordinal })}
                    </span>
                    {passage.source_url ? (
                      <a
                        className={styles.sourceLink}
                        href={passage.source_url}
                        target="_blank"
                        rel="noreferrer noopener"
                        aria-label={t("knowledgeBases.openSourcePage")}
                      >
                        <ExternalLink size={12} />
                      </a>
                    ) : null}
                    <span className={styles.score}>
                      {passage.score === null
                        ? t("knowledgeBases.askGraphPassage")
                        : t("knowledgeBases.askScore", {
                            score: formatPassageScore(passage.score),
                          })}
                    </span>
                  </div>
                  <p className={styles.passageText}>{passage.text}</p>
                </li>
              ))}
            </ol>
          )}
          {result.facts.length ? (
            <div className={styles.facts}>
              <div className={styles.sectionTitle}>
                {t("knowledgeBases.askFacts")}
              </div>
              <ul>
                {result.facts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
