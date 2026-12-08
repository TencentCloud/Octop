import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, ConversationEmptyState } from "@octop/ui";
import { brandMark, useBranding } from "../../../context/branding";
import { useWelcomeQuickCardsLayout } from "../hooks/useWelcomeQuickCardsLayout";
import WelcomeQuickCards, { WelcomeQuickCardProbe } from "./WelcomeQuickCards";

// Animated WebP keeps alpha on Safari; VP9 WebM alpha is unreliable there.
const MASCOT_PEEK = "/octop-mascot-peek.webp";
const MASCOT_TYPE = "/octop-mascot-type.webp";
const MASCOT_IMAGES = [MASCOT_PEEK, MASCOT_TYPE];

function getRandomMascot(current?: string): string {
  if (MASCOT_IMAGES.length <= 1) return MASCOT_IMAGES[0];
  let next = current;
  // Avoid picking the same image twice in a row.
  while (next === current) {
    next = MASCOT_IMAGES[Math.floor(Math.random() * MASCOT_IMAGES.length)];
  }
  return next as string;
}

export interface WelcomeQuickCard {
  title: string;
  description: string;
  prompt: string;
  color: string;
  icon_name?: string | null;
  icon_url?: string | null;
  expertName?: string;
}

interface WelcomeScreenProps {
  onPromptClick: (text: string, options?: { prefill?: boolean }) => void;
  agentName?: string | null;
  welcomeSuffix?: string | null;
  quickCards: WelcomeQuickCard[];
  hideMascot?: boolean;
  isTeam?: boolean;
}

export default function WelcomeScreen({
  onPromptClick,
  agentName,
  welcomeSuffix,
  quickCards,
  hideMascot = false,
  isTeam = false,
}: WelcomeScreenProps) {
  const { t } = useTranslation();
  const customMark = brandMark(useBranding());
  const [mascotSrc, setMascotSrc] = useState(MASCOT_PEEK);
  const {
    welcomeRef,
    headingRef,
    sectionTitleRef,
    probeRef,
    expanded,
    setExpanded,
    cards,
    showToggle,
    autoHideMascot,
  } = useWelcomeQuickCardsLayout(quickCards);

  const handleMascotClick = () => {
    setMascotSrc((prev) => getRandomMascot(prev));
  };

  const showMascot = !hideMascot && !autoHideMascot;

  return (
    <div
      className="relative z-[2] flex flex-1 min-h-0 flex-col items-center justify-center overflow-x-hidden overflow-y-auto px-0 py-6"
      ref={welcomeRef}
    >
      <ConversationEmptyState className="flex w-full max-w-[960px] flex-col items-center gap-3 px-[var(--chat-column-pad-x,24px)] py-0 max-md:gap-2.5 max-md:px-3 min-[1200px]:gap-4 min-[1600px]:gap-5">
        <div
          className="octop-blur-in flex flex-col items-center gap-1.5 text-center"
          ref={headingRef}
        >
          {showMascot && customMark && (
            <img
              className="mb-2 h-24 w-auto cursor-default object-contain select-none"
              src={customMark}
              alt=""
              draggable={false}
            />
          )}
          {showMascot && !customMark && (
            <img
              className="-mb-3 h-auto w-[132px] cursor-pointer bg-transparent object-contain [aspect-ratio:352/320] transition-transform duration-150 hover:scale-[1.04] hover:-translate-y-0.5 active:scale-[0.94] focus-visible:rounded-xl focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-4 max-md:-mb-2.5 max-md:w-[110px] min-[1200px]:-mb-4 min-[1200px]:w-[172px]"
              src={mascotSrc}
              alt=""
              draggable={false}
              onClick={handleMascotClick}
              role="button"
              tabIndex={0}
              title={t("chatWelcome.mascotSwitchHint")}
              aria-label="Octop mascot"
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleMascotClick();
                }
              }}
            />
          )}
          <h1 className="m-0 text-center text-2xl leading-tight font-semibold tracking-tight text-foreground max-md:text-xl min-[1200px]:text-[26px] min-[1600px]:text-3xl">
            {isTeam
              ? t("chatWelcome.teamHeading", {
                  name: agentName?.trim() || t("chatWelcome.teamNameFallback"),
                })
              : t("chatWelcome.greeting")}
          </h1>
          <p className="m-0 max-w-xl text-center text-sm leading-relaxed font-normal break-words [overflow-wrap:break-word] text-muted-foreground">
            {isTeam ? (
              <span className="font-[inherit] text-muted-foreground">
                {welcomeSuffix ?? t("chatWelcome.descriptionWithTeamSuffix")}
              </span>
            ) : agentName ? (
              <>
                <span className="mr-[0.35em] inline-flex flex-wrap items-center justify-center gap-1.5">
                  <Badge
                    variant="secondary"
                    className="mr-0 inline-block rounded-[6px] border border-border bg-secondary px-2 py-[1px] font-[inherit] text-[13px] font-medium not-italic tracking-normal text-foreground"
                  >
                    @{agentName}
                  </Badge>
                </span>
                <span className="font-[inherit] text-muted-foreground">
                  {welcomeSuffix ?? t("chatWelcome.descriptionWithAgentSuffix")}
                </span>
              </>
            ) : (
              t("chatWelcome.description")
            )}
          </p>
        </div>

        {quickCards.length > 0 && (
          <WelcomeQuickCards
            cards={cards}
            showToggle={showToggle}
            expanded={expanded}
            onToggle={() => setExpanded((prev) => !prev)}
            onPromptClick={onPromptClick}
            sectionTitleRef={sectionTitleRef}
          />
        )}
      </ConversationEmptyState>

      {quickCards.length > 0 && <WelcomeQuickCardProbe probeRef={probeRef} />}
    </div>
  );
}
