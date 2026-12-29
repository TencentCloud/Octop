import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, cn } from "@octop/ui";
import { AlertTriangle, Loader2, MessageSquare, Waves } from "lucide-react";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";
import { ExpertIcon } from "../../components/iconForName";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import type { WelcomeQuickCard } from "../../pages/Chat/components/WelcomeScreen";
import { withExpertMention } from "../../pages/Chat/utils/expertMention";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { formatCompactRelativeAge } from "./relativeAge";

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
  ambientGlow?: boolean;
  onToggleAmbientGlow?: () => void;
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
  ambientGlow = true,
  onToggleAmbientGlow,
  recentThreads = [],
  onSelectThread,
  quickCards,
  onPromptClick,
  composer,
}: ProjectWelcomeStageProps) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const timeZone = useServerTimezone();
  const visibleCards = quickCards.slice(0, 4);
  const visibleRecent = recentThreads.slice(0, 4);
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
  const showSubtitle = isTeam || Boolean(agentName);

  return (
    <div
      data-testid="project-welcome-stage"
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-x-hidden overflow-y-auto px-4 pb-10 sm:px-6"
    >
      {ambientGlow && (
        <div
          aria-hidden
          data-testid="project-welcome-ambient-glow"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <div className="absolute top-1/2 left-1/2 h-[380px] w-[820px] -translate-x-1/2 -translate-y-1/2">
            <div className="absolute top-0 -left-16 h-[320px] w-[420px] rounded-full bg-sky-400/20 blur-[90px] dark:bg-indigo-500/12" />
            <div className="absolute top-4 -right-12 h-[300px] w-[400px] rounded-full bg-orange-300/22 blur-[90px] dark:bg-amber-500/10" />
          </div>
        </div>
      )}

      {onToggleAmbientGlow && (
        <div className="absolute top-3 right-3 z-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onToggleAmbientGlow}
            aria-pressed={ambientGlow}
            aria-label={t("project.welcome.toggleGlow", "切换背景动效")}
            title={t("project.welcome.toggleGlow", "切换背景动效")}
            className={cn(
              "size-7 rounded-md hover:bg-accent/70 hover:text-foreground",
              ambientGlow ? "text-foreground/75" : "text-muted-foreground/60",
            )}
          >
            <Waves className="size-4" aria-hidden />
          </Button>
        </div>
      )}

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

        {visibleRecent.length > 0 && onSelectThread && (
          <section
            data-testid="project-welcome-recent"
            className="mt-6 w-full max-w-170"
          >
            <h2 className="m-0 mb-1.5 px-2.5 text-xs font-medium text-muted-foreground">
              {t("project.welcome.continueRecent", "接着上次继续")}
            </h2>
            <div className="space-y-0.5">
              {visibleRecent.map(({ thread, workspaceTitle: wsTitle }) => {
                const title =
                  formatThreadTitle(thread.title) ||
                  t("chat.newChat", "新对话");
                const ageLabel = formatCompactRelativeAge(
                  thread.last_active,
                  t,
                  timeZone,
                );
                return (
                  <button
                    key={thread.thread_id}
                    type="button"
                    onClick={() => onSelectThread(thread)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-accent/70"
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      {thread.turn_active ? (
                        <Loader2
                          className="size-3.5 animate-spin text-primary"
                          aria-hidden
                        />
                      ) : thread.awaiting_user ? (
                        <span
                          className="size-2 rounded-full bg-amber-500"
                          aria-hidden
                        />
                      ) : (
                        <MessageSquare
                          className="size-3.5 text-muted-foreground/80"
                          aria-hidden
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">
                      {title}
                    </span>
                    {ageLabel && (
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {ageLabel}
                      </span>
                    )}
                    <span className="max-w-36 shrink-0 truncate text-xs text-muted-foreground/80">
                      {wsTitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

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
