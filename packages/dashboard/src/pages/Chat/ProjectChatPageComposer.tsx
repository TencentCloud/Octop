import { ProjectChatComposer } from "./components/ProjectChatComposer";
import TeamComposer from "./components/TeamComposer";
import { ProjectComposerFooter } from "./components/ProjectComposerFooter";
import WorkspaceEditorDialog from "@/layouts/ProjectWorkspaceLayout/WorkspaceEditorDialog";
import { workspacesApi } from "@/api/modules/workspaces";
import { notifyWorkspacesChanged } from "@/layouts/ProjectWorkspaceLayout/projectStore";
import { useSharedChatComposer } from "./hooks/useSharedChatComposer";
import type { ChatPageViewProps } from "./ChatPageView";

export function ProjectChatPageComposer({
  outer,
}: {
  outer: ChatPageViewProps;
}) {
  const {
    projectShell,
    showBridgeBar,
    showWorkspacePicker,
    activeWorkspace,
    isComposerDisabled,
    sharedComposerProps,
  } = useSharedChatComposer(outer);

  const attachedFooter = (
    <ProjectComposerFooter
      workspaces={outer.projectWorkspaces ?? []}
      selectedWorkspaceId={outer.effectiveWorkspaceId ?? null}
      activeWorkspace={activeWorkspace}
      activeAgent={outer.activeAgent ?? null}
      locked={Boolean(outer.activeThreadId)}
      onSelectWorkspace={outer.handleSelectWorkspace}
      onAddWorkspace={() => outer.setWorkspaceEditorOpen(true)}
      showWorkspacePicker={showWorkspacePicker}
      showBridgeBar={showBridgeBar}
      resolvedAgentId={outer.resolvedAgentId ?? null}
      activeThreadId={outer.activeThreadId ?? null}
      onOpenGit={projectShell?.onOpenWorkspaceGit}
      hasMessages={outer.messages.length > 0}
      managed={outer.isManagedChat}
      selectedConnectors={outer.isTeamChat ? [] : outer.selectedConnectors}
      isMobile={outer.isMobile}
      decisionSaved={outer.decisionSaved}
      onCompact={() => outer.wrappedHandleSend("/compact")}
      compactDisabled={outer.isStreaming || isComposerDisabled}
      contextUsedTokens={outer.contextUsedTokens}
      contextMaxTokens={outer.contextMaxTokens}
      sessionUsage={outer.sessionUsage}
    />
  );

  return (
    <>
      <TeamComposer outer={outer}>
        <ProjectChatComposer
          {...sharedComposerProps}
          attachedFooter={attachedFooter}
          placeholder={outer.t(
            "project.composer.placeholder",
            "输入问题或任务，@ 添加上下文，/ 调用技能与指令",
          )}
        />
      </TeamComposer>
      {showWorkspacePicker && outer.workspaceEditorOpen ? (
        <WorkspaceEditorDialog
          open={outer.workspaceEditorOpen}
          onOpenChange={outer.setWorkspaceEditorOpen}
          agents={outer.agents ?? []}
          onCreate={async (body) => {
            const res = await workspacesApi.create(body);
            notifyWorkspacesChanged();
            outer.handleSelectWorkspace(res.workspace.workspace_id);
            return res.workspace;
          }}
          onUpdate={async (workspaceId, body) => {
            const res = await workspacesApi.patch(workspaceId, body);
            notifyWorkspacesChanged();
            return res.workspace;
          }}
        />
      ) : null}
    </>
  );
}
