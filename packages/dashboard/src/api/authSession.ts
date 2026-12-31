import { readErrorBody } from "./responseError";
import { isLocalDesktopUser, renewDesktopSession } from "./desktopSession";
import { queryClient } from "../query/queryClient";
import i18n from "../i18n";
import { markNavigatingAway } from "../utils/reloadOnStaleChunk";

const AUTH_TOKEN_KEY = "auth_token";
/** sessionStorage handoff for SSO redirects / popups (default = remember). */
const AUTH_REMEMBER_PREF_KEY = "auth_remember_pref";

/**
 * Fired when the session is no longer valid. Cancelable: a listener inside the
 * React tree calls ``preventDefault()`` to route to /login itself, which keeps
 * the SPA alive instead of tearing the document down mid-render.
 */
export const UNAUTHORIZED_EVENT = "octop:unauthorized";
/** Fired when an agent-scoped API request is forbidden. */
export const FORBIDDEN_EVENT = "octop:forbidden";

/** Response header used by the server for JWT sliding renewal. */
export const ACCESS_TOKEN_RESPONSE_HEADER = "X-Octop-Access-Token";

/** Quiet error thrown when setup lockdown blocks a non-wizard API call. */
export class SetupRequiredError extends Error {
  constructor() {
    super("Setup required");
    this.name = "SetupRequiredError";
  }
}

let _setupRequiredKnown = false;

export function markSetupRequired(): void {
  _setupRequiredKnown = true;
}

export function clearSetupRequired(): void {
  _setupRequiredKnown = false;
}

export function isSetupRequiredKnown(): boolean {
  return _setupRequiredKnown;
}

export function setRememberLoginPreference(remember: boolean): void {
  sessionStorage.setItem(AUTH_REMEMBER_PREF_KEY, remember ? "1" : "0");
}

export function getRememberLoginPreference(): boolean {
  return sessionStorage.getItem(AUTH_REMEMBER_PREF_KEY) !== "0";
}

export function isSessionOnlyAuth(): boolean {
  return (
    sessionStorage.getItem(AUTH_TOKEN_KEY) != null &&
    localStorage.getItem(AUTH_TOKEN_KEY) == null
  );
}

export function setAuthToken(token: string, remember: boolean = true) {
  if (remember) {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
  } else {
    sessionStorage.setItem(AUTH_TOKEN_KEY, token);
    localStorage.removeItem(AUTH_TOKEN_KEY);
  }
  clearSetupRequired();
}

export function getAuthToken(): string {
  return (
    localStorage.getItem(AUTH_TOKEN_KEY) ||
    sessionStorage.getItem(AUTH_TOKEN_KEY) ||
    ""
  );
}

export function clearAuthToken() {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_REMEMBER_PREF_KEY);
  localStorage.removeItem("octop:active-agent");
  setActiveAgentId(null);
  queryClient.clear();
}

export function applyRenewedAccessToken(response: Response): void {
  const renewed = response.headers.get(ACCESS_TOKEN_RESPONSE_HEADER);
  if (renewed) {
    setAuthToken(renewed, !isSessionOnlyAuth());
  }
}

let _redirectingToSetup = false;

function isGuestShellPath(path: string): boolean {
  return (
    path.startsWith("/setup") ||
    path.startsWith("/login") ||
    path.startsWith("/invite") ||
    /(?:^|\/)share\/[^/]+/.test(path)
  );
}

function handleSetupRequired(): void {
  markSetupRequired();
  if (_redirectingToSetup) return;
  if (isGuestShellPath(window.location.pathname)) {
    return;
  }
  _redirectingToSetup = true;
  window.location.replace("/setup");
}

function isSetupApiPath(path: string): boolean {
  return path === "/setup/status" || path.startsWith("/setup/");
}

export function assertNotSetupLocked(path: string): void {
  if (_setupRequiredKnown && !isSetupApiPath(path)) {
    handleSetupRequired();
    throw new SetupRequiredError();
  }
}

export async function check503ForSetupRequired(
  path: string,
  response: Response,
): Promise<boolean> {
  if (response.status !== 503) return false;
  let body: unknown = null;
  try {
    body = await readErrorBody(response);
  } catch {
    return false;
  }
  if (
    body &&
    typeof body === "object" &&
    (body as Record<string, unknown>).setup_required === true
  ) {
    markSetupRequired();
    clearAuthToken();
    if (!isSetupApiPath(path)) {
      handleSetupRequired();
    }
    return true;
  }
  return false;
}

let activeAgentId: string | null = null;

export function setActiveAgentId(id: string | null) {
  activeAgentId = id;
}

export function getActiveAgentId(): string | null {
  return activeAgentId;
}

export function bridgeAgentHeaders(
  agentId?: string | null,
): Record<string, string> | undefined {
  const id = (agentId ?? "").trim();
  if (!id) return undefined;
  return { "X-Octop-Agent-Id": id };
}

export function isAgentScopedPath(path: string): boolean {
  if (/^\/agents\/[^/]+(\/|$)/.test(path)) return true;
  if (path.startsWith("/mbti/")) return true;
  if (path === "/cron/settings") return true;
  if (path === "/subagent-catalog" || path.startsWith("/subagent-catalog/")) {
    return true;
  }
  return false;
}

export function buildHeaders(path: string, extra?: HeadersInit): HeadersInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Accept-Language": i18n.language?.startsWith("zh") ? "zh" : "en",
  };

  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (extra) {
    const extraEntries =
      extra instanceof Headers
        ? Array.from(extra.entries())
        : Array.isArray(extra)
          ? extra
          : Object.entries(extra);
    for (const [k, v] of extraEntries) {
      headers[k] = String(v);
    }
  }

  if (
    activeAgentId &&
    isAgentScopedPath(path) &&
    !headers["X-Octop-Agent-Id"]
  ) {
    headers["X-Octop-Agent-Id"] = activeAgentId;
  }

  return headers;
}

export function buildAuthHeaders(path: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Accept-Language": i18n.language?.startsWith("zh") ? "zh" : "en",
  };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (
    activeAgentId &&
    isAgentScopedPath(path) &&
    !headers["X-Octop-Agent-Id"]
  ) {
    headers["X-Octop-Agent-Id"] = activeAgentId;
  }
  return headers;
}

let _redirectingToLogin = false;

const SESSION_UNAUTHORIZED_CODES = new Set([
  "AUTH_FAILED",
  "MISSING_CREDENTIALS",
  "TOKEN_EXPIRED",
]);

function handleUnauthorized(): void {
  if (_redirectingToLogin) return;
  if (isGuestShellPath(window.location.pathname)) return;
  _redirectingToLogin = true;

  const takenOver = !window.dispatchEvent(
    new CustomEvent(UNAUTHORIZED_EVENT, { cancelable: true }),
  );
  if (takenOver) return;

  markNavigatingAway();
  window.location.replace("/login");
}

async function errorCodeOf(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.clone().json()) as {
      error?: { code?: string };
    };
    const code = body?.error?.code;
    return typeof code === "string" && code.trim() ? code : undefined;
  } catch {
    return undefined;
  }
}

export async function throwIfUnauthorized(
  path: string,
  response: Response,
): Promise<void> {
  if (response.status !== 401 || path.startsWith("/auth/")) {
    return;
  }
  const code = await errorCodeOf(response);
  if (
    code &&
    !SESSION_UNAUTHORIZED_CODES.has(code) &&
    !path.startsWith("/setup/")
  ) {
    return;
  }
  clearAuthToken();
  handleUnauthorized();
  let message = "Unauthorized";
  if (path.startsWith("/setup/")) {
    try {
      const body = (await readErrorBody(response)) as {
        error?: { message?: string };
      };
      if (body?.error?.message) {
        message = body.error.message;
      }
    } catch {
      /* keep generic message */
    }
  }
  throw new Error(message);
}

export async function retryWithDesktopSession(
  path: string,
  url: string,
  options: RequestInit,
  response: Response,
): Promise<Response | null> {
  if (response.status !== 401) return null;
  if (path.startsWith("/auth/login") || path.startsWith("/auth/device/")) {
    return null;
  }
  const code = await errorCodeOf(response);
  if (code && !SESSION_UNAUTHORIZED_CODES.has(code)) return null;
  const current = getAuthToken();
  if (current && !isLocalDesktopUser(current)) return null;
  const issued = await renewDesktopSession();
  if (!issued?.access_token || !isLocalDesktopUser(issued.access_token)) {
    return null;
  }
  setAuthToken(issued.access_token, !isSessionOnlyAuth());
  return fetch(url, {
    ...options,
    headers: buildHeaders(path, options.headers),
  });
}
