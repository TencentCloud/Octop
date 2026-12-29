import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { Box, Cloud, GitBranch, Laptop } from "lucide-react";
import type { OctopAgent } from "@/context/AgentContext";
import {
  resolveWorkspaceCapability,
  type WorkspaceRecord,
} from "@/api/modules/workspaces";
import {
  countGitChanges,
  useWorkspaceGitStatus,
} from "@/layouts/ProjectWorkspaceLayout/useWorkspaceGitStatus";
import WorkspacePicker from "./WorkspacePicker";
import ProjectExpertPicker from "./ProjectExpertPicker";
import LocalExecutionBar from "./LocalExecutionBar";

interface ProjectComposerFooterProps {
  workspaces: WorkspaceRecord[];
  selectedWorkspaceId: string | null;
  activeWorkspace: WorkspaceRecord | null;
  activeAgent: OctopAgent | null;
  locked: boolean;
  onSelectWorkspace: (workspaceId: string | null) => void;
  onAddWorkspace: () => void;
  showExpertPicker: boolean;
  agents: OctopAgent[];
  selectedExpertId: string | null;
  onSelectExpert: (expertId: string | null) => void;
  showBridgeBar: boolean;
  resolvedAgentId: string | null;
  activeThreadId: string | null;
  onOpenGit?: (workspaceId: string) => void;
  contextUsedTokens?: number | null;
  contextMaxTokens?: number;
}

export function ProjectComposerFooter({
  workspaces,
  selectedWorkspaceId,
  activeWorkspace,
  activeAgent,
  locked,
  onSelectWorkspace,
  onAddWorkspace,
  showExpertPicker,
  agents,
  selectedExpertId,
  onSelectExpert,
  showBridgeBar,
  resolvedAgentId,
  activeThreadId,
  onOpenGit,
  contextUsedTokens = null,
  contextMaxTokens = 128_000,
}: ProjectComposerFooterProps) {
  const { t } = useTranslation();

  const gitEnabled = Boolean(
    activeWorkspace &&
    activeWorkspace.is_git_repo &&
    activeWorkspace.path_status !== "missing_dir",
  );
  const { data: gitStatus } = useWorkspaceGitStatus(
    activeWorkspace?.workspace_id ?? null,
    gitEnabled,
  );
  const changeCount = countGitChanges(gitStatus);

  const storageKind = activeWorkspace?.capabilities?.storage_kind;
  const agentCapability = activeAgent
    ? resolveWorkspaceCapability(activeAgent)
    : null;
  const envType: "remote" | "sandbox" | "local" =
    storageKind === "remote_storage" ||
    agentCapability?.backend_kind === "cloud_storage"
      ? "remote"
      : storageKind === "sandbox" ||
          agentCapability?.mode === "sandbox_isolated"
        ? "sandbox"
        : "local";

  const EnvIcon =
    envType === "remote" ? Cloud : envType === "sandbox" ? Box : Laptop;
  const envLabel =
    envType === "remote"
      ? t("project.composer.envRemote", "远程存储")
      : envType === "sandbox"
        ? t("project.composer.envSandbox", "沙箱")
        : t("project.composer.envLocal", "本机");

  const contextPct =
    activeThreadId &&
    contextUsedTokens != null &&
    contextUsedTokens > 0 &&
    contextMaxTokens > 0
      ? Math.min(100, Math.round((contextUsedTokens / contextMaxTokens) * 100))
      : null;

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <span
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground"
          data-testid="project-composer-env"
        >
          <EnvIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{envLabel}</span>
        </span>

        <WorkspacePicker
          variant="inline"
          workspaces={workspaces}
          selectedWorkspaceId={selectedWorkspaceId}
          activeAgent={activeAgent}
          locked={locked}
          onSelectWorkspace={onSelectWorkspace}
          onAddWorkspace={onAddWorkspace}
        />

        {gitEnabled && activeWorkspace && gitStatus?.branch && (
          <button
            type="button"
            disabled={!onOpenGit}
            onClick={() => onOpenGit?.(activeWorkspace.workspace_id)}
            title={
              changeCount > 0
                ? t("project.overview.gitChanges", "{{count}} 处改动", {
                    count: changeCount,
                  })
                : t("project.overview.gitClean", "工作区干净")
            }
            data-testid="project-composer-git"
            className={cn(
              "inline-flex h-6 max-w-44 shrink-0 items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-xs text-muted-foreground transition-colors",
              onOpenGit &&
                "cursor-pointer hover:bg-background/80 hover:text-foreground",
              !onOpenGit && "cursor-default",
            )}
          >
            <GitBranch className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{gitStatus.branch}</span>
            {changeCount > 0 && (
              <span className="shrink-0 font-mono text-[11px] text-primary tabular-nums">
                +{changeCount}
              </span>
            )}
          </button>
        )}

        {showExpertPicker && (
          <ProjectExpertPicker
            variant="inline"
            agents={agents}
            selectedExpertId={selectedExpertId}
            onSelectExpert={onSelectExpert}
          />
        )}

        {showBridgeBar && resolvedAgentId && (
          <LocalExecutionBar
            agentId={resolvedAgentId}
            threadId={activeThreadId}
          />
        )}
      </div>

      {contextPct !== null && (
        <div
          className="ml-auto inline-flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-[11px] text-muted-foreground tabular-nums"
          title={t("project.overview.contextUsage", "上下文用量")}
          data-testid="project-composer-context-pct"
        >
          <span
            aria-hidden
            className="inline-block size-3 rounded-full border border-border/80"
            style={{
              background: `conic-gradient(var(--primary) ${contextPct}%, transparent 0)`,
            }}
          />
          <span>{contextPct}%</span>
        </div>
      )}
    </>
  );
}
