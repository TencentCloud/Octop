import { request } from "../request";

export type ComputerUsePermission = "accessibility" | "screenRecording";

export type ComputerUseTarget = "local" | "remote";

export interface ComputerUseDesktop {
  /** local: the session Octop runs in. remote: Octop's virtual remote desktop. */
  id: ComputerUseTarget;
  display: string;
  /** Someone is viewing it on the remote desktop page now. */
  connected: boolean;
}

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
  /** Linux only: the X display computer use operates. */
  display?: string | null;
  /** Linux only: true when that display is Octop's virtual remote desktop. */
  remote_desktop?: boolean | null;
  /** Linux only: desktops it can reach; two mean the user picks one. */
  desktops?: ComputerUseDesktop[];
  /** Linux only: the user's pick; null means automatic. */
  target?: ComputerUseTarget | null;
  /** Linux only: "desktop" (no display) or "at-spi2-core". */
  missing_components?: string[];
  error?: string | null;
}

export interface ComputerUseInstallResult {
  ok: boolean;
  already_installed: boolean;
  install_command: string;
  status: ComputerUseStatus;
  error?: string | null;
}

export interface AgentComputerUse {
  enabled: boolean;
  skill_enabled: boolean;
  connector?: string | null;
}

export const computerUseApi = {
  status: () => request<ComputerUseStatus>("/computer-use/status"),
  install: () =>
    request<ComputerUseInstallResult>("/computer-use/install", {
      method: "POST",
    }),
  requestPermissions: () =>
    request<void>("/computer-use/permissions/request", { method: "POST" }),
  openPermission: (permission: ComputerUsePermission) =>
    request<void>("/computer-use/permissions/open", {
      method: "POST",
      body: JSON.stringify({ permission }),
    }),
  setTarget: (target: ComputerUseTarget) =>
    request<ComputerUseStatus>("/computer-use/target", {
      method: "PUT",
      body: JSON.stringify({ target }),
    }),
  getAgent: (agentId: string) =>
    request<AgentComputerUse>(
      `/agents/${encodeURIComponent(agentId)}/computer-use`,
    ),
  setAgent: (agentId: string, enabled: boolean) =>
    request<AgentComputerUse>(
      `/agents/${encodeURIComponent(agentId)}/computer-use`,
      {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      },
    ),
};
