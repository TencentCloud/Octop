import type { OctopAgent } from "../../stores/agentData";
import { request, requestUpload } from "../request";

export const octopAgentsApi = {
  // List consumers do not need the workspace-backed onboarding marker.
  list: (
    scope: "mine" | "all" = "mine",
    signal = AbortSignal.timeout(30_000),
  ) =>
    request<OctopAgent[]>(
      scope === "all"
        ? "/agents?scope=all&include_bootstrap=false"
        : "/agents?include_bootstrap=false",
      { signal },
    ),

  markRead: (agentId: string) =>
    request<void>(`/agents/${encodeURIComponent(agentId)}/read`, {
      method: "POST",
    }),

  uploadAvatar: (agentId: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return requestUpload<{ icon_url: string }>(
      `/agents/${encodeURIComponent(agentId)}/avatar`,
      body,
    );
  },

  deleteAvatar: (agentId: string) =>
    request<void>(`/agents/${encodeURIComponent(agentId)}/avatar`, {
      method: "DELETE",
    }),
};
