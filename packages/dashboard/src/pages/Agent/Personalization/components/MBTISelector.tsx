import { useState, useEffect, useCallback } from "react";
import { Spin, Modal } from "@/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { FlaskConical, Sparkles, Check } from "lucide-react";
import { cn } from "@octop/ui";
import api from "../../../../api";
import type { MBTIType } from "../../../../api/types";
import { useAgent } from "../../../../context/AgentContext";
import MBTITest from "./MBTITest";
import "../personalization.css";

const DIM_LABEL_BASE_CLASS =
  "min-w-[14px] shrink-0 text-center text-[11px] font-semibold whitespace-nowrap text-muted-foreground transition-colors duration-150";
const DETAIL_SECTION_TITLE_CLASS =
  "mt-0 mr-0 mb-2 ml-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase";
const TEST_BUTTON_CLASS =
  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-primary px-5 py-2 text-[13px] font-semibold whitespace-nowrap text-white transition-[opacity,transform] duration-150 hover:opacity-[0.88] active:scale-[0.97] max-md:px-4 max-md:py-[7px] max-md:text-[13px]";
const TYPE_CARD_BASE_CLASS =
  "group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border-[1.5px] border-border bg-background shadow-xs transition-[box-shadow,transform,border-color,background-color] duration-[250ms] hover:-translate-y-[3px] hover:shadow-[0_8px_32px_rgba(0,0,0,0.12)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-md:hover:translate-y-0";

/* ------------------------------------------------------------------ */
/*  Dimension bar — horizontal axis visualisation                     */
/* ------------------------------------------------------------------ */

function DimensionBar({
  leftLabel,
  rightLabel,
  pole,
  pct,
  color,
}: {
  leftLabel: string;
  rightLabel: string;
  pole: string;
  pct: number;
  color: string;
}) {
  const isLeft = leftLabel.includes(pole);
  const position = isLeft ? 100 - pct : pct;

  return (
    <div className="mb-1.5 flex items-center gap-1.5">
      <span
        className={cn(
          DIM_LABEL_BASE_CLASS,
          isLeft && "text-foreground",
        )}
      >
        {leftLabel}
      </span>
      <div className="relative h-1.5 flex-1 rounded-[3px] bg-muted">
        <div
          className="absolute top-0 h-full rounded-[3px] opacity-30"
          style={{
            left: position < 50 ? `${position}%` : "50%",
            width: `${Math.abs(position - 50)}%`,
            background: color,
          }}
        />
        <div
          className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_1px_3px_rgba(0,0,0,0.2)]"
          style={{ left: `${position}%`, background: color }}
        />
      </div>
      <span
        className={cn(
          DIM_LABEL_BASE_CLASS,
          !isLeft && "text-foreground",
        )}
      >
        {rightLabel}
      </span>
      <span className="w-8 shrink-0 text-right text-[11px] font-semibold text-muted-foreground">
        {pct}%
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Right panel detail                                                */
/* ------------------------------------------------------------------ */

function TypeDetail({
  type,
  lang,
  onApply,
  applying,
}: {
  type: MBTIType;
  lang: "zh" | "en";
  onApply: () => void;
  applying: boolean;
}) {
  const { t } = useTranslation();
  const summary = lang === "zh" ? type.summary_zh : type.summary_en;
  const descriptors = lang === "zh" ? type.descriptors_zh : type.descriptors_en;

  const dims =
    lang === "zh"
      ? [
          {
            left: "E",
            right: "I",
            leftLabel: "外向 E",
            rightLabel: "I 内向",
            data: type.dimensions.ei,
          },
          {
            left: "S",
            right: "N",
            leftLabel: "感知 S",
            rightLabel: "N 直觉",
            data: type.dimensions.sn,
          },
          {
            left: "T",
            right: "F",
            leftLabel: "思维 T",
            rightLabel: "F 情感",
            data: type.dimensions.tf,
          },
          {
            left: "J",
            right: "P",
            leftLabel: "判断 J",
            rightLabel: "P 感知",
            data: type.dimensions.jp,
          },
        ]
      : [
          {
            left: "E",
            right: "I",
            leftLabel: "E",
            rightLabel: "I",
            data: type.dimensions.ei,
          },
          {
            left: "S",
            right: "N",
            leftLabel: "S",
            rightLabel: "N",
            data: type.dimensions.sn,
          },
          {
            left: "T",
            right: "F",
            leftLabel: "T",
            rightLabel: "F",
            data: type.dimensions.tf,
          },
          {
            left: "J",
            right: "P",
            leftLabel: "J",
            rightLabel: "P",
            data: type.dimensions.jp,
          },
        ];

  const behaviorKeys = [
    "answer_style",
    "casual_chat",
    "conflict",
    "creativity",
    "emotion",
    "planning",
  ] as const;
  const behaviorLabels: Record<string, string> =
    lang === "zh"
      ? {
          answer_style: "💬 回答风格",
          casual_chat: "☕ 闲聊画风",
          conflict: "⚡ 冲突应对",
          creativity: "💡 创造力",
          emotion: "🫶 情感回应",
          planning: "📋 规划方式",
        }
      : {
          answer_style: "Answer style",
          casual_chat: "Casual chat",
          conflict: "Conflict",
          creativity: "Creativity",
          emotion: "Emotion",
          planning: "Planning",
        };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Scrollable body */}
      <div className="mbti-thin-scroll flex-1 overflow-y-auto px-5 py-4">
        {/* Summary */}
        <p className="mt-0 mr-0 mb-2.5 ml-0 text-[13px] leading-[1.7] text-muted-foreground">
          {summary}
        </p>
        <div className="mb-4 flex flex-wrap gap-1.5">
          {descriptors.split(/[、,]/).map((d) => (
            <span
              key={d.trim()}
              className="inline-block rounded-[20px] border border-[color-mix(in_srgb,var(--tag-color,#888)_20%,transparent)] bg-[color-mix(in_srgb,var(--tag-color,#888)_10%,transparent)] px-2.5 py-[3px] text-[11px] font-medium text-[var(--tag-color,var(--muted-foreground))]"
              style={{ "--tag-color": type.color } as React.CSSProperties}
            >
              {d.trim()}
            </span>
          ))}
        </div>

        {/* Dimensions */}
        <div className="mb-3.5 last:mb-0">
          <h4 className={DETAIL_SECTION_TITLE_CLASS}>
            {t("personalization.mbti.dimensions")}
          </h4>
          {dims.map((d) => (
            <DimensionBar
              key={d.left}
              leftLabel={d.leftLabel}
              rightLabel={d.rightLabel}
              pole={d.data[0]}
              pct={d.data[1]}
              color={type.color}
            />
          ))}
        </div>

        {/* Behavior */}
        <div className="mb-3.5 last:mb-0">
          <h4 className={DETAIL_SECTION_TITLE_CLASS}>
            {t("personalization.mbti.behavior")}
          </h4>
          <div className="flex flex-col gap-2">
            {behaviorKeys.map((key) => {
              const zhKey = `${key}_zh` as keyof typeof type.behavior;
              const value =
                lang === "zh" && type.behavior[zhKey]
                  ? type.behavior[zhKey]
                  : type.behavior[key];
              return (
                <div key={key} className="text-xs leading-[1.5]">
                  <span className="mr-1 font-semibold text-muted-foreground after:content-['\0020']">
                    {behaviorLabels[key]}
                  </span>
                  <span className="text-muted-foreground">
                    {value}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Sticky apply button */}
      <div className="shrink-0 border-t border-border px-5 pt-3 pb-4">
        <button
          className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border-0 bg-[var(--btn-color,var(--primary))] py-2.5 text-sm font-semibold text-white transition-[opacity,transform] duration-150 hover:not-disabled:opacity-[0.88] active:not-disabled:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          style={{ "--btn-color": type.color } as React.CSSProperties}
          onClick={onApply}
          disabled={applying}
        >
          {applying ? (
            <>{t("personalization.mbti.applying")}</>
          ) : (
            <>
              <Sparkles size={15} /> {t("personalization.mbti.applyType")}
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main component                                                    */
/* ------------------------------------------------------------------ */

export default function MBTISelector({
  showHeader = true,
  showTestAction = false,
  testOpen: testOpenProp,
  onTestOpenChange,
  onApplied,
  agentId,
}: {
  showHeader?: boolean;
  /** When showHeader is false, still show the take-test button row. */
  showTestAction?: boolean;
  testOpen?: boolean;
  onTestOpenChange?: (open: boolean) => void;
  /** When provided, called after a successful apply instead of navigating to chat. */
  onApplied?: () => void;
  /** Target agent for MBTI apply/read; falls back to the global active agent. */
  agentId?: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = (i18n.language === "zh" ? "zh" : "en") as "zh" | "en";
  const navigate = useNavigate();
  const { refresh: refreshAgents, activeAgentId } = useAgent();
  const targetAgentId = agentId ?? activeAgentId ?? undefined;

  const [types, setTypes] = useState<MBTIType[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedType, setSelectedType] = useState<MBTIType | null>(null);
  const [currentCode, setCurrentCode] = useState<string>("");
  const [applying, setApplying] = useState(false);
  const [testOpenInternal, setTestOpenInternal] = useState(false);

  const testOpen = testOpenProp ?? testOpenInternal;
  const setTestOpen = onTestOpenChange ?? setTestOpenInternal;

  useEffect(() => {
    if (!targetAgentId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([api.listMBTITypes(), api.getCurrentMBTI(targetAgentId)])
      .then(([allTypes, current]) => {
        setTypes(allTypes);
        if (current.configured && current.code) {
          setCurrentCode(current.code);
          // Don't auto-select on page load — wait for user click
        } else {
          setCurrentCode("");
        }
      })
      .catch(() => message.error(t("personalization.mbti.loadFailed")))
      .finally(() => setLoading(false));
  }, [t, targetAgentId]);

  const handleCardClick = useCallback((type: MBTIType) => {
    setSelectedType(type);
  }, []);

  const handleApply = useCallback(async () => {
    if (!selectedType || !targetAgentId) return;
    setApplying(true);
    try {
      await api.applyMBTIType(selectedType.code, lang, targetAgentId);
      void refreshAgents({ silent: true, force: true });
      if (onApplied) {
        setCurrentCode(selectedType.code);
        setSelectedType(null);
        onApplied();
      } else {
        const name =
          lang === "zh" ? selectedType.name_zh : selectedType.name_en;
        const pendingMsg =
          lang === "zh"
            ? `我刚刚把你的 MBTI 人格设定为了 ${selectedType.code}（${name}），快用你的新性格跟我打个招呼吧！`
            : `I just set your MBTI personality to ${selectedType.code} (${name}). Say hi with your new character!`;
        localStorage.setItem("octop.pendingChatMessage", pendingMsg);
        navigate("/chat");
        setTimeout(
          () =>
            window.dispatchEvent(new CustomEvent("octop:pending-chat-message")),
          100,
        );
      }
    } catch {
      message.error(t("personalization.mbti.applyFailed"));
    } finally {
      setApplying(false);
    }
  }, [
    selectedType,
    lang,
    t,
    navigate,
    onApplied,
    refreshAgents,
    targetAgentId,
  ]);

  const handleTestComplete = useCallback(
    (code: string) => {
      setTestOpen(false);
      const matched = types.find((t) => t.code === code);
      if (matched) setSelectedType(matched);
    },
    [types, setTestOpen],
  );

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center p-20">
        <Spin />
      </div>
    );
  }

  const groups = [
    { key: "analysts", codes: ["INTJ", "INTP", "ENTJ", "ENTP"] },
    { key: "diplomats", codes: ["INFJ", "INFP", "ENFJ", "ENFP"] },
    { key: "sentinels", codes: ["ISTJ", "ISFJ", "ESTJ", "ESFJ"] },
    { key: "explorers", codes: ["ISTP", "ISFP", "ESTP", "ESFP"] },
  ];
  const typeMap = new Map(types.map((t) => [t.code, t]));
  const currentType = currentCode ? typeMap.get(currentCode) : undefined;
  const currentLabel = currentType
    ? `${currentType.code} ${
        lang === "zh" ? currentType.name_zh : currentType.name_en
      }`
    : // Fall back to the bare code so a selection never renders as empty quotes (#973).
      currentCode;

  return (
    <div className="flex h-full flex-col">
      {showHeader && (
        <div className="mb-5 flex shrink-0 items-start justify-between gap-4 max-md:mb-3.5 max-md:flex-col max-md:gap-2.5">
          <div>
            <h1 className="mt-0 mr-0 mb-1 ml-0 text-[22px] font-bold tracking-[-0.02em] text-foreground max-md:text-[19px]">
              {t("personalization.mbti.title")}
            </h1>
            <p className="m-0 text-[13px] leading-[1.6] text-muted-foreground">
              {t("personalization.mbti.subtitle")}
            </p>
          </div>
          <button
            className={TEST_BUTTON_CLASS}
            onClick={() => setTestOpen(true)}
          >
            <FlaskConical size={14} />
            {t("personalization.mbti.takeTest")}
          </button>
        </div>
      )}

      <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
        <span className="min-w-0 text-[13px] leading-[1.4] text-muted-foreground">
          {currentCode
            ? t("personalization.mbti.listSummary", {
                total: types.length,
                selected: currentLabel,
                defaultValue:
                  "当前有（{{total}}）个人格，已选中「{{selected}}」",
              })
            : t("personalization.mbti.listSummaryUnset", {
                total: types.length,
                defaultValue: "当前有（{{total}}）个人格，尚未选择人格",
              })}
        </span>
        {!showHeader && showTestAction && (
          <button
            className={TEST_BUTTON_CLASS}
            onClick={() => setTestOpen(true)}
          >
            <FlaskConical size={14} />
            {t("personalization.mbti.takeTest")}
          </button>
        )}
      </div>

      {/* Cards only — no detail panel */}
      <div className="mbti-thin-scroll min-w-0 flex-1 overflow-y-auto pr-3 max-md:pr-0">
        {groups.map((group) => (
          <div key={group.key} className="mb-6 last:mb-0">
            <div className="mb-3 text-[15px] font-bold tracking-[-0.01em] text-foreground">
              {t(`personalization.mbti.group.${group.key}`)}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-x-3 gap-y-4 max-md:grid-cols-1 max-md:gap-3">
              {group.codes.map((code) => {
                const type = typeMap.get(code);
                if (!type) return null;
                const name = lang === "zh" ? type.name_zh : type.name_en;
                const summary =
                  lang === "zh" ? type.summary_zh : type.summary_en;
                const isSelected = selectedType?.code === code;
                const isCurrent = currentCode === code;
                const dimAxes =
                  lang === "zh"
                    ? [
                        {
                          leftLabel: "外向 E",
                          rightLabel: "I 内向",
                          data: type.dimensions.ei,
                        },
                        {
                          leftLabel: "感知 S",
                          rightLabel: "N 直觉",
                          data: type.dimensions.sn,
                        },
                        {
                          leftLabel: "思维 T",
                          rightLabel: "F 情感",
                          data: type.dimensions.tf,
                        },
                        {
                          leftLabel: "判断 J",
                          rightLabel: "P 感知",
                          data: type.dimensions.jp,
                        },
                      ]
                    : [
                        {
                          leftLabel: "E",
                          rightLabel: "I",
                          data: type.dimensions.ei,
                        },
                        {
                          leftLabel: "S",
                          rightLabel: "N",
                          data: type.dimensions.sn,
                        },
                        {
                          leftLabel: "T",
                          rightLabel: "F",
                          data: type.dimensions.tf,
                        },
                        {
                          leftLabel: "J",
                          rightLabel: "P",
                          data: type.dimensions.jp,
                        },
                      ];
                return (
                  <div
                    key={code}
                    className={cn(
                      TYPE_CARD_BASE_CLASS,
                      isCurrent &&
                        "border-[color-mix(in_srgb,var(--card-color,var(--primary))_60%,transparent)] bg-[color-mix(in_srgb,var(--card-color,var(--primary))_5%,var(--background))] shadow-[inset_0_0_0_1px_var(--card-color,var(--primary)),0 1px 2px rgba(0,0,0,0.04)]",
                      isSelected &&
                        "border-[var(--card-color,var(--primary))] bg-[color-mix(in_srgb,var(--card-color,var(--primary))_3%,var(--background))] shadow-[0_0_0_2px_var(--background),0_0_0_3px_var(--card-color,var(--primary)),0 1px 2px rgba(0,0,0,0.04)]",
                    )}
                    style={
                      { "--card-color": type.color } as React.CSSProperties
                    }
                    onClick={() => handleCardClick(type)}
                    role="button"
                    tabIndex={0}
                  >
                    <div
                      className={cn(
                        "h-1 w-full shrink-0",
                        isCurrent && "mbti-accent-pulse",
                      )}
                      style={{
                        background:
                          isSelected || isCurrent
                            ? type.color
                            : `${type.color}88`,
                      }}
                    />
                    <div className="flex flex-1 flex-col gap-3 px-[18px] pt-[18px] pb-4 max-md:gap-2.5 max-md:px-3.5 max-md:pt-3.5 max-md:pb-3">
                      <div className="flex items-center gap-3.5">
                        <img
                          className="size-12 shrink-0 rounded-md object-cover transition-transform duration-[250ms] group-hover:scale-[1.06]"
                          src={`/assets/mbti/${code}.svg`}
                          alt={code}
                          style={{ background: `${type.color}14` }}
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                          <div className="flex flex-wrap items-center gap-1.5 text-base leading-[1.25] font-bold tracking-[-0.02em] text-foreground">
                            <span style={{ color: type.color }}>
                              {type.code}
                            </span>{" "}
                            {name}
                            {isCurrent && (
                              <span
                                className="inline-flex w-fit items-center gap-1 rounded-[20px] bg-[color-mix(in_srgb,var(--badge-color,#52c41a)_12%,transparent)] px-2 py-0.5 text-[11px] leading-[1.6] font-semibold text-[var(--badge-color,#52c41a)]"
                                style={
                                  {
                                    "--badge-color": type.color,
                                  } as React.CSSProperties
                                }
                              >
                                <Check size={11} />{" "}
                                {lang === "zh" ? "当前" : "Active"}
                              </span>
                            )}
                          </div>
                          {lang === "zh" && type.nickname_zh && (
                            <div className="text-xs leading-[1.3] text-muted-foreground">
                              {type.nickname_zh}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="line-clamp-2 text-[13px] leading-[1.65] text-muted-foreground">
                        {summary}
                      </div>
                      <div className="flex flex-col gap-1 border-t border-border pt-2">
                        {dimAxes.map((axis) => (
                          <DimensionBar
                            key={axis.leftLabel}
                            leftLabel={axis.leftLabel}
                            rightLabel={axis.rightLabel}
                            pole={axis.data[0]}
                            pct={axis.data[1]}
                            color={type.color}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Modal for detail view */}
      <Modal
        open={!!selectedType}
        onCancel={() => setSelectedType(null)}
        width={560}
        destroyOnHidden
        footer={null}
        closable
        style={
          {
            maxWidth: "calc(100vw - 24px)",
            "--modal-color": selectedType?.color || "#000",
          } as React.CSSProperties
        }
      >
        {selectedType && (
          <>
            <div
              className="relative flex shrink-0 items-center px-4 py-5 text-white"
              style={{ background: selectedType.color }}
            >
              <div className="flex items-center gap-3">
                <img
                  className="size-[68px] shrink-0 rounded-full border-[3px] border-white/30 bg-white/15 object-cover"
                  src={`/assets/mbti/${selectedType.code}.svg`}
                  alt={selectedType.code}
                />
                <div>
                  <div className="text-[26px] leading-[1.2] font-bold tracking-[0.04em]">
                    {selectedType.code}
                  </div>
                  <div className="mt-0.5 text-sm opacity-85">
                    {lang === "zh"
                      ? selectedType.name_zh
                      : selectedType.name_en}
                    {lang === "zh" && selectedType.nickname_zh && (
                      <span style={{ opacity: 0.75, marginLeft: 6 }}>
                        「{selectedType.nickname_zh}」
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="mbti-thin-scroll max-h-[60vh] overflow-y-auto">
              <TypeDetail
                type={selectedType}
                lang={lang}
                onApply={handleApply}
                applying={applying}
              />
            </div>
          </>
        )}
      </Modal>

      {/* Test modal */}
      <MBTITest
        open={testOpen}
        onClose={() => setTestOpen(false)}
        onComplete={handleTestComplete}
        agentId={targetAgentId}
      />
    </div>
  );
}
