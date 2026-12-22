import {
  ApiResponseError,
  readErrorBody,
  responseError,
} from "./responseError";
import { getApiUrl } from "./config";
import {
  isLocalDesktopUser,
  registerDeviceSession,
  renewDesktopSession,
} from "./desktopSession";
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

/** Session flag: backend reported no admin yet (setup lockdown active). */
let _setupRequiredKnown = false;

/** Mark that first-run setup is still required (skips further locked APIs). */
export function markSetupRequired(): void {
  _setupRequiredKnown = true;
}

/** Clear the setup-lockdown short-circuit (after admin exists / login). */
export function clearSetupRequired(): void {
  _setupRequiredKnown = false;
}

/** Whether this tab already knows setup lockdown is active. */
export function isSetupRequiredKnown(): boolean {
  return _setupRequiredKnown;
}

/** Stash the login-page "remember me" choice for SSO redirects / popups. */
export function setRememberLoginPreference(remember: boolean): void {
  sessionStorage.setItem(AUTH_REMEMBER_PREF_KEY, remember ? "1" : "0");
}

/** Read the stashed remember preference (defaults to true). */
export function getRememberLoginPreference(): boolean {
  return sessionStorage.getItem(AUTH_REMEMBER_PREF_KEY) !== "0";
}

/**
 * Whether the current token is session-only (not "remember me").
 * Session-only tokens live in ``sessionStorage`` so a new tab does not
 * share — or erase — another tab's login.
 */
export function isSessionOnlyAuth(): boolean {
  return (
    sessionStorage.getItem(AUTH_TOKEN_KEY) != null &&
    localStorage.getItem(AUTH_TOKEN_KEY) == null
  );
}

/**
 * Save JWT token. When ``remember`` is false the token is kept in
 * ``sessionStorage`` (cleared when the tab/window closes). SSO popups must
 * post the token back to the opener — ``sessionStorage`` is not shared.
 */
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

/** Get JWT token from localStorage or (session-only) sessionStorage. */
export function getAuthToken(): string {
  return (
    localStorage.getItem(AUTH_TOKEN_KEY) ||
    sessionStorage.getItem(AUTH_TOKEN_KEY) ||
    ""
  );
}

/** Remove JWT token from both storages. */
export function clearAuthToken() {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_REMEMBER_PREF_KEY);
  localStorage.removeItem("octop:active-agent");
  setActiveAgentId(null);
}

/** Persist a sliding-renewed access token from an API response, if present. */
export function applyRenewedAccessToken(response: Response): void {
  const renewed = response.headers.get(ACCESS_TOKEN_RESPONSE_HEADER);
  if (renewed) {
    setAuthToken(renewed, !isSessionOnlyAuth());
  }
}

let _redirectingToSetup = false;

/** Login, setup, invites, and read-only share links stay outside the app shell. */
function isGuestShellPath(path: string): boolean {
  return (
    path.startsWith("/setup") ||
    path.startsWith("/login") ||
    path.startsWith("/invite") ||
    /(?:^|\/)share\/[^/]+/.test(path)
  );
}

/**
 * Hard-redirect once when the backend reports the wizard isn't done.
 * The flag prevents N parallel API calls from each issuing a navigate.
 */
function handleSetupRequired(): void {
  markSetupRequired();
  if (_redirectingToSetup) return;
  // Already on a public bootstrap route — a 503 from a background prefetch
  // must not reload the page or we loop forever.
  if (isGuestShellPath(window.location.pathname)) {
    return;
  }
  _redirectingToSetup = true;
  // Full reload drops any in-flight React state.
  window.location.replace("/setup");
}

/** Wizard endpoints stay reachable while lockdown is active. */
function isSetupApiPath(path: string): boolean {
  return path === "/setup/status" || path.startsWith("/setup/");
}

/**
 * Skip the network when this tab already knows setup lockdown is on.
 * Avoids stampeding ``/api/agents`` etc. after the first 503 / status probe.
 */
function assertNotSetupLocked(path: string): void {
  if (_setupRequiredKnown && !isSetupApiPath(path)) {
    handleSetupRequired();
    throw new SetupRequiredError();
  }
}

/**
 * Inspect a response for the lockdown signal (503 + body
 * `{setup_required: true}`) and trigger a one-shot navigate to /setup.
 *
 * Returns ``true`` when the response matched and the caller should
 * abort the normal success/error path. The wizard's own ``/setup/*``
 * calls are exempt to avoid redirect loops.
 */
async function check503ForSetupRequired(
  path: string,
  response: Response,
): Promise<boolean> {
  if (response.status !== 503) return false;
  let body: unknown = null;
  try {
    body = await readErrorBody(response);
  } catch {
    /* not JSON — fall through to the standard error path. */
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

/**
 * Active agent id — populated by ``AgentProvider`` in ``context/AgentContext.tsx``
 * whenever the user picks a new agent in the top-bar switcher. Stored at
 * module scope so plain functions like ``request()`` can read it without
 * threading a context through every call site.
 *
 * The value is ALSO mirrored to ``localStorage["octop:active-agent"]`` by
 * the provider — but the source of truth at request time is this variable
 * so reactions stay synchronous.
 */
let activeAgentId: string | null = null;

/** Setter used by AgentProvider; also clears when ``null``. */
export function setActiveAgentId(id: string | null) {
  activeAgentId = id;
}

/** Read the active agent id (e.g. from non-React code). */
export function getActiveAgentId(): string | null {
  return activeAgentId;
}

/**
 * Optional ``X-Octop-Agent-Id`` for caller-opted header tunnels (composer
 * GETs, connector lists). Do not auto-attach these on settings pages.
 */
export function bridgeAgentHeaders(
  agentId?: string | null,
): Record<string, string> | undefined {
  const id = (agentId ?? "").trim();
  if (!id) return undefined;
  return { "X-Octop-Agent-Id": id };
}

/**
 * Decide whether a request path is "agent-scoped" — i.e. talking to a
 * concrete agent's resource — and therefore should carry the
 * ``X-Octop-Agent-Id`` header. Health, admin, auth, setup, providers, and
 * personas don't need it.
 *
 * Composer / knowledge / browser host GETs are NOT auto-scoped: those
 * settings pages must keep talking to this instance. Callers that need a
 * remote hop pass ``bridgeAgentHeaders(agentId)`` explicitly.
 */
function isAgentScopedPath(path: string): boolean {
  // Match `/agents/<id>/...` (one trailing segment after the id).
  // The path passed to request() is stripped of the /api prefix.
  if (/^\/agents\/[^/]+(\/|$)/.test(path)) return true;
  // MBTI endpoints that read/write the active agent's persona config.
  if (/^\/mbti\//.test(path)) return true;
  if (path === "/cron/settings") return true;
  if (path === "/subagent-catalog" || path.startsWith("/subagent-catalog/")) {
    return true;
  }
  return false;
}

function buildHeaders(
  path: string,
  extra?: HeadersInit,
  body?: BodyInit | null,
): Headers {
  const formData = typeof FormData !== "undefined" && body instanceof FormData;
  // ``Headers`` compares names case-insensitively, so defaults, caller
  // overrides, and removals behave the same for any spelling.
  const headers = new Headers({
    "Accept-Language": i18n.language?.startsWith("zh") ? "zh" : "en",
  });

  // Apply the global JWT first; the caller's `extra` (including a
  // wizard token) can still override it below.
  const token = getAuthToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  // Caller-supplied headers win — needed so the setup wizard can pass
  // its short-TTL Bearer without being stomped by a stale localStorage
  // JWT.
  if (extra) {
    new Headers(extra).forEach((value, key) => {
      headers.set(key, value);
    });
  }

  if (formData) {
    // A caller-supplied type without a boundary still prevents the browser
    // from generating one, so drop it for FormData after merging extras.
    headers.delete("Content-Type");
  } else if (!headers.has("Content-Type")) {
    // Default to JSON unless the caller supplied a Content-Type.
    headers.set("Content-Type", "application/json");
  }

  if (
    activeAgentId &&
    isAgentScopedPath(path) &&
    !headers.get("X-Octop-Agent-Id")
  ) {
    headers.set("X-Octop-Agent-Id", activeAgentId);
  }

  return headers;
}

/**
 * Build auth-only headers (no Content-Type — let the browser set it for FormData).
 */
function buildAuthHeaders(path: string): Record<string, string> {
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

/** 401 codes that mean this Octop session is no longer valid. */
const SESSION_UNAUTHORIZED_CODES = new Set([
  "AUTH_FAILED",
  "MISSING_CREDENTIALS",
  "TOKEN_EXPIRED",
]);

/**
 * Send the user to the login screen exactly once, no matter how many parallel
 * requests report an expired session.
 */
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

/**
 * Handle 401 responses: clear token, redirect to login, and throw.
 * Shared by request(), requestBlob(), and requestUpload().
 */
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

async function throwIfUnauthorized(
  path: string,
  response: Response,
): Promise<void> {
  if (response.status !== 401 || path.startsWith("/auth/")) {
    return;
  }
  const code = await errorCodeOf(response);
  // Business 401s (peer login, etc.) are not a dead local session.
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

/**
 * Retry a 401 once with a JWT minted by the desktop shell.
 *
 * A desktop user has no password to type, so an expired session used to be a
 * dead end. The shell holds a device credential and can issue a new token; on
 * the web this returns null immediately and the caller falls through to the
 * ordinary login redirect.
 */
async function retryWithDesktopSession(
  path: string,
  url: string,
  options: RequestInit,
  response: Response,
): Promise<Response | null> {
  if (response.status !== 401) return null;
  // A rejected login is a credential problem, not an expired session.
  if (path.startsWith("/auth/login") || path.startsWith("/auth/device/")) {
    return null;
  }
  // Business 401s (peer login, setup guards) would only be retried in vain.
  const code = await errorCodeOf(response);
  if (code && !SESSION_UNAUTHORIZED_CODES.has(code)) return null;
  const current = getAuthToken();
  // A password account's expired token must land on the login page. Only the
  // desktop local user is renewed in place.
  if (current && !isLocalDesktopUser(current)) return null;
  const issued = await renewDesktopSession();
  if (!issued?.access_token || !isLocalDesktopUser(issued.access_token)) {
    return null;
  }
  setAuthToken(issued.access_token, !isSessionOnlyAuth());
  return fetch(url, {
    ...options,
    headers: buildHeaders(path, options.headers, options.body),
  });
}

export async function request<T = unknown>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);

  const headers = buildHeaders(path, options.headers, options.body);

  let response = await fetch(url, {
    ...options,
    headers,
  });

  const retried = await retryWithDesktopSession(path, url, options, response);
  if (retried) response = retried;

  if (await check503ForSetupRequired(path, response)) {
    throw new SetupRequiredError();
  }

  await throwIfUnauthorized(path, response);
  applyRenewedAccessToken(response);
  // Desktop: bind the shell's device credential the first chance we get, so the
  // next cold start can renew instead of landing on /login.
  if (response.ok) void registerDeviceSession(getAuthToken());

  if (!response.ok) {
    if (response.status === 403 && isAgentScopedPath(path)) {
      window.dispatchEvent(
        new CustomEvent(FORBIDDEN_EVENT, { detail: { path } }),
      );
    }
    throw await responseError(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return (await response.text()) as unknown as T;
  }

  return (await response.json()) as T;
}

/**
 * Download a binary resource as a Blob.
 *
 * ``onProgress`` (when the server sends ``Content-Length``) streams the body
 * and reports ``(loaded, total)`` in bytes — used by the PDF preview's
 * download progress bar.
 */
export async function requestBlob(
  path: string,
  options: RequestInit = {},
  onProgress?: (loaded: number, total: number) => void,
): Promise<Blob> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);
  const headers = buildAuthHeaders(path);
  const response = await fetch(url, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string>) },
  });

  if (await check503ForSetupRequired(path, response)) {
    throw new SetupRequiredError();
  }

  await throwIfUnauthorized(path, response);
  applyRenewedAccessToken(response);

  if (!response.ok) {
    throw await responseError(response);
  }

  const total = Number(response.headers.get("content-length")) || 0;
  if (onProgress && total > 0 && response.body) {
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value as unknown as BlobPart);
        loaded += value.byteLength;
        onProgress(loaded, total);
      }
    }
    return new Blob(chunks);
  }

  return response.blob();
}

/**
 * Authenticated GET returning both the response Blob and response Headers
 * (e.g. for reading export truncation metadata headers).
 */
export async function requestBlobWithHeaders(
  path: string,
  options: RequestInit = {},
): Promise<{ blob: Blob; headers: Headers }> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);
  const headers = buildAuthHeaders(path);
  const response = await fetch(url, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string>) },
  });

  if (await check503ForSetupRequired(path, response)) {
    throw new SetupRequiredError();
  }

  await throwIfUnauthorized(path, response);
  applyRenewedAccessToken(response);

  if (!response.ok) {
    throw await responseError(response);
  }

  const blob = await response.blob();
  return { blob, headers: response.headers };
}

/**
 * Authenticated GET that only checks success — cancels the body without
 * buffering it (existence probes for large workspace files).
 */
export async function probeAuthResource(
  path: string,
  options: RequestInit = {},
): Promise<void> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);
  const headers = buildAuthHeaders(path);
  const response = await fetch(url, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string>) },
  });

  if (await check503ForSetupRequired(path, response)) {
    throw new SetupRequiredError();
  }

  await throwIfUnauthorized(path, response);
  applyRenewedAccessToken(response);

  if (!response.ok) {
    throw await responseError(response);
  }

  try {
    await response.body?.cancel();
  } catch {
    /* ignore cancel failures */
  }
}

/**
 * POST JSON and hand back the response body as a byte stream (chunked TTS).
 * Mirrors requestBlob()'s auth/setup/401 handling but never buffers.
 */
export async function requestStream(
  path: string,
  options: RequestInit = {},
): Promise<{ contentType: string; body: ReadableStream<Uint8Array> }> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);
  const headers = buildAuthHeaders(path);
  const response = await fetch(url, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string>) },
  });

  if (await check503ForSetupRequired(path, response)) {
    throw new SetupRequiredError();
  }

  await throwIfUnauthorized(path, response);
  applyRenewedAccessToken(response);

  if (!response.ok) {
    throw await responseError(response);
  }

  if (!response.body) {
    throw new Error("Empty stream from server");
  }

  return {
    contentType: response.headers.get("content-type") || "",
    body: response.body,
  };
}

export type UploadProgressHandler = (percent: number) => void;

/**
 * Upload a FormData payload (no explicit Content-Type — browser handles boundary).
 * Uses XMLHttpRequest so callers can report upload progress.
 */
export async function requestUpload<T = unknown>(
  path: string,
  body: FormData,
  options: RequestInit = {},
  onProgress?: UploadProgressHandler,
): Promise<T> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);
  const headers = buildAuthHeaders(path);
  const method = options.method ?? "POST";

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);

    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }
    if (options.headers) {
      const extraEntries =
        options.headers instanceof Headers
          ? Array.from(options.headers.entries())
          : Array.isArray(options.headers)
          ? options.headers
          : Object.entries(options.headers);
      for (const [k, v] of extraEntries) {
        xhr.setRequestHeader(k, String(v));
      }
    }

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
    }

    if (options.signal) {
      if (options.signal.aborted) {
        reject(new DOMException("The operation was aborted.", "AbortError"));
        return;
      }
      options.signal.addEventListener(
        "abort",
        () => {
          xhr.abort();
        },
        { once: true },
      );
    }

    xhr.onprogress = (event) => {
      if (xhr.status >= 400 && event.loaded > 16 * 1024) {
        const requestId =
          xhr.getResponseHeader("x-request-id") ??
          xhr.getResponseHeader("x-octop-request-id");
        reject(new ApiResponseError(xhr.status, null, requestId));
        xhr.abort();
      }
    };

    xhr.onload = () => {
      void (async () => {
        const status = xhr.status;
        const responseText = xhr.responseText;
        const responseHeaders = new Headers();
        for (const key of [
          "content-type",
          "x-request-id",
          "x-octop-request-id",
        ]) {
          const value = xhr.getResponseHeader(key);
          if (value) responseHeaders.set(key, value);
        }
        const renewed = xhr.getResponseHeader(ACCESS_TOKEN_RESPONSE_HEADER);
        if (renewed) {
          responseHeaders.set(ACCESS_TOKEN_RESPONSE_HEADER, renewed);
        }
        const response = new Response(responseText, {
          status,
          headers: responseHeaders,
        });

        if (await check503ForSetupRequired(path, response)) {
          reject(new SetupRequiredError());
          return;
        }

        try {
          await throwIfUnauthorized(path, response);
        } catch (err) {
          reject(err);
          return;
        }

        applyRenewedAccessToken(response);

        if (!response.ok) {
          reject(await responseError(response));
          return;
        }

        try {
          resolve((await response.json()) as T);
        } catch {
          reject(new Error("Upload failed: invalid JSON response"));
        }
      })();
    };

    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onabort = () =>
      reject(new DOMException("The operation was aborted.", "AbortError"));

    xhr.send(body);
  });
}
