import { useState } from "react";
import { CircleCheck, CornerDownLeft, X } from "lucide-react";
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
import type { AskQuestion } from "@/api/types/hitl";

const BLOCK_CLASS = "pt-1 px-0 pb-3.5";
const QUESTION_ROW_CLASS = "mb-2 flex items-baseline gap-2";
const Q_INDEX_CLASS = "shrink-0 tabular-nums text-muted-foreground";
const Q_TEXT_CLASS = "leading-normal font-medium text-foreground";

const OPTION_CLASS =
  "flex min-h-10.5 cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2.5 text-left text-foreground shadow-(--shadow-surface) transition-[border-color,background-color,box-shadow,transform] duration-150 ease-(--octop-ease) hover:enabled:border-(--border-strong) hover:enabled:bg-(--chip)/60 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2 active:enabled:scale-[0.99] disabled:cursor-default max-md:min-h-11";
const OPTION_SELECTED_CLASS = "border-(--focus-accent) bg-(--info-surface)/70";
const KEY_CLASS =
  "mt-px inline-flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border border-border bg-(--chip) text-[11px] font-semibold tabular-nums text-muted-foreground";
const KEY_SELECTED_CLASS =
  "border-(--focus-accent) bg-(--focus-accent) text-white";

const MINIMAL_OPTION_CLASS =
  "flex min-h-9 w-full cursor-pointer items-start gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors duration-150 hover:enabled:bg-(--chip)/45 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-[-2px] disabled:cursor-default max-md:min-h-10";
const MINIMAL_OPTION_SELECTED_CLASS =
  "bg-(--focus-accent)/15 hover:enabled:bg-(--focus-accent)/20";
const MINIMAL_KEY_CLASS =
  "mt-0.5 inline-flex size-4.5 shrink-0 items-center justify-center rounded-full bg-(--chip) text-[11px] font-medium tabular-nums text-muted-foreground";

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
  /** Minimal-layout styling: flat card, numbered options, quiet history. */
  variant?: "default" | "minimal";
  /** Submitted answer payload (formatted as `header: value` lines) for history cards. */
  answer?: string;
}

/** Parse a submitted `header: value` answer string back to per-question display text. */
function parseSubmittedAnswers(
  questions: AskQuestion[],
  raw?: string,
): Array<string | null> {
  const trimmed = raw?.trim();
  if (!trimmed) return questions.map(() => null);
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (questions.length === 1) {
    const q = questions[0]!;
    const head = q.header?.trim() || q.question;
    const prefix = `${head}:`;
    const first = lines[0] ?? trimmed;
    if (first.startsWith(prefix)) {
      return [first.slice(prefix.length).trim() || null];
    }
    return [trimmed];
  }
  const byHeader = new Map<string, string>();
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      byHeader.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
    }
  }
  return questions.map((q, index) => {
    const head = q.header?.trim() || q.question;
    return (
      byHeader.get(head) ?? byHeader.get(q.question) ?? lines[index] ?? null
    );
  });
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
  minimal?: boolean;
}

function QuestionCard({
  question,
  index,
  state,
  answer,
  onAnswer,
  minimal = false,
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
  const keyOf = (i: number) =>
    minimal ? String(i + 1) : (OPTION_KEYS[i] ?? String(i + 1));
  const keyClass = (selected: boolean) =>
    cn(
      minimal ? MINIMAL_KEY_CLASS : KEY_CLASS,
      selected &&
        (minimal ? "bg-(--focus-accent) text-white" : KEY_SELECTED_CLASS),
    );
  const optionClass = (selected: boolean) =>
    minimal
      ? cn(MINIMAL_OPTION_CLASS, selected && MINIMAL_OPTION_SELECTED_CLASS)
      : cn(OPTION_CLASS, selected && OPTION_SELECTED_CLASS);

  if (minimal && done) {
    return (
      <div className="py-1">
        <div className="text-[12px] leading-snug text-muted-foreground">
          {question.question}
        </div>
        {confirmed !== null ? (
          <div className="mt-0.5 text-[13px] leading-snug text-foreground">
            {confirmed}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={minimal ? "px-2.5 py-1.5" : BLOCK_CLASS}>
      {!minimal ? (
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
      ) : null}

      {done && confirmed !== null ? (
        <div className="pl-5 text-sm leading-normal text-muted-foreground max-md:pl-0">
          {confirmed}
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-col",
            minimal ? "gap-0.5" : "gap-1.5 pl-5 max-md:pl-0",
          )}
        >
          {options.map((option, optionIndex) => {
            const key = keyOf(optionIndex);
            const selected = answer.picked.includes(option.label);
            return (
              <button
                key={option.label}
                type="button"
                className={optionClass(selected)}
                disabled={!interactive}
                onClick={() => toggle(option.label)}
              >
                <span className={keyClass(selected)}>
                  {minimal && selected ? (
                    <span className="size-1.5 rounded-full bg-white" />
                  ) : (
                    key
                  )}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span
                    className={cn(
                      "leading-snug",
                      minimal ? "text-[13px] font-medium" : "font-medium",
                    )}
                  >
                    {option.label}
                  </span>
                  {option.description ? (
                    <span
                      className={cn(
                        "leading-snug text-muted-foreground",
                        minimal
                          ? "mt-0.5 text-[12px]"
                          : "text-xs leading-normal",
                      )}
                    >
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
              className={optionClass(hasOther)}
              disabled={!interactive}
              onClick={() => toggle(OTHER)}
            >
              <span className={keyClass(hasOther)}>
                {minimal && hasOther ? (
                  <span className="size-1.5 rounded-full bg-white" />
                ) : minimal ? (
                  options.length + 1
                ) : options.length < OPTION_KEYS.length ? (
                  OPTION_KEYS[options.length]
                ) : (
                  ""
                )}
              </span>
              <span className="flex min-w-0 flex-col">
                <span
                  className={cn(
                    "leading-snug",
                    minimal
                      ? "text-[13px] text-muted-foreground"
                      : "font-medium",
                  )}
                >
                  {t("chat.ask.other")}
                </span>
              </span>
            </button>
          ) : null}
          {interactive && hasOther ? (
            <Textarea
              className={cn(
                "mt-1.5 min-h-10 bg-background",
                minimal && "mx-2.5 w-auto text-[13px]",
              )}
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
  variant = "default",
  answer: submittedAnswer,
}: AskQuestionCardProps) {
  const minimal = variant === "minimal";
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

  if (!interactive && minimal) {
    const skipped = status !== "approved";
    const parsedAnswers = skipped
      ? []
      : parseSubmittedAnswers(effectiveQuestions, submittedAnswer);
    return (
      <div className="box-border w-full rounded-xl border border-border/70 bg-card/60 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
          {skipped ? (
            <X className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <CircleCheck className="size-4 shrink-0 text-emerald-500" />
          )}
          {skipped
            ? t("chat.ask.skipped")
            : t("chat.ask.answeredCount", {
                count: effectiveQuestions.length,
                total: effectiveQuestions.length,
              })}
        </div>
        <div className="mt-2 flex flex-col gap-2 pl-6">
          {effectiveQuestions.map((question, index) => (
            <div key={index} className="leading-snug">
              <div className="text-[12px] text-muted-foreground">
                {question.question}
              </div>
              {skipped ? (
                <div className="mt-0.5 text-[13px] text-muted-foreground">
                  {t("chat.ask.skipped")}
                </div>
              ) : parsedAnswers[index] ? (
                <div className="mt-0.5 text-[13px] text-foreground">
                  {parsedAnswers[index]}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    );
  }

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
    if (minimal) return;
    const question = effectiveQuestions[index];
    if (question && !question.multi_select && changed !== OTHER) {
      if (index === total - 1) {
        setReviewing(true);
      } else {
        setCurrent((c) => c + 1);
      }
    }
  };

  if (minimal) {
    const question = effectiveQuestions[current]!;
    const allAnswered = resolved.every((text) => text !== null);
    const canSubmit = allAnswered;
    const primaryDisabled = isLast ? !canSubmit : currentAnswer === null;
    const handleMinimalPrimary = () => {
      if (isLast && canSubmit) {
        submit();
      } else if (!isLast && currentAnswer !== null) {
        setCurrent((c) => c + 1);
      } else if (canSubmit) {
        submit();
      }
    };
    const handleMinimalSkip = () => {
      if (onDismiss) {
        onDismiss();
      } else {
        skip();
      }
    };
    return (
      <div className="octop-blur-in box-border w-full overflow-hidden rounded-xl border border-border/70 bg-card/80">
        <div className="px-3.5 pt-3 pb-2 max-md:px-3">
          <div className="flex items-start gap-2">
            <span
              className="mt-1 inline-block size-3 shrink-0 rounded-[2px] border-[2.5px] border-foreground"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 text-[13.5px] leading-snug font-medium text-foreground">
              {question.question}
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-[11.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-400">
              <span className="size-1.5 rounded-full bg-amber-400" />
              {t("chat.ask.waiting")}
            </span>
            <span>
              {t("chat.ask.progress", { current: current + 1, total })}
            </span>
          </div>
          {total > 1 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {effectiveQuestions.map((q, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => setCurrent(index)}
                  className={cn(
                    "cursor-pointer rounded-md border px-2.5 py-0.5 text-[12px] transition-colors",
                    index === current
                      ? "border-border/80 bg-(--chip) font-medium text-foreground"
                      : "border-border/50 bg-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {q.header?.trim() || `${index + 1}`}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="max-h-[min(420px,52vh)] overflow-y-auto">
          <QuestionCard
            key={current}
            minimal
            question={question}
            index={current}
            state="current"
            answer={answers[current] ?? { picked: [], other: "" }}
            onAnswer={(answer, changed) =>
              setAnswerAt(current, answer, changed)
            }
          />
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3.5 py-2 max-md:px-3">
          <span className="text-[12px] text-muted-foreground max-md:hidden">
            {t("chat.ask.hint")}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2.5 text-[12px] text-muted-foreground hover:text-foreground"
              onClick={handleMinimalSkip}
            >
              {t("chat.ask.skipAction")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={primaryDisabled}
              className="h-7 gap-1 rounded-md bg-(--focus-accent)/20 px-2.5 text-[12px] font-medium text-(--focus-accent) hover:bg-(--focus-accent)/30 disabled:opacity-40"
              onClick={handleMinimalPrimary}
            >
              {isLast ? (
                <>
                  {t("chat.ask.submitShort")}
                  <CornerDownLeft className="size-3" />
                </>
              ) : (
                t("chat.ask.next")
              )}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Tray className="octop-blur-in box-border w-full max-w-none">
      <TrayCard className="w-full gap-0 py-0 transition-[border-color,background-color,box-shadow] duration-200 ease-(--octop-ease)">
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
