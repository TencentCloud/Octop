import { getApiUrl } from "../config";
import { getAuthToken, request, requestBlob, requestUpload } from "../request";
import type {
  ExpertPortability,
  OctopAgent,
  WorkspaceCapability,
} from "../../context/AgentContext";
import type {
  GitCommitEntry,
  GitCommitResult,
  GitDiff,
  GitHistoryRow,
  GitPushResult,
  GitStatus,
} from "./git";
import type { ThreadArtifact } from "./octopThreads";

export interface WorkspaceCapabilities {
  storage_kind: string;
  can_browse_files: boolean;
  can_write_files: boolean;
  can_exec_shell: boolean;
  can_git: boolean;
  can_terminal: boolean;
  is_cluster_shared: boolean;
  execution_mode:
    | "host"
    | "bwrap_jail"
    | "sandbox"
    | "ephemeral_sandbox"
    | "none"
    | string;
}

export interface WorkspacePolicyResponse {
  policy: {
    deployment_mode: "single_node" | "multi_user" | "cluster" | string;
    allowed_storage_kinds: string[];
    default_storage_kind: string;
    allow_host_dir: boolean;
    multi_tenant_container: boolean;
  };
  storage_backends: Array<{
    name: string;
    kind: string;
    category: "sandbox" | "remote_storage" | string;
  }>;
}

export interface WorkspaceRecord {
  workspace_id: string;
  path: string;
  title: string;
  description: string;
  default_agent_id: string | null;
  storage_kind?: string;
  storage_backend_name?: string | null;
  location?: string;
  visibility?: string;
  capabilities?: WorkspaceCapabilities;
  persistence?: {
    workspace_shared: boolean;
    memory_backend: string;
    attachments_shared: boolean;
    turn_lease_enabled: boolean;
  };
  pinned: boolean;
  position: number;
  path_status: "ok" | "missing_dir" | string;
  is_git_repo: boolean;
  created_at: number;
  updated_at: number;
}

export interface WorkspaceThreadItem {
  thread_id: string;
  agent_id: string;
  title: string | null;
  channel_type: string;
  session_key: string;
  last_active: number;
  created_at: number;
  has_messages?: boolean;
  pinned?: boolean;
  archived?: boolean;
  archived_at?: number | null;
  unread_count?: number;
  contributed?: boolean;
  owned?: boolean;
  conversation_mode?: "ask" | "plan" | "craft" | null;
  pending_plan_path?: string | null;
  turn_active?: boolean;
  awaiting_user?: boolean;
  workspace_id?: string | null;
  cwd?: string | null;
  expert_id?: string | null;
  artifacts?: Array<string | ThreadArtifact>;
  artifact_refs?: ThreadArtifact[];
}

export interface WorkspaceTreeItem extends WorkspaceRecord {
  threads: WorkspaceThreadItem[];
  archived_thread_count?: number;
}

export interface WorkspaceTreeResponse {
  workspaces: WorkspaceTreeItem[];
  agent_threads?: Record<string, WorkspaceThreadItem[]>;
  ungrouped_threads: WorkspaceThreadItem[];
  ungrouped_total: number;
  has_more_ungrouped: boolean;
  archived_total?: number;
  agent_archived_counts?: Record<string, number>;
  ungrouped_archived_total?: number;
}

export interface WorkspaceCreateBody {
  path?: string | null;
  title?: string | null;
  description?: string;
  default_agent_id?: string | null;
  storage_kind?: string | null;
  storage_backend_name?: string | null;
  config?: Record<string, unknown>;
  pinned?: boolean;
}

export interface WorkspacePatchBody {
  title?: string;
  description?: string;
  default_agent_id?: string | null;
  pinned?: boolean;
}

export interface ProjectFileEntry {
  path: string;
  is_dir: boolean;
  size: number;
  modified_at: string;
}

export interface ProjectFileReadResult {
  path: string;
  content: string;
  truncated?: boolean;
}

export interface ProjectUploadResult {
  path: string;
  size: number;
  filename: string;
}

export const UNGROUPED_RUNTIME_PREFIX = "ws_ungrouped_";

export function ungroupedRuntimeIdForUser(
  userId: number | null | undefined,
): string | null {
  return typeof userId === "number" && userId > 0
    ? `${UNGROUPED_RUNTIME_PREFIX}${userId}`
    : null;
}

export function isUngroupedRuntimeId(id: string | null | undefined): boolean {
  return Boolean(id && /^ws_ungrouped_[1-9]\d*$/.test(id));
}

export function isProjectRuntimeId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith("ws_"));
}

export function resolveExpertPortability(
  agent:
    | Pick<OctopAgent, "portability" | "bridge" | "kind" | "config">
    | null
    | undefined,
): ExpertPortability {
  if (agent?.portability) {
    return agent.portability;
  }
  if (agent?.bridge) {
    return {
      portability: "external_runtime",
      supports_project_overlay: false,
      reason_code: "remote_bridge",
    };
  }
  if (agent?.kind === "managed") {
    return {
      portability: "external_runtime",
      supports_project_overlay: false,
      reason_code: "managed_acp",
    };
  }
  if (agent?.kind === "team") {
    return {
      portability: "external_runtime",
      supports_project_overlay: false,
      reason_code: "team_host",
    };
  }
  const rawPortability = (agent?.config as Record<string, unknown> | undefined)
    ?.portability;
  if (rawPortability === "env_bound") {
    return {
      portability: "env_bound",
      supports_project_overlay: false,
      reason_code: "env_bound",
    };
  }
  return {
    portability: "portable",
    supports_project_overlay: true,
    reason_code: null,
  };
}

/**
 * Fallback classifier mirroring backend `classify_agent_workspace_capability`
 * in case an older server response omits `workspace_capability`.
 */
export function resolveWorkspaceCapability(
  agent:
    | Pick<OctopAgent, "workspace_capability" | "bridge" | "config">
    | null
    | undefined,
): WorkspaceCapability {
  if (agent?.workspace_capability) {
    return agent.workspace_capability;
  }
  if (agent?.bridge) {
    return {
      mode: "sandbox_isolated",
      supports_host_workspace: false,
      backend_kind: "bridge",
      allowed_root_dir: null,
      reason_code: "REMOTE_EXPERT",
    };
  }
  const backend =
    (agent?.config?.backend as Record<string, unknown> | undefined) ?? {};
  const kind =
    typeof backend.kind === "string" && backend.kind.trim()
      ? backend.kind.trim()
      : "local_shell";
  if (
    kind === "docker" ||
    kind === "opensandbox" ||
    kind === "cubesandbox" ||
    kind === "cloud_storage"
  ) {
    return {
      mode: "sandbox_isolated",
      supports_host_workspace: false,
      backend_kind: kind,
      allowed_root_dir: null,
      reason_code: "SANDBOX_ISOLATED_BACKEND",
    };
  }
  if (kind === "bwrap") {
    return {
      mode: "host_local",
      supports_host_workspace: true,
      backend_kind: kind,
      allowed_root_dir: null,
      reason_code: null,
    };
  }
  const rootDir =
    typeof backend.root_dir === "string" && backend.root_dir.trim()
      ? backend.root_dir.trim()
      : null;
  if (rootDir) {
    return {
      mode: "scoped_local",
      supports_host_workspace: true,
      backend_kind: kind,
      allowed_root_dir: rootDir,
      reason_code: null,
    };
  }
  return {
    mode: "host_local",
    supports_host_workspace: true,
    backend_kind: kind,
    allowed_root_dir: null,
    reason_code: null,
  };
}

function normalizePathPrefix(p: string): string {
  const cleaned = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return cleaned || "/";
}

export function isPathWithinRoot(
  workspacePath: string,
  allowedRoot: string | null | undefined,
): boolean {
  if (!allowedRoot) return true;
  const target = normalizePathPrefix(workspacePath);
  const root = normalizePathPrefix(allowedRoot);
  if (target === root) return true;
  return root === "/" ? target.startsWith("/") : target.startsWith(`${root}/`);
}

export function isAgentCompatibleWithWorkspace(
  agent:
    | Pick<OctopAgent, "workspace_capability" | "bridge" | "config">
    | null
    | undefined,
  workspacePath: string | null | undefined,
): {
  compatible: boolean;
  capability: WorkspaceCapability;
  reason: "sandbox" | "outside_root" | null;
} {
  const capability = resolveWorkspaceCapability(agent);
  if (
    !capability.supports_host_workspace ||
    capability.mode === "sandbox_isolated"
  ) {
    return { compatible: false, capability, reason: "sandbox" };
  }
  if (
    workspacePath &&
    capability.mode === "scoped_local" &&
    !isPathWithinRoot(workspacePath, capability.allowed_root_dir)
  ) {
    return { compatible: false, capability, reason: "outside_root" };
  }
  return { compatible: true, capability, reason: null };
}

export const workspacesApi = {
  getPolicy: (): Promise<WorkspacePolicyResponse> =>
    request<WorkspacePolicyResponse>("/workspaces/policy"),

  getTree: (ungroupedLimit = 50) =>
    request<WorkspaceTreeResponse>(
      `/workspaces/tree?ungrouped_limit=${ungroupedLimit}`,
    ),

  list: () =>
    request<{ workspaces: WorkspaceRecord[] } | WorkspaceRecord[]>(
      "/workspaces",
    ).then((res) => (Array.isArray(res) ? res : res.workspaces)),

  create: (body: WorkspaceCreateBody) =>
    request<{ workspace: WorkspaceRecord; created: boolean }>("/workspaces", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  patch: (workspaceId: string, body: WorkspacePatchBody) =>
    request<{ workspace: WorkspaceRecord }>(
      `/workspaces/${encodeURIComponent(workspaceId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),

  reorder: (workspaceIds: string[]) =>
    request<{ workspace_ids: string[] }>("/workspaces/reorder", {
      method: "POST",
      body: JSON.stringify({ workspace_ids: workspaceIds }),
    }),

  remove: (workspaceId: string) =>
    request<{ deleted: boolean; workspace_id: string }>(
      `/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: "DELETE" },
    ),

  // --- Project Files (/api/workspaces/{id}/...) ---

  listTree: (workspaceId: string, path = "/") =>
    request<ProjectFileEntry[]>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/tree?path=${encodeURIComponent(path)}`,
    ),

  readFile: (workspaceId: string, path: string) =>
    request<ProjectFileReadResult>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/file?path=${encodeURIComponent(path)}`,
    ),

  writeFile: (workspaceId: string, path: string, content: string) =>
    request<{ path: string; size: number }>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/file?path=${encodeURIComponent(path)}`,
      {
        method: "PUT",
        body: JSON.stringify({ content }),
      },
    ),

  deleteFile: (workspaceId: string, path: string) =>
    request<{ deleted: boolean; path: string }>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/file?path=${encodeURIComponent(path)}`,
      { method: "DELETE" },
    ),

  mkdir: (workspaceId: string, path: string) =>
    request<{ path: string; is_dir: boolean }>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/mkdir?path=${encodeURIComponent(path)}`,
      { method: "POST" },
    ),

  move: (workspaceId: string, path: string, destination: string) =>
    request<{ path: string }>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/move?path=${encodeURIComponent(path)}`,
      {
        method: "POST",
        body: JSON.stringify({ destination }),
      },
    ),

  upload: (
    workspaceId: string,
    file: File,
    options: { dir?: string; path?: string; overwrite?: boolean } = {},
  ): Promise<ProjectUploadResult> => {
    const search = new URLSearchParams();
    if (options.path) {
      search.set("path", options.path);
    } else if (options.dir) {
      search.set("dir", options.dir);
    }
    if (options.overwrite) {
      search.set("overwrite", "true");
    }
    const qs = search.toString();
    const formData = new FormData();
    formData.append("file", file);
    return requestUpload<ProjectUploadResult>(
      `/workspaces/${encodeURIComponent(workspaceId)}/upload${
        qs ? `?${qs}` : ""
      }`,
      formData,
    );
  },

  downloadBlob: (workspaceId: string, path: string): Promise<Blob> =>
    requestBlob(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/download?path=${encodeURIComponent(path)}`,
    ),

  downloadUrl: (workspaceId: string, path: string): string => {
    const base = getApiUrl(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/download?path=${encodeURIComponent(path)}`,
    );
    const token = getAuthToken();
    return token ? `${base}&token=${encodeURIComponent(token)}` : base;
  },

  readImageAsObjectUrl: async (
    workspaceId: string,
    path: string,
  ): Promise<string> => {
    const blob = await requestBlob(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/media?path=${encodeURIComponent(path)}`,
    );
    return URL.createObjectURL(blob);
  },

  mediaApiPath: (workspaceId: string, path: string): string =>
    `/workspaces/${encodeURIComponent(
      workspaceId,
    )}/media?path=${encodeURIComponent(path)}`,

  mediaUrl: (workspaceId: string, path: string): string => {
    const base = getApiUrl(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/media?path=${encodeURIComponent(path)}`,
    );
    const token = getAuthToken();
    return token ? `${base}&token=${encodeURIComponent(token)}` : base;
  },

  readDoc: (workspaceId: string, path: string) =>
    request<{ path: string; content: string }>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/doc?path=${encodeURIComponent(path)}`,
    ),

  writeDoc: (workspaceId: string, path: string, content: string) =>
    request<{ path: string; size: number }>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/doc?path=${encodeURIComponent(path)}`,
      {
        method: "PUT",
        body: JSON.stringify({ content }),
      },
    ),

  // --- Project Git (/api/workspaces/{id}/git/...) ---

  gitStatus: (workspaceId: string): Promise<GitStatus> =>
    request<GitStatus>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/status`,
    ),

  gitDiff: (
    workspaceId: string,
    path: string,
    staged: boolean,
  ): Promise<GitDiff> =>
    request<GitDiff>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/git/diff?path=${encodeURIComponent(path)}&staged=${
        staged ? "true" : "false"
      }`,
    ),

  gitLog: (workspaceId: string, limit = 30): Promise<GitCommitEntry[]> =>
    request<GitCommitEntry[]>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/log?limit=${limit}`,
    ),

  gitStage: (workspaceId: string, paths: string[]): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/stage`,
      {
        method: "POST",
        body: JSON.stringify({ paths }),
      },
    ),

  gitUnstage: (
    workspaceId: string,
    paths: string[],
  ): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/unstage`,
      {
        method: "POST",
        body: JSON.stringify({ paths }),
      },
    ),

  gitDiscard: (
    workspaceId: string,
    paths: string[],
  ): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/discard`,
      {
        method: "POST",
        body: JSON.stringify({ paths }),
      },
    ),

  gitCommit: (
    workspaceId: string,
    message: string,
  ): Promise<{ commit: string }> =>
    request<{ commit: string }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/commit`,
      {
        method: "POST",
        body: JSON.stringify({ message }),
      },
    ),

  gitCommitAdvanced: (
    workspaceId: string,
    body: { message: string; include_unstaged: boolean; push: boolean },
  ): Promise<GitCommitResult> =>
    request<GitCommitResult>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/commit`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  gitGenerateMessage: (
    workspaceId: string,
    includeUnstaged: boolean,
  ): Promise<{ message: string }> =>
    request<{ message: string }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/message`,
      {
        method: "POST",
        body: JSON.stringify({ include_unstaged: includeUnstaged }),
      },
    ),

  gitPush: (workspaceId: string): Promise<GitPushResult> =>
    request<GitPushResult>(
      `/workspaces/${encodeURIComponent(workspaceId)}/git/push`,
      { method: "POST" },
    ),

  gitHistory: (workspaceId: string, limit = 50): Promise<GitHistoryRow[]> =>
    request<GitHistoryRow[]>(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/git/history?limit=${limit}`,
    ),

  setThreadExpert: (
    threadId: string,
    expertId: string | null,
  ): Promise<{
    thread_id: string;
    workspace_id: string | null;
    expert_id: string | null;
    expert_name: string | null;
  }> =>
    request(`/threads/${encodeURIComponent(threadId)}/expert`, {
      method: "PATCH",
      body: JSON.stringify({ expert_id: expertId }),
    }),

  uploadChatAttachment: (
    workspaceId: string,
    file: File,
  ): Promise<{
    path: string;
    workspace_path: string;
    url: string;
    access_url: string;
    filename: string;
    media_type: string;
  }> => {
    const formData = new FormData();
    formData.append("file", file);
    return requestUpload(
      `/workspaces/${encodeURIComponent(workspaceId)}/chat/upload`,
      formData,
    );
  },
};
