import { useQuery } from "@tanstack/react-query";
import type { GitStatus } from "../../api/modules/git";
import { workspacesApi } from "../../api/modules/workspaces";

export function useWorkspaceGitStatus(
  workspaceId: string | null | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["project-workspace-git-status", workspaceId],
    queryFn: () => workspacesApi.gitStatus(workspaceId!),
    enabled: Boolean(workspaceId && enabled),
    staleTime: 15_000,
    retry: false,
  });
}

export function countGitChanges(status: GitStatus | undefined): number {
  if (!status || !Array.isArray(status.files)) return 0;
  return status.files.length;
}
