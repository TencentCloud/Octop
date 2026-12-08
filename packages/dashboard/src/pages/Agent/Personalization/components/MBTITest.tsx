import { useState, useEffect, useCallback } from "react";
import { Modal } from "@/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, AlertTriangle } from "lucide-react";
import { cn } from "@octop/ui";
import api from "../../../../api";
import type { MBTITestQuestion, MBTIType } from "../../../../api/types";

const DISCLAIMER_CLASS =
  "flex items-start gap-1.5 rounded-md border border-[color-mix(in_srgb,#f59e0b_20%,transparent)] bg-[color-mix(in_srgb,#f59e0b_8%,transparent)] px-3.5 py-2.5 text-left text-xs leading-[1.5] text-muted-foreground [&_svg]:mt-px [&_svg]:shrink-0 [&_svg]:text-[#f59e0b]";
const NAV_BTN_CLASS =
  "inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-transparent px-3.5 py-1.5 text-[13px] font-medium text-muted-foreground transition-all duration-150 hover:not-disabled:border-primary hover:not-disabled:text-primary disabled:cursor-not-allowed disabled:opacity-40";
const OPTION_BTN_BASE_CLASS =
  "flex cursor-pointer items-center gap-3 rounded-lg border-[1.5px] border-border bg-background px-[18px] py-3.5 text-left text-sm leading-[1.5] text-foreground transition-all duration-150 hover:border-primary hover:bg-[color-mix(in_srgb,var(--primary)_4%,transparent)]";
const OPTION_BTN_SELECTED_CLASS =
  "border-primary bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]";
const OPTION_LETTER_BASE_CLASS =
  "flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[13px] font-bold";

type Stage = "intro" | "questions" | "result";

interface MBTITestProps {
  open: boolean;
  onClose: () => void;
  onComplete: (code: string) => void;
  agentId?: string;
}

/* ------------------------------------------------------------------ */
/*  Result card (shown at the end)                                    */
/* ------------------------------------------------------------------ */

function ResultCard({
  code,
  profile,
  dimensions,
  lang,
  onApply,
  applying,
}: {
  code: string;
  profile: MBTIType;
  dimensions: {
    ei: [string, number];
    sn: [string, number];
    tf: [string, number];
    jp: [string, number];
  };
  lang: "zh" | "en";
  onApply: () => void;
  applying: boolean;
}) {
  const { t } = useTranslation();
  const name = lang === "zh" ? profile.name_zh : profile.name_en;
  const summary = lang === "zh" ? profile.summary_zh : profile.summary_en;

  const axes = [
    { label: "E/I", data: dimensions.ei },
    { label: "S/N", data: dimensions.sn },
    { label: "T/F", data: dimensions.tf },
    { label: "J/P", data: dimensions.jp },
  ];

  return (
    <div className="flex flex-col">
      <div
        className="flex flex-col items-center gap-1.5 rounded-t-[8px] px-6 pt-8 pb-6 text-white"
        style={{ background: profile.color }}
      >
        <img
          className="size-20 rounded-full border-[3px] border-white/40 bg-white/20 object-cover"
          src={`/assets/mbti/${code}.svg`}
          alt={code}
        />
        <div className="text-[32px] font-bold tracking-[0.04em]">{code}</div>
        <div className="text-base opacity-90">{name}</div>
      </div>
      <p className="m-0 px-6 py-4 text-center text-sm leading-[1.7] text-muted-foreground">
        {summary}
      </p>

      <div className="flex flex-col gap-2 px-6 pt-0 pb-4">
        {axes.map((a) => (
          <div key={a.label} className="flex items-center gap-2">
            <span className="w-8 shrink-0 text-xs font-semibold text-muted-foreground">
              {a.label}
            </span>
            <div className="h-2 flex-1 overflow-hidden rounded-[4px] bg-muted">
              <div
                className="h-full rounded-[4px] transition-[width] duration-[600ms] ease-in-out"
                style={{
                  width: `${a.data[1]}%`,
                  background: profile.color,
                }}
              />
            </div>
            <span className="w-12 shrink-0 text-right text-xs font-semibold text-muted-foreground">
              {a.data[0]} {a.data[1]}%
            </span>
          </div>
        ))}
      </div>

      <div className={DISCLAIMER_CLASS}>
        <AlertTriangle size={14} />
        <span>{t("personalization.mbti.disclaimer")}</span>
      </div>

      <button
        className="mx-6 mt-2 mb-6 cursor-pointer rounded-md border-0 py-2.5 text-[15px] font-semibold text-white transition-opacity duration-150 hover:not-disabled:opacity-[0.88] disabled:cursor-not-allowed disabled:opacity-60"
        style={{ background: profile.color }}
        onClick={onApply}
        disabled={applying}
      >
        {applying
          ? t("personalization.mbti.applying")
          : t("personalization.mbti.applyResult")}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main test component                                               */
/* ------------------------------------------------------------------ */

export default function MBTITest({
  open,
  onClose,
  onComplete,
  agentId,
}: MBTITestProps) {
  const { t, i18n } = useTranslation();
  const lang = (i18n.language === "zh" ? "zh" : "en") as "zh" | "en";
  const navigate = useNavigate();

  const [stage, setStage] = useState<Stage>("intro");
  const [questions, setQuestions] = useState<MBTITestQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{
    code: string;
    profile: MBTIType;
    dimensions: {
      ei: [string, number];
      sn: [string, number];
      tf: [string, number];
      jp: [string, number];
    };
  } | null>(null);
  const [applying, setApplying] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Load questions
  useEffect(() => {
    if (open) {
      api
        .getMBTITestQuestions()
        .then(setQuestions)
        .catch(() => message.error("Failed to load questions"));
    }
  }, [open]);

  // Reset when closing
  useEffect(() => {
    if (!open) {
      setStage("intro");
      setCurrentIdx(0);
      setAnswers({});
      setResult(null);
    }
  }, [open]);

  const handleAnswer = useCallback(
    (choice: "A" | "B") => {
      const q = questions[currentIdx];
      if (!q) return;
      setAnswers((prev) => ({ ...prev, [String(q.id)]: choice }));

      // Auto-advance
      if (currentIdx < questions.length - 1) {
        setTimeout(() => setCurrentIdx((i) => i + 1), 200);
      }
    },
    [currentIdx, questions],
  );

  const handleSubmit = useCallback(async () => {
    setSubmitting(true);
    try {
      const res = await api.submitMBTITest(answers, false, lang);
      setResult({
        code: res.code,
        profile: res.profile,
        dimensions: res.dimensions,
      });
      setStage("result");
    } catch {
      message.error(t("personalization.mbti.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  }, [answers, lang, t]);

  const handleApply = useCallback(async () => {
    if (!result || !agentId) return;
    setApplying(true);
    try {
      await api.applyMBTIType(result.code, lang, agentId);
      const name =
        lang === "zh" ? result.profile.name_zh : result.profile.name_en;
      const pendingMsg =
        lang === "zh"
          ? `我刚刚把你的 MBTI 人格设定为了 ${result.code}（${name}），快用你的新性格跟我打个招呼吧！`
          : `I just set your MBTI personality to ${result.code} (${name}). Say hi with your new character!`;
      localStorage.setItem("octop.pendingChatMessage", pendingMsg);
      onComplete(result.code);
      navigate("/chat");
      setTimeout(
        () =>
          window.dispatchEvent(new CustomEvent("octop:pending-chat-message")),
        100,
      );
    } catch {
      message.error(t("personalization.mbti.applyFailed"));
    } finally {
      setApplying(false);
    }
  }, [result, lang, t, onComplete, navigate, agentId]);

  const answeredCount = Object.keys(answers).length;
  const allAnswered =
    answeredCount === questions.length && questions.length > 0;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={560}
      style={{ maxWidth: "calc(100vw - 24px)" }}
      styles={{ body: { padding: 0, minHeight: 400 } }}
      destroyOnHidden
      closable={stage !== "questions"}
    >
      {stage === "intro" && (
        <div className="flex flex-col items-center gap-3 px-8 py-12 text-center">
          <div className="mb-1 text-5xl">🧠</div>
          <h2 className="m-0 text-[22px] font-bold text-foreground">
            {t("personalization.mbti.testTitle")}
          </h2>
          <p className="m-0 max-w-[400px] text-sm leading-[1.7] text-muted-foreground">
            {t("personalization.mbti.testIntro")}
          </p>
          <div className={DISCLAIMER_CLASS}>
            <AlertTriangle size={14} />
            <span>{t("personalization.mbti.disclaimer")}</span>
          </div>
          <button
            className="mt-2 cursor-pointer rounded-md border-0 bg-primary px-9 py-2.5 text-[15px] font-semibold text-white transition-opacity duration-150 hover:not-disabled:opacity-[0.88] disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => setStage("questions")}
            disabled={questions.length === 0}
          >
            {t("personalization.mbti.startTest")}
          </button>
        </div>
      )}

      {stage === "questions" && questions.length > 0 && (
        <div className="flex min-h-[400px] flex-col">
          {/* Progress bar */}
          <div className="h-1 bg-muted">
            <div
              className="h-full rounded-r-[2px] bg-primary transition-[width] duration-300 ease-in-out"
              style={{ width: `${(answeredCount / questions.length) * 100}%` }}
            />
          </div>

          <div className="pt-2 text-center text-xs font-semibold text-muted-foreground">
            {answeredCount} / {questions.length}
          </div>

          {/* Answer sheet — clickable dot grid */}
          <div className="flex flex-wrap justify-center gap-1.5 px-6 pt-2 pb-1 max-md:gap-[5px] max-md:px-4 max-md:pt-2 max-md:pb-1">
            {questions.map((q, idx) => {
              const answered = !!answers[String(q.id)];
              const isCurrent = idx === currentIdx;
              return (
                <button
                  key={q.id}
                  className={cn(
                    "flex size-7 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-border bg-background p-0 text-[10px] font-semibold text-muted-foreground transition-all duration-150 hover:border-primary hover:text-primary max-md:size-6 max-md:text-[10px]",
                    answered &&
                      "border-primary bg-primary text-white hover:text-white",
                    isCurrent &&
                      "border-primary shadow-[0_0_0_2px_color-mix(in_srgb,var(--primary)_25%,transparent)]",
                  )}
                  onClick={() => setCurrentIdx(idx)}
                  title={`${idx + 1}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          {/* Question */}
          {(() => {
            const q = questions[currentIdx];
            const questionText = lang === "zh" ? q.question_zh : q.question_en;
            const optionA = lang === "zh" ? q.option_a_zh : q.option_a_en;
            const optionB = lang === "zh" ? q.option_b_zh : q.option_b_en;
            const currentAnswer = answers[String(q.id)];

            return (
              <div className="flex flex-1 flex-col items-center justify-center px-8 py-6">
                <h3 className="mt-0 mr-0 mb-6 ml-0 text-center text-[17px] leading-[1.6] font-semibold text-foreground">
                  {questionText}
                </h3>

                <div className="flex w-full max-w-[440px] flex-col gap-3">
                  <button
                    className={cn(
                      OPTION_BTN_BASE_CLASS,
                      currentAnswer === "A" && OPTION_BTN_SELECTED_CLASS,
                    )}
                    onClick={() => handleAnswer("A")}
                  >
                    <span
                      className={cn(
                        OPTION_LETTER_BASE_CLASS,
                        currentAnswer === "A" &&
                          "bg-primary text-white",
                      )}
                    >
                      A
                    </span>
                    <span>{optionA}</span>
                  </button>
                  <button
                    className={cn(
                      OPTION_BTN_BASE_CLASS,
                      currentAnswer === "B" && OPTION_BTN_SELECTED_CLASS,
                    )}
                    onClick={() => handleAnswer("B")}
                  >
                    <span
                      className={cn(
                        OPTION_LETTER_BASE_CLASS,
                        currentAnswer === "B" &&
                          "bg-primary text-white",
                      )}
                    >
                      B
                    </span>
                    <span>{optionB}</span>
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Navigation */}
          <div className="flex items-center justify-between px-8 pt-4 pb-6">
            <button
              className={NAV_BTN_CLASS}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              disabled={currentIdx === 0}
            >
              <ChevronLeft size={16} />
              {t("personalization.mbti.prev")}
            </button>

            <button
              className="cursor-pointer rounded-md border-0 bg-primary px-6 py-2 text-sm font-semibold text-white transition-opacity duration-150 hover:not-disabled:opacity-[0.88] disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => {
                if (!allAnswered) {
                  const remaining = questions.length - answeredCount;
                  message.warning(
                    lang === "zh"
                      ? `还有 ${remaining} 题没答完哦，去答题卡看看哪些漏了~`
                      : `${remaining} question${
                          remaining > 1 ? "s" : ""
                        } remaining. Check the answer sheet above!`,
                  );
                  // Jump to first unanswered
                  const firstUnanswered = questions.findIndex(
                    (q) => !answers[String(q.id)],
                  );
                  if (firstUnanswered >= 0) setCurrentIdx(firstUnanswered);
                  return;
                }
                handleSubmit();
              }}
              disabled={submitting}
            >
              {submitting
                ? t("personalization.mbti.submitting")
                : allAnswered
                ? t("personalization.mbti.viewResult")
                : `${t("personalization.mbti.submit")} (${answeredCount}/${
                    questions.length
                  })`}
            </button>

            <button
              className={NAV_BTN_CLASS}
              onClick={() =>
                setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))
              }
              disabled={currentIdx === questions.length - 1}
            >
              {t("personalization.mbti.next")}
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      {stage === "result" && result && (
        <ResultCard
          code={result.code}
          profile={result.profile}
          dimensions={result.dimensions}
          lang={lang}
          onApply={handleApply}
          applying={applying}
        />
      )}
    </Modal>
  );
}
