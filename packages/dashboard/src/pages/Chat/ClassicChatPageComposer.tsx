import ChatInput from "./components/ChatInput";
import TeamComposer from "./components/TeamComposer";
import LocalExecutionBar from "./components/LocalExecutionBar";
import WorkspacePicker from "./components/WorkspacePicker";
import WorkspaceEditorDialog from "@/layouts/ProjectWorkspaceLayout/WorkspaceEditorDialog";
import { workspacesApi } from "@/api/modules/workspaces";
import { notifyWorkspacesChanged } from "@/layouts/ProjectWorkspaceLayout/projectStore";
import { useSharedChatComposer } from "./hooks/useSharedChatComposer";
import type { ChatPageViewProps } from "./ChatPageView";

export function ClassicChatPageComposer({
  outer,
}: {
  outer: ChatPageViewProps;
}) {
  const { showBridgeBar, showWorkspacePicker, sharedComposerProps } =
    useSharedChatComposer(outer);

  const leading =
    showBridgeBar || showWorkspacePicker ? (
      <div className="flex flex-wrap items-center gap-2">
        {showWorkspacePicker ? (
          <WorkspacePicker
            workspaces={outer.projectWorkspaces ?? []}
            selectedWorkspaceId={outer.effectiveWorkspaceId ?? null}
            activeAgent={outer.activeAgent ?? null}
            locked={Boolean(outer.activeThreadId)}
            onSelectWorkspace={outer.handleSelectWorkspace}
            onAddWorkspace={() => outer.setWorkspaceEditorOpen(true)}
          />
        ) : null}
        {showBridgeBar && outer.resolvedAgentId ? (
          <LocalExecutionBar
            agentId={outer.resolvedAgentId}
            threadId={outer.activeThreadId}
          />
        ) : null}
      </div>
    ) : null;

  return (
    <>
      <TeamComposer outer={outer}>
        <ChatInput {...sharedComposerProps} leading={leading} />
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
