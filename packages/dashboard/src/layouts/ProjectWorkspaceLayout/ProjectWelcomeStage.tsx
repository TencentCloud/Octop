import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge, cn } from "@octop/ui";
import { AlertTriangle, FolderOpen, GitBranch } from "lucide-react";
import { ExpertIcon } from "../../components/iconForName";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import type { WelcomeQuickCard } from "../../pages/Chat/components/WelcomeScreen";
import { withExpertMention } from "../../pages/Chat/utils/expertMention";

interface ProjectWelcomeStageProps {
  workspaceTitle?: string | null;
  /** Folder location of the active project, shown as a context chip. */
  workspacePath?: string | null;
  workspaceIsGit?: boolean;
  workspaceMissing?: boolean;
  /** Opens the project file dock from the context chip. */
  onOpenWorkspaceFiles?: () => void;
  agentName?: string | null;
  welcomeSuffix?: string | null;
  isTeam?: boolean;
  quickCards: WelcomeQuickCard[];
  onPromptClick: (text: string, options?: { prefill?: boolean }) => void;
  composer: ReactNode;
}

export function ProjectWelcomeStage({
  workspaceTitle,
  workspacePath,
  workspaceIsGit = false,
  workspaceMissing = false,
  onOpenWorkspaceFiles,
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
  // Antigravity / DSH style: greet the person, keep the project as context
  // rather than replacing the whole heading with a folder name.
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
  const showSubtitle = isTeam || Boolean(agentName);
  const showProjectChip = !isTeam && Boolean(projectTitle && workspacePath);

  return (
    <div
      data-testid="project-welcome-stage"
      className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-10 sm:px-6"
    >
      <div className="flex w-full max-w-190 flex-col items-center">
        <h1 className="m-0 text-center text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-[28px]">
          {heading}
        </h1>

        {showProjectChip && (
          <button
            type="button"
            disabled={workspaceMissing || !onOpenWorkspaceFiles}
            onClick={onOpenWorkspaceFiles}
            title={workspacePath ?? undefined}
            data-testid="project-welcome-context"
            className={cn(
              "mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-card/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors",
              !workspaceMissing &&
                onOpenWorkspaceFiles &&
                "cursor-pointer hover:border-border hover:bg-accent hover:text-foreground",
              (workspaceMissing || !onOpenWorkspaceFiles) && "cursor-default",
            )}
          >
            {workspaceMissing ? (
              <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />
            ) : (
              <FolderOpen className="size-3.5 shrink-0" />
            )}
            <span className="min-w-0 truncate font-mono text-[11px]">
              {workspacePath}
            </span>
            {workspaceIsGit && !workspaceMissing && (
              <span className="inline-flex shrink-0 items-center gap-0.5 border-l border-border/70 pl-1.5">
                <GitBranch className="size-3" />
                Git
              </span>
            )}
            {workspaceMissing && (
              <span className="shrink-0 text-amber-600 dark:text-amber-400">
                {t("project.sidebar.missingDir", "目录不存在")}
              </span>
            )}
          </button>
        )}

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
