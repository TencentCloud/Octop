import { ApiResponseError } from "../api/responseError";
import type { TFunction } from "i18next";

export interface ParsedApiError {
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
}

/** Parse Octop API error envelope from a thrown request() Error. */
export function parseApiError(error: unknown): ParsedApiError | null {
  if (error instanceof ApiResponseError) return error.apiError;
  if (!(error instanceof Error)) return null;
  const raw = error.message;
  const jsonStart = raw.indexOf("{");
  if (jsonStart < 0) return null;
  try {
    const body = JSON.parse(raw.slice(jsonStart)) as {
      error?: {
        code?: string;
        message?: string;
        details?: Record<string, unknown>;
      };
      detail?: unknown;
      message?: string;
    };
    if (body.error && typeof body.error === "object") {
      return {
        code: typeof body.error.code === "string" ? body.error.code : undefined,
        message:
          typeof body.error.message === "string"
            ? body.error.message
            : undefined,
        details:
          body.error.details && typeof body.error.details === "object"
            ? body.error.details
            : undefined,
      };
    }
    if (typeof body.detail === "string" && body.detail.trim()) {
      return { message: body.detail };
    }
    if (typeof body.message === "string" && body.message.trim()) {
      return { message: body.message };
    }
  } catch {
    return null;
  }
  return null;
}

const NOT_FOUND_ERROR_CODES = new Set([
  "NOT_FOUND",
  "KNOWLEDGE_NOT_FOUND",
  "SKILL_PACKAGE_NOT_FOUND",
]);

/** True when a failed ``request`` / ``requestBlob`` looks like HTTP 404 / NOT_FOUND. */
export function isNotFoundApiError(error: unknown): boolean {
  if (error instanceof ApiResponseError && error.status === 404) return true;
  const parsed = parseApiError(error);
  if (parsed?.code && NOT_FOUND_ERROR_CODES.has(parsed.code)) return true;
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /\b404\b/i.test(msg) || /not found/i.test(msg);
}

function tokenQuotaErrorMessage(
  details: Record<string, unknown> | undefined,
  t: TFunction,
): string | null {
  const period = details?.period;
  const vars = {
    used: details?.used,
    quota: details?.quota,
    timezone: details?.timezone ?? "",
  };
  const key =
    period === "daily"
      ? "adminUsers.tokenQuotaExceededDaily"
      : period === "monthly"
        ? "adminUsers.tokenQuotaExceededMonthly"
        : "apiErrors.TOKEN_QUOTA_EXCEEDED";
  const translated = t(key, vars);
  return translated !== key ? translated : null;
}

/**
 * Turn a failed API call into user-facing text.
 * When `t` is provided, known `apiErrors.<CODE>` keys take precedence.
 */
export function apiErrorMessage(
  error: unknown,
  fallback: string,
  t?: TFunction,
): string {
  const parsed = parseApiError(error);
  if (parsed?.code === "TOKEN_QUOTA_EXCEEDED" && t) {
    const specialized = tokenQuotaErrorMessage(parsed.details, t);
    if (specialized) return specialized;
  }
  if (parsed?.code && t) {
    const key = `apiErrors.${parsed.code}`;
    const translated = t(key, parsed.details ?? {});
    if (translated !== key) {
      const reason = parsed.details?.reason;
      if (typeof reason === "string" && reason.trim()) {
        const trimmedReason = reason.trim();
        if (translated.includes(trimmedReason)) {
          return translated;
        }
        const base = translated.replace(/[。.]\s*$/, "");
        return `${base}：${trimmedReason}`;
      }
      // Prefer server detail when it carries more than the generic code message.
      if (
        parsed.message &&
        parsed.message.trim() &&
        parsed.message.trim() !== translated.trim()
      ) {
        return parsed.message.trim();
      }
      return translated;
    }
  }
  if (parsed?.message) return parsed.message;
  if (error instanceof Error && error.message.trim()) {
    const dashIdx = error.message.indexOf(" - ");
    if (dashIdx >= 0) {
      const tail = error.message.slice(dashIdx + 3).trim();
      if (tail) return tail;
    }
    return error.message;
  }
  // Plain string errors (e.g. WebSocket onError callbacks that pass a raw
  // backend-supplied message rather than throwing an Error instance).
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  return fallback;
}

/** Probe responses carry `error_code` beside a raw `error` string. Prefer the locale copy. */
export function probeErrorMessage(
  result: {
    error?: string;
    error_code?: string;
    details?: Record<string, unknown>;
  },
  fallback: string,
  t?: TFunction,
): string {
  if (result.error_code && t) {
    const key = `apiErrors.${result.error_code}`;
    const translated = t(key, result.details ?? {});
    if (translated !== key) return translated;
  }
  if (result.error?.trim()) return result.error.trim();
  return fallback;
}

/** Resolve a desktop/browser WebSocket error payload for display. */
export function wsStreamErrorMessage(
  error: { code?: string; message: string; details?: Record<string, unknown> },
  fallback: string,
  t?: TFunction,
): string {
  if (error.code && t) {
    const key = `apiErrors.${error.code}`;
    const translated = t(key, { ...error.details, defaultValue: "" });
    if (translated && translated !== key) return translated;
  }
  if (error.message.trim()) return error.message;
  return fallback;
}
