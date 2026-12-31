import {
  useState,
  useEffect,
  useEffectEvent,
  useRef,
  useCallback,
} from "react";
import api from "../api";
import { bridgeApi } from "../api/modules/bridge";
import { getWsUrl } from "../api/config";
import { getAuthToken } from "../api/request";
import type { BrowserSession, DisplayEnvironment } from "../api/types/browser";
import { resolveBrowserProfile } from "../utils/browserProfile";
import { useCurrentUser } from "./useCurrentUser";

/**
 * Session update event pushed over WebSocket from the backend.
 */
interface SessionUpdateEvent {
  type: "session_update";
  session_id: string;
  conversation_id: string;
  state: string;
  control_owner: "agent" | "user";
  current_url: string;
  channel_source: string;
}

export interface BrowserSessionState {
  /** The session bound to the current conversation (if any). */
  session: BrowserSession | null;
  /** Shorthand for session.session_id. */
  sessionId: string | null;
  /** Current session state (idle, awaiting_user_auth, etc.). */
  state: string;
  /** Who has control — agent or user. */
  controlOwner: "agent" | "user";
  /** The page URL the browser is currently on. */
  currentUrl: string;
  /** Desktop or headless-server. */
  environment: DisplayEnvironment;
  /** Whether the WebSocket is connected and receiving events. */
  isConnected: boolean;
  /** Force a one-shot HTTP refresh (e.g. after WS reconnect). */
  refresh: () => Promise<void>;
}

/**
 * Unified hook for tracking browser session state.
 *
 * - On mount, makes a single HTTP GET to seed state.
 * - Opens a lightweight WebSocket to `/browser-stream/ws` (or the Bridge
 *   relay when ``bridgeConnectionId`` is set) to receive ``session_update``.
 * - When `conversationId` changes, re-fetches via HTTP.
 * - Auto-reconnects on WS disconnect with exponential backoff.
 *
 * Pass `enabled: false` to disable all activity (no HTTP fetch, no WS
 * connection).  This lets callers unconditionally invoke the hook while
 * respecting a feature flag without violating the Rules of Hooks.
 *
 * This replaces the 3–5 s polling in Chat, BrowserWorkspace, and
 * RemoteBrowser pages.
 */
export function useBrowserSessionState(
  conversationId?: string,
  enabled = true,
  bridgeConnectionId?: string | null,
): BrowserSessionState {
  const currentUser = useCurrentUser();
  const localProfile = resolveBrowserProfile(currentUser?.id);
  // Peer harness uses the connection-owner profile on the remote instance;
  // local user-{id} must not filter peer session_update events.
  const browserProfile = bridgeConnectionId ? null : localProfile;
  const active =
    enabled && (bridgeConnectionId != null || browserProfile != null);
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [environment, setEnvironment] =
    useState<DisplayEnvironment>("headless-server");
  const [isConnected, setIsConnected] = useState(false);

  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  // ── HTTP fetch (initial + fallback) ──────────────────────────────────

  const fetchSessions = useCallback(async () => {
    try {
      const resp = bridgeConnectionId
        ? await bridgeApi.getBrowserSessions(bridgeConnectionId)
        : await api.getSessions();
      if (unmountedRef.current) return;
      if (resp.ok) {
        setEnvironment(resp.environment);
        if (resp.sessions.length > 0) {
          const sorted = [...resp.sessions].sort(
            (a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0),
          );
          setSession(sorted[0]);
        } else {
          setSession(null);
        }
      }
    } catch {
      // octop-browser / bridge tunnel may be unavailable — ignore
    }
  }, [bridgeConnectionId]);

  const readConversationId = useEffectEvent(() => conversationId);

  // ── WebSocket lifecycle ──────────────────────────────────────────────

  // Initial HTTP fetch + WS connect
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;

    const scheduleReconnect = () => {
      if (disposed) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), 16000);
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(connectWs, delay);
    };

    const connectWs = () => {
      if (disposed) return;
      if (!bridgeConnectionId && !browserProfile) return;

      if (ws) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        ws = null;
      }

      const token = getAuthToken();
      const params = new URLSearchParams({
        width: "1",
        height: "1",
        listen_only: "1",
      });
      if (token) params.set("token", token);
      const wsPath = bridgeConnectionId
        ? `/bridge/connections/${encodeURIComponent(bridgeConnectionId)}/browser-stream/ws`
        : "/browser-stream/ws";
      const wsUrl = `${getWsUrl(wsPath)}?${params.toString()}`;

      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        // Protocol requires a ``start`` frame within 15s or the server closes
        // the socket — omitting it caused a reconnect storm (issue #225).
        try {
          socket.send(
            JSON.stringify({
              type: "start",
              url: "",
              width: 1,
              height: 1,
              reuse_session: true,
              ...(browserProfile ? { session_id: browserProfile } : {}),
            }),
          );
        } catch {
          scheduleReconnect();
          return;
        }
        setIsConnected(true);
        reconnectAttempt = 0;
        // Compensate: fetch once after reconnect to cover missed events
        void fetchSessions();
      };

      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as SessionUpdateEvent & {
            type: string;
          };
          if (msg.type === "session_update") {
            // Local: scoped to the authenticated user's profile.
            // Bridge: accept peer session_update as-is (profile ids differ).
            const cid = readConversationId();
            const shared =
              bridgeConnectionId != null ||
              msg.session_id === browserProfile ||
              msg.conversation_id === browserProfile;
            if (!cid || shared || msg.conversation_id === cid) {
              setSession((prev) => {
                if (!prev) {
                  return {
                    session_id: msg.session_id,
                    profile_name: browserProfile ?? msg.session_id,
                    conversation_id: msg.conversation_id,
                    channel_source: msg.channel_source,
                    state: msg.state,
                    control_owner: msg.control_owner,
                    current_url: msg.current_url,
                    created_at: Date.now(),
                    last_activity_at: Date.now(),
                  };
                }
                if (prev.session_id !== msg.session_id) {
                  return prev;
                }
                if (
                  prev.state === msg.state &&
                  prev.control_owner === msg.control_owner &&
                  prev.current_url === msg.current_url
                ) {
                  return prev;
                }
                return {
                  ...prev,
                  state: msg.state,
                  control_owner: msg.control_owner,
                  current_url: msg.current_url,
                };
              });
            }
          }
          // Ignore other message types (frame, status, tabs, ping, etc.)
        } catch {
          // Non-JSON or irrelevant — ignore
        }
      };

      socket.onerror = () => {
        setIsConnected(false);
      };

      socket.onclose = () => {
        setIsConnected(false);
        if (ws === socket) ws = null;
        if (!disposed) {
          scheduleReconnect();
        }
      };

      ws = socket;
    };

    void fetchSessions();
    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        ws = null;
      }
    };
  }, [active, browserProfile, bridgeConnectionId, fetchSessions]);

  // Re-fetch when conversationId changes
  useEffect(() => {
    if (!active) return;
    void fetchSessions();
  }, [active, conversationId, fetchSessions]);

  return {
    session,
    sessionId: session?.session_id ?? null,
    state: session?.state ?? "idle",
    controlOwner: session?.control_owner ?? "agent",
    currentUrl: session?.current_url ?? "",
    environment,
    isConnected,
    refresh: fetchSessions,
  };
}
