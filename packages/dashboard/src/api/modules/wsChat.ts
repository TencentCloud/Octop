import { getAuthToken } from "../request";
import { resolveWsUrl } from "@/utils/desktopWsUrl";

export function buildDashboardChatWsUrl(agentId: string): string {
  const token = getAuthToken();
  const encoded = encodeURIComponent(agentId);
  const path = agentId.startsWith("ws_")
    ? `/api/workspaces/${encoded}/chat/ws`
    : `/api/agents/${encoded}/chat/ws`;
  const base = resolveWsUrl(path);
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  return params.toString() ? `${base}?${params.toString()}` : base;
}
