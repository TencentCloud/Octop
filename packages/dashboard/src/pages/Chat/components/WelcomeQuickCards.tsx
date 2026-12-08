import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { Button, cn, Suggestion, Suggestions } from "@octop/ui";
import { ExpertIcon } from "../../Experts/components/iconForName";
import { pastelIconBackground } from "../../../utils/pastelIconBackground";
import { expertMentionToken, withExpertMention } from "../utils/expertMention";
import type { WelcomeQuickCard } from "./WelcomeScreen";

const QUICK_CARD_CLASS =
  "octop-rise flex flex-row items-center gap-3 rounded-[14px] border border-border bg-card px-4 py-3 text-left shadow-[var(--shadow-surface)] cursor-pointer transition-[transform,border-color,background-color,box-shadow] duration-200 ease-[var(--octop-ease)] hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-card hover:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.08)] active:scale-[0.985]";
const QUICK_CARD_ICON_CLASS =
  "flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted p-1.5 [&_svg]:size-full";
const QUICK_CARD_BODY_CLASS = "flex flex-1 min-w-0 flex-col gap-0.5";
const QUICK_CARD_TITLE_CLASS =
  "overflow-hidden text-ellipsis whitespace-nowrap text-sm leading-snug font-semibold text-foreground";
const QUICK_CARD_DESC_CLASS =
  "line-clamp-1 overflow-hidden text-ellipsis text-xs leading-normal text-muted-foreground";

interface WelcomeQuickCardsProps {
  cards: WelcomeQuickCard[];
  showToggle: boolean;
  expanded: boolean;
  onToggle: () => void;
  onPromptClick: (text: string, options?: { prefill?: boolean }) => void;
  sectionTitleRef: React.Ref<HTMLSpanElement>;
}

export default function WelcomeQuickCards({
  cards,
  showToggle,
  expanded,
  onToggle,
  onPromptClick,
  sectionTitleRef,
}: WelcomeQuickCardsProps) {
  const { t } = useTranslation();

  if (cards.length === 0) return null;

  return (
    <div className="mt-7 flex w-full flex-col gap-2.5 max-md:mt-3.5">
      <span
        className="text-xs font-medium tracking-normal text-muted-foreground"
        ref={sectionTitleRef}
      >
        {t("chatWelcome.promptSectionTitle")}
      </span>
      <Suggestions className="grid w-full grid-cols-2 gap-3 max-[479px]:grid-cols-1 min-[1200px]:grid-cols-3">
        {cards.map((card, i) => {
          const mention = card.expertName
            ? expertMentionToken(card.expertName)
            : "";
          return (
            <Suggestion
              key={`${card.expertName ?? ""}-${card.title}-${i}`}
              type="button"
              variant="outline"
              className={cn(
                QUICK_CARD_CLASS,
                "h-auto justify-start whitespace-normal",
              )}
              style={{ "--i": i } as React.CSSProperties}
              onClick={() =>
                onPromptClick(
                  card.expertName
                    ? withExpertMention(card.prompt, card.expertName)
                    : card.prompt,
                  { prefill: Boolean(card.expertName) },
                )
              }
            >
              <div
                className={QUICK_CARD_ICON_CLASS}
                style={{
                  background: pastelIconBackground(card.color, i),
                  color: "rgba(15,23,42,0.55)",
                }}
              >
                <ExpertIcon
                  iconUrl={card.icon_url}
                  iconName={card.icon_name}
                  size={18}
                />
              </div>
              <div className={QUICK_CARD_BODY_CLASS}>
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className={QUICK_CARD_TITLE_CLASS}>{card.title}</span>
                  {mention ? (
                    <span className="shrink-0 whitespace-nowrap text-xs leading-tight font-semibold text-primary">
                      {mention}
                    </span>
                  ) : null}
                </span>
                <span className={QUICK_CARD_DESC_CLASS}>
                  {card.description}
                </span>
              </div>
            </Suggestion>
          );
        })}
      </Suggestions>
      {showToggle && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={
            expanded ? t("chatWelcome.showLess") : t("chatWelcome.showMore")
          }
          className="mt-1 size-8 self-center text-muted-foreground hover:text-foreground"
          onClick={onToggle}
        >
          <ChevronDown
            className={cn(
              "size-5 transition-transform duration-200",
              expanded && "rotate-180",
            )}
          />
        </Button>
      )}
    </div>
  );
}

interface WelcomeQuickCardProbeProps {
  probeRef: React.Ref<HTMLDivElement>;
}

export function WelcomeQuickCardProbe({
  probeRef,
}: WelcomeQuickCardProbeProps) {
  return (
    <div
      ref={probeRef}
      aria-hidden
      className={cn(
        QUICK_CARD_CLASS,
        "pointer-events-none invisible absolute top-0 left-[-9999px] w-[calc(50vw-24px)] !animate-none max-[479px]:w-[calc(100vw-24px)]",
      )}
    >
      <div className={QUICK_CARD_ICON_CLASS} />
      <div className={QUICK_CARD_BODY_CLASS}>
        <span className={QUICK_CARD_TITLE_CLASS}>probe</span>
        <span className={QUICK_CARD_DESC_CLASS}>probe</span>
      </div>
    </div>
  );
}
