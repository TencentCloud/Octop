import { responseError } from "./responseError";
import { getApiUrl } from "./config";
import { registerDeviceSession } from "./desktopSession";
import {
  FORBIDDEN_EVENT,
  SetupRequiredError,
  applyRenewedAccessToken,
  assertNotSetupLocked,
  buildAuthHeaders,
  buildHeaders,
  check503ForSetupRequired,
  getAuthToken,
  isAgentScopedPath,
  retryWithDesktopSession,
  throwIfUnauthorized,
} from "./authSession";

export {
  UNAUTHORIZED_EVENT,
  FORBIDDEN_EVENT,
  ACCESS_TOKEN_RESPONSE_HEADER,
  SetupRequiredError,
  markSetupRequired,
  clearSetupRequired,
  isSetupRequiredKnown,
  setRememberLoginPreference,
  getRememberLoginPreference,
  isSessionOnlyAuth,
  setAuthToken,
  getAuthToken,
  clearAuthToken,
  applyRenewedAccessToken,
  setActiveAgentId,
  getActiveAgentId,
  bridgeAgentHeaders,
} from "./authSession";
export { requestUpload, type UploadProgressHandler } from "./requestUpload";

export async function request<T = unknown>(
  path: string,
  options: RequestInit = {},
  onResponseStatus?: (status: number) => void,
): Promise<T> {
  assertNotSetupLocked(path);

  const url = getApiUrl(path);
  const headers = buildHeaders(path, options.headers);

  let response = await fetch(url, {
    ...options,
    headers,
  });

  const retried = await retryWithDesktopSession(path, url, options, response);
  if (retried) response = retried;
  // Expose the final status even if decoding the body fails. Never pass the body or headers.
  onResponseStatus?.(response.status);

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
  options: RequestInit & { consumeRenewedAccessToken?: boolean } = {},
  onProgress?: (loaded: number, total: number) => void,
): Promise<Blob> {
  assertNotSetupLocked(path);

  const { consumeRenewedAccessToken = true, ...fetchOptions } = options;

  const url = getApiUrl(path);
  const headers = buildAuthHeaders(path);
  const response = await fetch(url, {
    ...fetchOptions,
    headers: { ...headers, ...(options.headers as Record<string, string>) },
  });

  if (await check503ForSetupRequired(path, response)) {
    throw new SetupRequiredError();
  }

  await throwIfUnauthorized(path, response);
  if (consumeRenewedAccessToken) {
    applyRenewedAccessToken(response);
  }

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
