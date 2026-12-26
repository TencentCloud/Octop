import { request } from "../request";

export interface TeamMemberSummary {
  agent_id: string;
  name: string;
  color?: string | null;
  icon_name?: string | null;
  icon_url?: string | null;
  state?: string;
  is_shared?: boolean;
  user_id?: number | null;
  kind?: string | null;
  managed_runner?: string | null;
}

export interface TeamRecord {
  team_id: string;
  agent_id: string;
  name: string;
  description?: string | null;
  default_model?: string | null;
  color?: string | null;
  icon_name?: string | null;
  icon_url?: string | null;
  welcome_message?: string | null;
  state?: string;
  kind: "team";
  roster_state?: "ready" | "unknown";
  member_ids: string[];
  members: TeamMemberSummary[];
  is_shared?: boolean;
  is_owner?: boolean;
  visibility?: "owner" | "all" | "groups";
  group_ids?: string[];
}

export interface TeamWriteBody {
  name?: string;
  description?: string | null;
  default_model?: string | null;
  color?: string | null;
  icon_name?: string | null;
  icon_url?: string | null;
  welcome_message?: string | null;
  member_ids?: string[];
  visibility?: "owner" | "all" | "groups";
  group_ids?: string[];
  /** Create only. Matches the id segment of the default workspace path. */
  agent_id?: string;
  /** Create only: backend and, for a filesystem root, optional workspace_dir. */
  config?: Record<string, unknown>;
}

export interface TeamTemplateFile {
  name: string;
  content: string;
}

export const teamsApi = {
  list: () => request<TeamRecord[]>("/teams"),
  templateFiles: () => request<TeamTemplateFile[]>("/teams/template"),
  get: (teamId: string) =>
    request<TeamRecord>(`/teams/${teamId}`, {
      signal: AbortSignal.timeout(30_000),
    }),
  create: (body: TeamWriteBody & { name: string; member_ids: string[] }) =>
    request<TeamRecord>("/teams", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  update: (teamId: string, body: TeamWriteBody) =>
    request<TeamRecord>(`/teams/${teamId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  remove: (teamId: string) =>
    request<void>(`/teams/${teamId}`, { method: "DELETE" }),
};
