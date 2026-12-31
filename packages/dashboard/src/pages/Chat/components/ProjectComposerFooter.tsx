import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { Folder, GitBranch } from "lucide-react";
import type { OctopAgent } from "@/context/AgentContext";
import type { TokenUsage } from "@/api/types";
import type { WorkspaceRecord } from "@/api/modules/workspaces";
import {
  countGitChanges,
  useWorkspaceGitStatus,
} from "@/layouts/ProjectWorkspaceLayout/useWorkspaceGitStatus";
import WorkspacePicker from "./WorkspacePicker";
import LocalExecutionBar from "./LocalExecutionBar";
import ContextWindowRing from "./ContextWindowRing";
import { SessionTokenUsagePopover } from "./SessionTokenUsagePopover";

interface ProjectComposerFooterProps {
  workspaces: WorkspaceRecord[];
  selectedWorkspaceId: string | null;
  activeWorkspace: WorkspaceRecord | null;
  activeAgent: OctopAgent | null;
  locked: boolean;
  onSelectWorkspace: (workspaceId: string | null) => void;
  onAddWorkspace: () => void;
  showWorkspacePicker?: boolean;
  showBridgeBar: boolean;
  resolvedAgentId: string | null;
  activeThreadId: string | null;
  onOpenGit?: (workspaceId: string) => void;
  hasMessages?: boolean;
  managed?: boolean;
  selectedConnectors?: string[];
  isMobile?: boolean;
  decisionSaved?: number;
  onCompact?: () => void;
  compactDisabled?: boolean;
  contextUsedTokens?: number | null;
  contextMaxTokens?: number;
  sessionUsage?: TokenUsage | null;
}

export function ProjectComposerFooter({
  workspaces,
  selectedWorkspaceId,
  activeWorkspace,
  activeAgent,
  locked,
  onSelectWorkspace,
  onAddWorkspace,
  showWorkspacePicker = true,
  showBridgeBar,
  resolvedAgentId,
  activeThreadId,
  onOpenGit,
  hasMessages = false,
  managed = false,
  selectedConnectors = [],
  isMobile = false,
  decisionSaved = 0,
  onCompact,
  compactDisabled = false,
  contextUsedTokens = null,
  contextMaxTokens = 128_000,
  sessionUsage = null,
}: ProjectComposerFooterProps) {
  const { t } = useTranslation();

  const gitEnabled = Boolean(
    showWorkspacePicker &&
    activeWorkspace &&
    activeWorkspace.is_git_repo &&
    activeWorkspace.path_status !== "missing_dir",
  );
  const { data: gitStatus } = useWorkspaceGitStatus(
    activeWorkspace?.workspace_id ?? null,
    gitEnabled,
  );
  const changeCount = countGitChanges(gitStatus);
  const gitStatusText =
    changeCount > 0
      ? t("project.overview.gitChanges", "{{count}} 处改动", {
          count: changeCount,
        })
      : t("project.overview.gitClean", "工作区干净");
  const gitLabel = gitStatus?.branch
    ? `${gitStatus.branch} · ${gitStatusText}`
    : gitStatusText;
  const expertWorkspaceName = activeAgent?.name?.trim() || "";
  const expertWorkspaceLabel =
    !showWorkspacePicker && expertWorkspaceName
      ? t(
          "project.composer.expertWorkspace",
          `${expertWorkspaceName}的工作区`,
          {
            name: expertWorkspaceName,
          },
        )
      : "";

  return (
    <>
      <div
        data-testid="project-composer-footer-left"
        className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden"
      >
        {showWorkspacePicker && (
          <WorkspacePicker
            variant="inline"
            workspaces={workspaces}
            selectedWorkspaceId={selectedWorkspaceId}
            activeAgent={activeAgent}
            locked={locked}
            onSelectWorkspace={onSelectWorkspace}
            onAddWorkspace={onAddWorkspace}
          />
        )}

        {expertWorkspaceLabel && (
          <span
            data-testid="project-composer-expert-workspace"
            title={expertWorkspaceLabel}
            aria-label={expertWorkspaceLabel}
            className="inline-flex h-6 min-w-6 max-w-56 shrink items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground @max-[280px]/composer-footer:shrink-0 @max-[280px]/composer-footer:gap-0"
          >
            <Folder
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="truncate @max-[280px]/composer-footer:hidden">
              {expertWorkspaceLabel}
            </span>
          </span>
        )}

        {gitEnabled && activeWorkspace && gitStatus?.branch && (
          <button
            type="button"
            disabled={!onOpenGit}
            onClick={() => onOpenGit?.(activeWorkspace.workspace_id)}
            title={gitLabel}
            aria-label={gitLabel}
            data-testid="project-composer-git"
            className={cn(
              "inline-flex h-6 min-w-6 max-w-44 shrink items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-xs text-muted-foreground transition-colors @max-[360px]/composer-footer:shrink-0 @max-[280px]/composer-footer:gap-0",
              onOpenGit &&
                "cursor-pointer hover:bg-background/80 hover:text-foreground",
              !onOpenGit && "cursor-default",
            )}
          >
            <GitBranch className="size-3 shrink-0" aria-hidden />
            <span className="truncate @max-[360px]/composer-footer:hidden">
              {gitStatus.branch}
            </span>
            {changeCount > 0 && (
              <span className="shrink-0 font-mono text-[11px] text-primary tabular-nums @max-[280px]/composer-footer:hidden">
                +{changeCount}
              </span>
            )}
          </button>
        )}

        {showBridgeBar && resolvedAgentId && (
          <LocalExecutionBar
            agentId={resolvedAgentId}
            threadId={activeThreadId}
            compact
          />
        )}
      </div>

      {hasMessages && (sessionUsage || !managed) && (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {sessionUsage ? (
            <SessionTokenUsagePopover
              usage={sessionUsage}
              isMobile={isMobile}
            />
          ) : null}
          {!managed ? (
            <ContextWindowRing
              showPercentLabel
              usedTokens={contextUsedTokens}
              usageEstimated={contextUsedTokens == null}
              maxTokens={contextMaxTokens}
              agentId={resolvedAgentId}
              threadId={activeThreadId}
              selectedConnectors={selectedConnectors}
              isMobile={isMobile}
              decisionSaved={decisionSaved}
              onCompact={onCompact}
              compactDisabled={compactDisabled}
            />
          ) : null}
        </div>
      )}
    </>
  );
}
