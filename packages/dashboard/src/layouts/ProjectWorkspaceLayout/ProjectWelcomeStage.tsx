import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@octop/ui";
import { AlertTriangle } from "lucide-react";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";
import { ExpertIcon } from "../../components/iconForName";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import type { WelcomeQuickCard } from "../../pages/Chat/components/WelcomeScreen";
import { withExpertMention } from "../../pages/Chat/utils/expertMention";

export interface WelcomeRecentThreadEntry {
  thread: WorkspaceThreadItem;
  workspaceTitle: string;
}

interface ProjectWelcomeStageProps {
  workspaceTitle?: string | null;
  /** Folder location of the active project (kept for API compatibility). */
  workspacePath?: string | null;
  workspaceIsGit?: boolean;
  workspaceMissing?: boolean;
  onOpenWorkspaceFiles?: () => void;
  agentName?: string | null;
  welcomeSuffix?: string | null;
  isTeam?: boolean;
  recentThreads?: WelcomeRecentThreadEntry[];
  onSelectThread?: (thread: WorkspaceThreadItem) => void;
  quickCards: WelcomeQuickCard[];
  onPromptClick: (text: string, options?: { prefill?: boolean }) => void;
  composer: ReactNode;
}

export function ProjectWelcomeStage({
  workspaceTitle,
  workspaceMissing = false,
  agentName,
  welcomeSuffix,
  isTeam = false,
  quickCards,
  onPromptClick,
  composer,
}: ProjectWelcomeStageProps) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const visibleCards = quickCards.slice(0, 4);
  const userName = (user?.display_name || user?.username || "").trim();
  const projectTitle = workspaceTitle?.trim() || "";
  const heading = isTeam
    ? t("chatWelcome.teamHeading", {
        name: agentName?.trim() || t("chatWelcome.teamNameFallback"),
      })
    : projectTitle
      ? t("project.welcome.projectHeading", "在 {{project}} 中做点什么？", {
          project: projectTitle,
        })
      : userName
        ? t("project.welcome.greeting", "{{name}}，接下来做什么？", {
            name: userName,
          })
        : t("project.welcome.heading", "有什么需要处理？");

  return (
    <div
      data-testid="project-welcome-stage"
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-x-hidden overflow-y-auto px-4 pb-10 sm:px-6"
    >
      <div className="relative z-1 flex w-full max-w-190 flex-col items-center">
        <h1 className="m-0 text-center text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-[28px]">
          {heading}
        </h1>

        {!isTeam && workspaceMissing && (
          <Badge
            variant="outline"
            className="mt-2.5 gap-1 border-amber-500/40 px-2 py-0.5 text-[11px] text-amber-600 dark:text-amber-400"
          >
            <AlertTriangle className="size-3" aria-hidden />
            {t("project.sidebar.missingDir", "目录不存在")}
          </Badge>
        )}

        {isTeam && (
          <p className="mt-2 mb-0 max-w-lg text-center text-sm text-muted-foreground">
            {welcomeSuffix ?? t("chatWelcome.descriptionWithTeamSuffix")}
          </p>
        )}

        <div className="mt-6 w-full [&_.chat-input]:bg-transparent [&_.chat-input]:px-0 [&_.chat-input]:pt-0 [&_.chat-input]:pb-0">
          {composer}
        </div>

        {visibleCards.length > 0 && (
          <div className="mt-4 flex w-full flex-wrap items-center justify-center gap-2">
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
                className="inline-flex max-w-55 cursor-pointer items-center gap-1.5 rounded-lg border border-border/45 bg-card/60 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border/60 hover:bg-accent/70 hover:text-foreground dark:border-white/6 dark:bg-white/4 dark:hover:border-white/10 dark:hover:bg-white/8"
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
