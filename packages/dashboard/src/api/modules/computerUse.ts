import { bridgeAgentHeaders, request, requestBlob } from "../request";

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

export const computerUseApi = {
  /** With a cloud expert's id, this and `screen` ask the Octop it lives on. */
  status: (agentId?: string | null) =>
    request<ComputerUseStatus>("/computer-use/status", {
      headers: bridgeAgentHeaders(agentId),
    }),
  /** Picture of the desktop computer use operates. */
  screen: (agentId: string, signal?: AbortSignal) =>
    requestBlob("/computer-use/screen", {
      headers: bridgeAgentHeaders(agentId),
      signal,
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
};
