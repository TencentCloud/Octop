import i18n from "@/i18n";
import { requestStream } from "../request";
import { apiErrorMessage } from "@/utils/apiError";
import { request, getAuthToken } from "../request";

export interface DesktopStatusResponse {
  ok: boolean;
  desktop_supported: boolean;
  setup_state: string;
  platform: string;
  display: string | null;
  reason: string;
  install_script: string;
  start_command: string;
  geometry: string;
  permissions_needed: string[];
  vnc_localhost_only?: boolean | null;
  active_sessions?: number;
  session_limit?: number;
  native_capture?: boolean;
}

function streamDesktopSse(
  path: string,
  onLog: (line: string) => void,
  onDone: (success: boolean) => void,
): AbortController {
  const controller = new AbortController();
  const token = getAuthToken();

  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  requestStream(path, {
    method: "POST",
    headers,
    signal: controller.signal,
  })
    .then(async (res) => {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const payload = JSON.parse(line.slice(6)) as {
              done?: boolean;
              success?: boolean;
              log?: string;
              error?: string;
            };
            if (payload.done) {
              if (payload.log !== undefined) {
                onLog(payload.log);
              } else if (payload.error) {
                onLog(payload.error);
              }
              onDone(Boolean(payload.success));
              return;
            }
            if (payload.log !== undefined) {
              onLog(payload.log);
            }
          } catch {
            // ignore parse errors
          }
        }
      }
      onDone(false);
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) {
        onLog(apiErrorMessage(error, "Request failed", i18n.t));
        onDone(false);
      }
    });

  return controller;
}

export const desktopApi = {
  status: () =>
    request<DesktopStatusResponse>("/desktop/status", { cache: "no-store" }),

  setGeometry: (geometry: string) =>
    request<{ ok: boolean; geometry: string; width: number; height: number }>(
      "/desktop/geometry",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ geometry }),
      },
    ),

  installDesktop: (
    onLog: (line: string) => void,
    onDone: (success: boolean) => void,
  ): AbortController => streamDesktopSse("/desktop/install", onLog, onDone),

  uninstallDesktop: (
    onLog: (line: string) => void,
    onDone: (success: boolean) => void,
  ): AbortController => streamDesktopSse("/desktop/uninstall", onLog, onDone),
};
