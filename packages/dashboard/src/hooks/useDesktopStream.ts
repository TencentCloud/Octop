import { useEffect, useState } from "react";
import { getAuthToken } from "../api/request";
import { resolveWsUrl } from "../utils/desktopWsUrl";

export type DesktopStreamState =
  | "idle"
  | "connecting"
  | "reconnecting"
  | "streaming"
  | "stopped"
  | "error";

export interface DesktopStreamOptions {
  monitor?: number;
  quality?: number;
  maxFps?: number;
}

export interface DesktopStreamError {
  code?: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface DesktopActionResult {
  action: string;
  ok: boolean;
}

interface DesktopStreamCallbacks {
  onFrame: (base64Data: string, width: number, height: number) => void;
  onStatusChange?: (status: DesktopStreamState) => void;
  onError?: (error: DesktopStreamError) => void;
  onActionResult?: (result: DesktopActionResult) => void;
}

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_BASE_MS = 1000;

function buildWsUrl(): string {
  return resolveWsUrl("/api/desktop-stream/ws");
}

function closeSocket(ws: WebSocket): Promise<void> {
  if (ws.readyState >= WebSocket.CLOSING) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const finish = () => {
      ws.removeEventListener("close", finish);
      resolve();
    };
    ws.addEventListener("close", finish);
    ws.close();
    window.setTimeout(finish, 3000);
  });
}

function createDesktopStreamController(
  onStatusChange: (status: DesktopStreamState) => void,
) {
  let ws: WebSocket | null = null;
  let callbacks: DesktopStreamCallbacks | null = null;
  let options: DesktopStreamOptions = { quality: 80, maxFps: 10 };
  let status: DesktopStreamState = "idle";
  let connectGen = 0;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let manualStop = false;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const updateStatus = (s: DesktopStreamState) => {
    status = s;
    onStatusChange(s);
    callbacks?.onStatusChange?.(s);
  };

  const scheduleReconnect = () => {
    if (manualStop || !callbacks) return;
    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      updateStatus("error");
      return;
    }
    const attempt = reconnectAttempts;
    reconnectAttempts += 1;
    updateStatus("reconnecting");
    clearReconnectTimer();
    reconnectTimer = setTimeout(
      () => {
        reconnectTimer = null;
        openConnection(true);
      },
      RECONNECT_BASE_MS * 2 ** attempt,
    );
  };

  const openConnection = (isReconnect: boolean) => {
    if (!isReconnect) {
      manualStop = false;
      reconnectAttempts = 0;
      clearReconnectTimer();
    }
    updateStatus(isReconnect ? "reconnecting" : "connecting");

    const gen = ++connectGen;
    const opts = options;

    void (async () => {
      const prev = ws;
      if (prev) {
        await closeSocket(prev);
        if (gen !== connectGen) return;
      }

      const socket = new WebSocket(buildWsUrl());
      ws = socket;

      socket.onopen = () => {
        if (gen !== connectGen) return;
        socket.send(
          JSON.stringify({
            type: "start",
            token: getAuthToken(),
            monitor: opts.monitor ?? 0,
            quality: opts.quality ?? 80,
            max_fps: opts.maxFps ?? 10,
          }),
        );
      };

      socket.onmessage = (ev) => {
        if (gen !== connectGen) return;
        try {
          const msg = JSON.parse(ev.data as string) as {
            type: string;
            data?: string;
            message?: string;
            code?: string;
            details?: Record<string, unknown>;
            width?: number;
            height?: number;
            action?: string;
            ok?: boolean;
          };
          if (msg.type === "frame" && msg.data) {
            reconnectAttempts = 0;
            callbacks?.onFrame(msg.data, msg.width ?? 0, msg.height ?? 0);
            if (status !== "streaming") {
              updateStatus("streaming");
            }
          } else if (msg.type === "action_result" && msg.action) {
            callbacks?.onActionResult?.({
              action: msg.action,
              ok: Boolean(msg.ok),
            });
          } else if (msg.type === "error") {
            const err = {
              code: msg.code,
              message: msg.message ?? "Unknown error",
              details: msg.details,
            };
            if (reconnectAttempts + 1 >= MAX_RECONNECT_ATTEMPTS) {
              callbacks?.onError?.(err);
              updateStatus("error");
            } else {
              scheduleReconnect();
            }
          }
        } catch {
          // ignore
        }
      };

      socket.onerror = () => {
        if (gen !== connectGen) return;
        if (reconnectAttempts + 1 >= MAX_RECONNECT_ATTEMPTS) {
          updateStatus("error");
        } else {
          scheduleReconnect();
        }
      };

      socket.onclose = () => {
        if (gen !== connectGen) return;
        if (manualStop) return;
        if (status === "error") return;
        if (status !== "stopped" && status !== "idle") {
          updateStatus("stopped");
          scheduleReconnect();
        }
      };
    })();
  };

  const connect = (
    nextCallbacks: DesktopStreamCallbacks,
    nextOptions: DesktopStreamOptions = {},
  ) => {
    callbacks = nextCallbacks;
    options = {
      monitor: nextOptions.monitor ?? options.monitor ?? 0,
      quality: nextOptions.quality ?? options.quality ?? 80,
      maxFps: nextOptions.maxFps ?? options.maxFps ?? 10,
    };
    openConnection(false);
  };

  const reconnect = () => {
    if (!callbacks) return;
    manualStop = false;
    reconnectAttempts = 0;
    openConnection(false);
  };

  const sendEvent = (event: Record<string, unknown>): boolean => {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(event));
    return true;
  };

  const stop = () => {
    manualStop = true;
    clearReconnectTimer();
    sendEvent({ type: "stop" });
    updateStatus("stopped");
  };

  const disconnect = () => {
    manualStop = true;
    clearReconnectTimer();
    connectGen += 1;
    const socket = ws;
    ws = null;
    socket?.close();
    updateStatus("idle");
  };

  const dispose = () => {
    manualStop = true;
    clearReconnectTimer();
    connectGen += 1;
    ws?.close();
  };

  return { connect, reconnect, sendEvent, stop, disconnect, dispose };
}

export function useDesktopStream() {
  const [status, setStatus] = useState<DesktopStreamState>("idle");
  const [controller] = useState(() => createDesktopStreamController(setStatus));

  useEffect(() => () => controller.dispose(), [controller]);

  return {
    status,
    connect: controller.connect,
    reconnect: controller.reconnect,
    sendEvent: controller.sendEvent,
    stop: controller.stop,
    disconnect: controller.disconnect,
  };
}
