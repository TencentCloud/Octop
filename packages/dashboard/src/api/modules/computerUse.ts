import { request } from "../request";

export type ComputerUsePermission = "accessibility" | "screenRecording";

export interface ComputerUseStatus {
  platform: "macos" | "windows" | "linux";
  installed: boolean;
  ready: boolean;
  binary?: string | null;
  version?: string | null;
  /** macOS only: granted to the app that runs Octop. */
  accessibility?: boolean | null;
  screen_recording?: boolean | null;
  missing_permissions: string[];
  error?: string | null;
}

export interface AgentComputerUse {
  enabled: boolean;
  skill_enabled: boolean;
  connector?: string | null;
}

export const computerUseApi = {
  status: () => request<ComputerUseStatus>("/computer-use/status"),
  requestPermissions: () =>
    request<void>("/computer-use/permissions/request", { method: "POST" }),
  openPermission: (permission: ComputerUsePermission) =>
    request<void>("/computer-use/permissions/open", {
      method: "POST",
      body: JSON.stringify({ permission }),
    }),
  getAgent: (agentId: string) =>
    request<AgentComputerUse>(
      `/agents/${encodeURIComponent(agentId)}/computer-use`,
    ),
  setAgent: (agentId: string, enabled: boolean) =>
    request<AgentComputerUse>(
      `/agents/${encodeURIComponent(agentId)}/computer-use`,
      { method: "PUT", body: JSON.stringify({ enabled }) },
    ),
};
