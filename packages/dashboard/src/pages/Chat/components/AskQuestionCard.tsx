import { useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  CardContent,
  Textarea,
  Tray,
  TrayCard,
  cn,
} from "@octop/ui";
import type { AskQuestion } from "../../../api/types/hitl";

const BLOCK_CLASS = "pt-1 px-0 pb-3.5";
const QUESTION_ROW_CLASS = "mb-2 flex items-baseline gap-2";
const Q_INDEX_CLASS = "shrink-0 tabular-nums text-muted-foreground";
const Q_TEXT_CLASS = "leading-normal font-medium text-foreground";

const OPTION_CLASS =
  "flex min-h-[42px] cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2.5 text-left text-foreground shadow-[var(--shadow-surface)] transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[var(--octop-ease)] hover:enabled:-translate-y-px hover:enabled:border-[var(--border-strong)] hover:enabled:bg-[var(--chip)]/60 focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2 active:enabled:scale-[0.99] disabled:cursor-default max-md:min-h-[44px]";
const OPTION_SELECTED_CLASS =
  "border-[var(--focus-accent)] bg-[var(--info-surface)]/70";
const KEY_CLASS =
  "mt-px inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border border-border bg-[var(--chip)] text-[11px] font-semibold tabular-nums text-muted-foreground";
const KEY_SELECTED_CLASS =
  "border-[var(--focus-accent)] bg-[var(--focus-accent)] text-white";

/** Sentinel choice that reveals the free-text input for a question. */
const OTHER = "__other__";

const OPTION_KEYS = ["A", "B", "C", "D", "E", "F"] as const;

export interface AskQuestionCardProps {
  questions: AskQuestion[];
  status: "pending" | "approved" | "rejected";
  onSubmit?: (message: string) => void;
  /** Close the card without answering, ending the pause. */
  onDismiss?: () => void;
  /**
   * Docked above the composer. Only the options scroll, so the action row
   * stays on screen.
   */
  docked?: boolean;
}

/** What the user picked for one question. */
type Answer = { picked: string[]; other: string };

/** Resolve one question's answer to display text, or `null` when unanswered. */
function answerText(question: AskQuestion, answer: Answer): string | null {
  const labels = answer.picked.filter((v) => v !== OTHER);
  const wantsOther = answer.picked.includes(OTHER) || !question.options?.length;
  const other = answer.other.trim();
  if (wantsOther && other) labels.push(other);
  if (!labels.length) return null;
  return labels.join("; ");
}

interface QuestionCardProps {
  question: AskQuestion;
  index: number;
  /** Stepped flow state for this question. */
  state: "done" | "current";
  answer: Answer;
  onAnswer: (answer: Answer, changed: string) => void;
}

function QuestionCard({
  question,
  index,
  state,
  answer,
  onAnswer,
}: QuestionCardProps) {
  const { t } = useTranslation();
  const options = question.options ?? [];
  const done = state === "done";
  const interactive = state === "current";
  const openEnded = options.length === 0;
  const hasOther = openEnded || answer.picked.includes(OTHER);

  const toggle = (label: string) => {
    if (!interactive) return;
    if (question.multi_select) {
      const picked = answer.picked.includes(label)
        ? answer.picked.filter((v) => v !== label)
        : [...answer.picked, label];
      onAnswer({ ...answer, picked }, label);
    } else {
      onAnswer({ ...answer, picked: [label] }, label);
    }
  };

  const confirmed = answerText(question, answer);

  return (
    <div className={BLOCK_CLASS}>
      <div className={QUESTION_ROW_CLASS}>
        <span className={Q_INDEX_CLASS}>{index + 1}.</span>
        <span className={Q_TEXT_CLASS}>
          {question.header ? (
            <span className="font-normal text-muted-foreground">
              {question.header} ·{" "}
            </span>
          ) : null}
          {question.question}
        </span>
      </div>

      {done && confirmed !== null ? (
        <div className="pl-5 text-sm leading-normal text-muted-foreground max-md:pl-0">
          {confirmed}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 pl-5 max-md:pl-0">
          {options.map((option, optionIndex) => {
            const key = OPTION_KEYS[optionIndex] ?? String(optionIndex + 1);
            const selected = answer.picked.includes(option.label);
            return (
              <button
                key={option.label}
                type="button"
                className={cn(OPTION_CLASS, selected && OPTION_SELECTED_CLASS)}
                disabled={!interactive}
                onClick={() => toggle(option.label)}
              >
                <span className={cn(KEY_CLASS, selected && KEY_SELECTED_CLASS)}>
                  {key}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="leading-snug font-medium">
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="text-xs leading-normal text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
          {!openEnded ? (
            <button
              type="button"
              className={cn(OPTION_CLASS, hasOther && OPTION_SELECTED_CLASS)}
              disabled={!interactive}
              onClick={() => toggle(OTHER)}
            >
              <span className={cn(KEY_CLASS, hasOther && KEY_SELECTED_CLASS)}>
                {options.length < OPTION_KEYS.length
                  ? OPTION_KEYS[options.length]
                  : ""}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="leading-snug font-medium">
                  {t("chat.ask.other")}
                </span>
              </span>
            </button>
          ) : null}
          {interactive && hasOther ? (
            <Textarea
              className="mt-1.5 min-h-10 bg-background"
              rows={2}
              value={answer.other}
              placeholder={t("chat.ask.freeTextPlaceholder")}
              onChange={(e) =>
                onAnswer({ ...answer, other: e.target.value }, OTHER)
              }
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

function AskQuestionCard({
  questions,
  status,
  onSubmit,
  onDismiss,
  docked = false,
}: AskQuestionCardProps) {
  const { t } = useTranslation();
  const interactive = status === "pending" && Boolean(onSubmit);
  const effectiveQuestions =
    questions.length > 0
      ? questions
      : interactive
      ? [{ question: t("chat.ask.openPrompt") }]
      : [];
  const [answers, setAnswers] = useState<Answer[]>(() =>
    effectiveQuestions.map(() => ({ picked: [], other: "" })),
  );
  const [current, setCurrent] = useState(0);
  const [reviewing, setReviewing] = useState(false);

  const total = effectiveQuestions.length;
  const resolved = effectiveQuestions.map((q, i) =>
    answerText(q, answers[i] ?? { picked: [], other: "" }),
  );
  const currentAnswer = resolved[current];
  const isLast = current === total - 1;

  if (total === 0) return null;

  if (!interactive) {
    return (
      <details className="group box-border w-full max-w-none rounded-xl border-transparent bg-transparent p-0 shadow-none">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground before:shrink-0 before:text-muted-foreground before:transition-transform before:duration-150 before:content-['›'] group-open:before:rotate-90 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 font-medium text-foreground">
            {status === "approved"
              ? t("chat.ask.answeredSummary", {
                  count: effectiveQuestions.length,
                })
              : t("chat.ask.dismissedSummary", {
                  count: effectiveQuestions.length,
                })}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {t("chat.ask.expand")}
          </span>
        </summary>
        <div className="mt-2 border-l-2 border-border px-3 pt-2.5 pb-0">
          {effectiveQuestions.map((question, index) => (
            <div key={index} className={BLOCK_CLASS}>
              <div className={QUESTION_ROW_CLASS}>
                <span className={Q_INDEX_CLASS}>{index + 1}.</span>
                <span className={Q_TEXT_CLASS}>{question.question}</span>
              </div>
            </div>
          ))}
        </div>
      </details>
    );
  }

  const advance = () => {
    if (isLast) {
      setReviewing(true);
    } else {
      setCurrent((c) => c + 1);
    }
  };

  const submit = () => {
    if (!onSubmit || resolved.some((text) => text === null)) return;
    const body = effectiveQuestions
      .map((q, i) => {
        const head = q.header?.trim() || q.question;
        return `${head}: ${resolved[i]}`;
      })
      .join("\n");
    onSubmit(body);
  };

  const skip = () => {
    onSubmit?.(t("chat.ask.skipMessage"));
  };

  const setAnswerAt = (index: number, answer: Answer, changed: string) => {
    setAnswers((prev) => prev.map((a, i) => (i === index ? answer : a)));
    const question = effectiveQuestions[index];
    if (question && !question.multi_select && changed !== OTHER) {
      if (index === total - 1) {
        setReviewing(true);
      } else {
        setCurrent((c) => c + 1);
      }
    }
  };

  return (
    <Tray className="octop-blur-in box-border w-full max-w-none">
      <TrayCard className="w-full gap-0 py-0 transition-[border-color,background-color,box-shadow] duration-200 ease-[var(--octop-ease)]">
        <CardContent className="p-4 max-md:p-3">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">
              {t("chat.ask.title")}
            </span>
            <span className="flex items-center gap-2">
              <Badge variant="secondary" className="rounded-full tabular-nums">
                {reviewing
                  ? t("chat.ask.reviewTag")
                  : `${current + 1} / ${total}`}
              </Badge>
              {onDismiss ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground hover:text-foreground"
                  onClick={onDismiss}
                  title={t("chat.ask.dismiss")}
                  aria-label={t("chat.ask.dismiss")}
                >
                  <X className="size-4" />
                </Button>
              ) : null}
            </span>
          </div>

          <div
            className={
              docked
                ? "max-h-[min(420px,max(96px,calc(100dvh-360px-var(--keyboard-offset,0px))))] overflow-y-auto overscroll-contain"
                : "max-h-[min(420px,42vh)] overflow-y-auto"
            }
          >
            {reviewing ? (
              effectiveQuestions.map((question, index) => (
                <QuestionCard
                  key={index}
                  question={question}
                  index={index}
                  state="done"
                  answer={answers[index] ?? { picked: [], other: "" }}
                  onAnswer={(answer, changed) =>
                    setAnswerAt(index, answer, changed)
                  }
                />
              ))
            ) : (
              <QuestionCard
                key={current}
                question={effectiveQuestions[current]!}
                index={current}
                state="current"
                answer={answers[current] ?? { picked: [], other: "" }}
                onAnswer={(answer, changed) =>
                  setAnswerAt(current, answer, changed)
                }
              />
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-3 max-md:gap-1.5">
            {reviewing ? (
              <>
                <Button type="button" size="sm" onClick={submit}>
                  {t("chat.ask.submit")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setReviewing(false)}
                >
                  {t("chat.ask.back")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  disabled={currentAnswer === null}
                  onClick={advance}
                >
                  {isLast ? t("chat.ask.review") : t("chat.ask.next")}
                </Button>
                {current > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCurrent((value) => value - 1)}
                  >
                    {t("chat.ask.back")}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-muted-foreground"
                  onClick={skip}
                >
                  {t("chat.ask.skip")}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </TrayCard>
    </Tray>
  );
}

export default AskQuestionCard;
