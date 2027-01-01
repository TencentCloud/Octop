import { ApiResponseError, responseError } from "./responseError";
import { getApiUrl } from "./config";
import {
  ACCESS_TOKEN_RESPONSE_HEADER,
  SetupRequiredError,
  applyRenewedAccessToken,
  assertNotSetupLocked,
  buildAuthHeaders,
  check503ForSetupRequired,
  throwIfUnauthorized,
} from "./authSession";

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
