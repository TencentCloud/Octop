/** Classify and localize chat / model stream failures for user-facing UI. */

import type { TFunction } from "i18next";

const _STREAM_ERROR_KEYS = [
  "stream_errors.stream_stall",
  "stream_errors.rate_limit",
  "stream_errors.auth",
  "stream_errors.insufficient_balance",
  "stream_errors.context_length",
  "stream_errors.recursion_limit",
  "stream_errors.tool_call_repeat",
  "stream_errors.tool_call_run_limit",
  "stream_errors.timeout_network",
  "stream_errors.provider_unavailable",
  "stream_errors.invalid_request",
  "stream_errors.model_call_failed",
  "stream_errors.path_outside_root",
] as const;

export type StreamErrorKey = (typeof _STREAM_ERROR_KEYS)[number];

export type StreamErrorAction = {
  path: string;
  labelKey: string;
  /** One-click fix the chat bubble can run instead of only navigating. */
  fix?: "disable_stream_usage";
};

const MODEL_RETRY_FAILURE_MARK = "[model_call_failed]";
const TOOL_CALL_REPEAT_MARK = "[tool_call_repeat]";
const TOOL_CALL_REPEAT_RE =
  /\[tool_call_repeat\]\s*tool:\s*(.+)\ncount:\s*(\d+)\nlimit:\s*(\d+)/i;
const TOOL_CALL_RUN_LIMIT_RE = /run limit exceeded \((\d+)\/(\d+) calls\)/i;
const TOOL_CALL_THREAD_LIMIT_RE =
  /thread limit exceeded \((\d+)\/(\d+) calls\)/i;
const RETRY_WRAPPER_RE = /^model call failed after \d+ attempts?\s+with\s+/i;
const TECHNICAL_DETAIL_RE = /technical detail:\s*([\s\S]+)$/i;
const COMPLETION_USAGE_RE = /\s*-?\s*CompletionUsage\([\s\S]*\)\s*$/;
const NESTED_CALL_RE =
  /^(?:llm call failed:\s*)?(?:chat model '[^']*' failed for tier='[^']*':\s*)+/i;
const EXCEPTION_WRAPPER_RE =
  /^[A-Za-z_][\w.]*(?:Error|Exception)\((['"])([\s\S]*)\1\)\s*$/;

const STREAM_ERROR_ACTIONS: Partial<Record<StreamErrorKey, StreamErrorAction>> =
  {
    "stream_errors.auth": {
      path: "/admin/models",
      labelKey: "modelConfig.configureButton",
    },
    "stream_errors.insufficient_balance": {
      path: "/admin/models",
      labelKey: "modelConfig.configureButton",
    },
    "stream_errors.invalid_request": {
      path: "/admin/models",
      labelKey: "chat.disableStreamUsageAndRetry",
      fix: "disable_stream_usage",
    },
    "stream_errors.recursion_limit": {
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    },
    "stream_errors.tool_call_repeat": {
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    },
    "stream_errors.tool_call_run_limit": {
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    },
    "stream_errors.path_outside_root": {
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    },
  };

function normalizeMessage(message: string): string {
  let msg = message.trim();
  const lower = msg.toLowerCase();
  for (const prefix of ["agent error:", "error:"]) {
    if (lower.startsWith(prefix)) {
      msg = msg.slice(prefix.length).trim();
      break;
    }
  }
  return msg;
}

/** Drop provider dumps so the box shows the sentence, not CompletionUsage. */
function stripErrorNoise(message: string): string {
  let msg = message.trim().replace(COMPLETION_USAGE_RE, "").trim();
  msg = msg.replace(NESTED_CALL_RE, "").trim();
  const wrapped = msg.match(EXCEPTION_WRAPPER_RE);
  if (wrapped?.[2]) msg = wrapped[2].trim();
  msg = msg
    .replace(COMPLETION_USAGE_RE, "")
    .replace(/\s+-\s*$/, "")
    .trim();
  return msg;
}

function unwrapModelRetryMessage(message: string): string {
  let msg = normalizeMessage(message)
    .replaceAll(MODEL_RETRY_FAILURE_MARK, " ")
    .trim();
  const tech = msg.match(TECHNICAL_DETAIL_RE);
  if (tech?.[1]) return tech[1].trim();
  msg = msg.replace(RETRY_WRAPPER_RE, "").trim();
  return msg || normalizeMessage(message);
}

function toolCallRepeatVars(
  message: string,
): { tool: string; count: string; limit: string } | null {
  const match = message.match(TOOL_CALL_REPEAT_RE);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return {
    tool: match[1].trim(),
    count: match[2],
    limit: match[3],
  };
}

function toolCallRunLimitVars(
  message: string,
): { count: string; limit: string } | null {
  const match =
    message.match(TOOL_CALL_RUN_LIMIT_RE) ??
    message.match(TOOL_CALL_THREAD_LIMIT_RE);
  if (!match?.[1] || !match[2]) return null;
  return { count: match[1], limit: match[2] };
}

/** Unambiguous balance / billing failures, whatever HTTP status carried them. */
function isBalanceError(lower: string, compact: string, msg: string): boolean {
  return (
    lower.includes("error code: 402") ||
    lower.includes("http 402") ||
    // "insufficient balance", `insufficient_balance`, `InsufficientBalance`
    compact.includes("insufficientbalance") ||
    lower.includes("insufficient credits") ||
    lower.includes("payment_required") ||
    lower.includes("billing_not_active") ||
    lower.includes("arrearage") ||
    // Moonshot / Kimi: 429 `exceeded_current_quota_error`
    lower.includes("exceeded_current_quota") ||
    // Anthropic: 400 "Your credit balance is too low to access the Anthropic API"
    lower.includes("credit balance is too low to access") ||
    // SiliconFlow: 403 code 30001
    lower.includes("sorry, your account balance is insufficient") ||
    // Volcengine Ark: 403 `AccountOverdueError`
    compact.includes("accountoverdueerror") ||
    // DashScope: `PrepaidBillOverdue` / `PostpaidBillOverdue`
    compact.includes("billoverdue") ||
    msg.includes("余额不足") ||
    msg.includes("账户余额") ||
    msg.includes("欠费")
  );
}

/**
 * Throttling markers that override OpenAI-style quota wording. DashScope
 * compatible mode answers TPM/RPM limits with `insufficient_quota` plus
 * "Allocated quota exceeded" or a doc link ending in `#token-limit`.
 */
function hasThrottlingHint(lower: string, compact: string): boolean {
  return (
    lower.includes("rate limit") ||
    lower.includes("rate_limit") ||
    lower.includes("too many requests") ||
    lower.includes("limit_requests") ||
    lower.includes("#token-limit") ||
    lower.includes("#rate-limit") ||
    compact.includes("throttling") ||
    compact.includes("allocatedquotaexceeded") ||
    /\b(?:tokens?|requests?)\s+per\s+(?:min(?:ute)?|second)\b/.test(lower) ||
    /\b(?:tpm|rpm|qps)\b/.test(lower)
  );
}

/** Return a stable i18n key for known model/stream failures, else null. */
export function classifyChatStreamError(
  message: string | null | undefined,
): StreamErrorKey | null {
  if (!message) return null;
  if (toolCallRepeatVars(message)) return "stream_errors.tool_call_repeat";
  if (toolCallRunLimitVars(message)) return "stream_errors.tool_call_run_limit";
  const raw = normalizeMessage(message);
  const msg = unwrapModelRetryMessage(message);
  if (!msg && !raw) return null;
  const lower = msg.toLowerCase();
  const compact = lower.replace(/[_\s]/g, "");

  if (
    lower.includes("outside root directory") ||
    lower.includes("path traversal not allowed")
  ) {
    return "stream_errors.path_outside_root";
  }

  if (
    compact.includes("streamchunktimeouterror") ||
    lower.includes("no streaming chunk received") ||
    lower.includes("stream_chunk_timeout")
  ) {
    return "stream_errors.stream_stall";
  }

  // Billing failures come before the generic 429 branch: several providers
  // answer an exhausted account with HTTP 429 (Moonshot
  // `exceeded_current_quota_error`, Zhipu 1113 "账户已欠费"), and "wait and
  // retry" never fixes an empty account.
  if (isBalanceError(lower, compact, msg)) {
    return "stream_errors.insufficient_balance";
  }

  // OpenAI reports an exhausted account as 429 `insufficient_quota`, but
  // DashScope (Alibaba Cloud Model Studio) reuses that wording for TPM/RPM
  // throttling — keep those a rate limit.
  if (
    lower.includes("insufficient_quota") ||
    lower.includes("exceeded your current quota")
  ) {
    return hasThrottlingHint(lower, compact)
      ? "stream_errors.rate_limit"
      : "stream_errors.insufficient_balance";
  }

  if (
    lower.includes("error code: 429") ||
    lower.includes("http 429") ||
    lower.includes("rate_limit") ||
    compact.includes("ratelimiterror") ||
    lower.includes("too many requests")
  ) {
    return "stream_errors.rate_limit";
  }

  if (
    lower.includes("error code: 401") ||
    lower.includes("http 401") ||
    lower.includes("invalid_api_key") ||
    lower.includes("incorrect api key") ||
    compact.includes("authenticationerror") ||
    (lower.includes("unauthorized") &&
      (lower.includes("api") || lower.includes("key")))
  ) {
    return "stream_errors.auth";
  }

  if (
    lower.includes("error code: 422") ||
    lower.includes("http 422") ||
    lower.includes("check open ai req parameter") ||
    lower.includes("input validation error")
  ) {
    return "stream_errors.invalid_request";
  }

  if (
    lower.includes("context_length_exceeded") ||
    lower.includes("maximum context length") ||
    lower.includes("prompt is too long") ||
    lower.includes("input tokens exceed") ||
    lower.includes("length limit was reached") ||
    compact.includes("lengthfinishreason") ||
    compact.includes("openaicontextoverflowerror")
  ) {
    return "stream_errors.context_length";
  }

  if (
    lower.includes("graph_recursion_limit") ||
    compact.includes("graphrecursionerror") ||
    lower.includes("recursion limit of") ||
    (lower.includes("recursion_limit") &&
      (lower.includes("reached") || lower.includes("without hitting a stop")))
  ) {
    return "stream_errors.recursion_limit";
  }

  if (
    compact.includes("internalservererror") ||
    lower.includes("bad gateway") ||
    lower.includes("service unavailable") ||
    lower.includes("error code: 500") ||
    lower.includes("error code: 502") ||
    lower.includes("error code: 503") ||
    lower.includes("http 500") ||
    lower.includes("http 502") ||
    lower.includes("http 503")
  ) {
    return "stream_errors.provider_unavailable";
  }

  if (
    lower.includes("request timed out") ||
    lower.includes("timed out or interrupted") ||
    lower.includes("connection error") ||
    compact.includes("apitimeouterror") ||
    compact.includes("apiconnectionerror")
  ) {
    return "stream_errors.timeout_network";
  }

  if (
    raw.toLowerCase().includes("model call failed after") ||
    raw.includes(MODEL_RETRY_FAILURE_MARK)
  ) {
    return "stream_errors.model_call_failed";
  }

  return null;
}

function isModelRetryEnvelope(message: string | null | undefined): boolean {
  if (!message) return false;
  const raw = normalizeMessage(message);
  return (
    raw.toLowerCase().includes("model call failed after") ||
    raw.includes(MODEL_RETRY_FAILURE_MARK)
  );
}

/** True only for ModelRetryMiddleware envelopes, not ordinary answers. */
export function isChatStreamError(message: string | null | undefined): boolean {
  if (!message) return false;
  if (message.includes(TOOL_CALL_REPEAT_MARK)) return true;
  if (toolCallRunLimitVars(message)) return true;
  return isModelRetryEnvelope(message);
}

/** Localized guidance for known failures; otherwise the original text. */
export function formatChatStreamError(
  message: string | null | undefined,
  t: TFunction,
): string {
  if (!message) return "";
  const key = classifyChatStreamError(message);
  const detail = unwrapModelRetryMessage(message);
  if (key === "stream_errors.tool_call_repeat") {
    const fields = toolCallRepeatVars(message) ?? {};
    return t(key, { ...fields, defaultValue: message });
  }
  if (key === "stream_errors.tool_call_run_limit") {
    const fields = toolCallRunLimitVars(message) ?? {};
    return t(key, { ...fields, defaultValue: message });
  }
  if (key && key !== "stream_errors.model_call_failed") {
    return t(key, { defaultValue: message });
  }
  if (detail && detail !== normalizeMessage(message)) {
    const visible = stripErrorNoise(detail) || detail;
    return t("stream_errors.model_call_failed_detail", {
      detail: visible,
      defaultValue: visible,
    });
  }
  if (key) return t(key, { defaultValue: message });
  const cleaned = stripErrorNoise(normalizeMessage(message));
  return cleaned || message;
}

/** Optional settings deep-link for known stream failures. */
export function chatStreamErrorAction(
  message: string | null | undefined,
): StreamErrorAction | null {
  const key = classifyChatStreamError(message);
  if (!key) return null;
  return STREAM_ERROR_ACTIONS[key] ?? null;
}
