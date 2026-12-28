import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@octop/ui";
import { ExpertIcon } from "../../components/iconForName";
import type { WelcomeQuickCard } from "../../pages/Chat/components/WelcomeScreen";
import { withExpertMention } from "../../pages/Chat/utils/expertMention";

interface ProjectWelcomeStageProps {
  workspaceTitle?: string | null;
  agentName?: string | null;
  welcomeSuffix?: string | null;
  isTeam?: boolean;
  quickCards: WelcomeQuickCard[];
  onPromptClick: (text: string, options?: { prefill?: boolean }) => void;
  composer: ReactNode;
}

export function ProjectWelcomeStage({
  workspaceTitle,
  agentName,
  welcomeSuffix,
  isTeam = false,
  quickCards,
  onPromptClick,
  composer,
}: ProjectWelcomeStageProps) {
  const { t } = useTranslation();
  const visibleCards = quickCards.slice(0, 4);
  const heading = isTeam
    ? t("chatWelcome.teamHeading", {
        name: agentName?.trim() || t("chatWelcome.teamNameFallback"),
      })
    : workspaceTitle?.trim() ||
      t("project.welcome.heading", "有什么需要处理？");
  const showSubtitle = isTeam || Boolean(agentName);

  return (
    <div
      data-testid="project-welcome-stage"
      className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-10 sm:px-6"
    >
      <div className="flex w-full max-w-190 flex-col items-center">
        <h1 className="m-0 text-center text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-[28px]">
          {heading}
        </h1>

        {showSubtitle && (
          <p className="mt-2 mb-0 max-w-lg text-center text-sm text-muted-foreground">
            {isTeam ? (
              (welcomeSuffix ?? t("chatWelcome.descriptionWithTeamSuffix"))
            ) : (
              <>
                <Badge
                  variant="secondary"
                  className={
                    welcomeSuffix
                      ? "mr-1.5 inline-block rounded-md border border-border bg-secondary px-1.5 py-px text-xs font-medium text-foreground"
                      : "inline-block rounded-md border border-border bg-secondary px-1.5 py-px text-xs font-medium text-foreground"
                  }
                >
                  @{agentName}
                </Badge>
                {welcomeSuffix ? <span>{welcomeSuffix}</span> : null}
              </>
            )}
          </p>
        )}

        <div className="mt-6 w-full [&_.chat-input]:bg-transparent [&_.chat-input]:px-0 [&_.chat-input]:pt-0 [&_.chat-input]:pb-0">
          {composer}
        </div>

        {visibleCards.length > 0 && (
          <div className="mt-3 flex w-full flex-wrap items-center justify-center gap-2">
            {visibleCards.map((card, idx) => (
              <button
                key={`${card.expertName ?? ""}-${card.title}-${idx}`}
                type="button"
                onClick={() =>
                  onPromptClick(
                    card.expertName
                      ? withExpertMention(card.prompt, card.expertName)
                      : card.prompt,
                    { prefill: Boolean(card.expertName) },
                  )
                }
                className="inline-flex max-w-55 cursor-pointer items-center gap-1.5 rounded-lg border border-border/70 bg-card/70 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground"
              >
                <span className="shrink-0 opacity-80">
                  <ExpertIcon
                    iconUrl={card.icon_url}
                    iconName={card.icon_name}
                    size={13}
                  />
                </span>
                <span className="truncate">{card.title}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
