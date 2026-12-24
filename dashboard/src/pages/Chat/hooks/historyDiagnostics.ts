import { ApiResponseError } from "../../../api/responseError";

type Operation = "initial" | "older" | "latest";
type Stage =
  | "request"
  | "parse_envelope"
  | "convert"
  | "apply"
  | "projection_timeout";

export class HistoryEnvelopeError extends Error {
  readonly code: "invalid_envelope" | "thread_mismatch" | "invalid_messages";

  constructor(code: HistoryEnvelopeError["code"]) {
    super(code);
    this.code = code;
  }
}

function classify(error: unknown, stage: Stage) {
  if (stage === "projection_timeout") return "projection_timeout";
  if (error instanceof HistoryEnvelopeError) return error.code;
  if (error instanceof ApiResponseError) return "http_error";
  if (error instanceof SyntaxError && stage === "parse_envelope")
    return "json_parse_error";
  if (error instanceof DOMException) {
    if (error.name === "AbortError") return "abort_error";
    if (error.name === "TimeoutError") return "timeout_error";
  }
  if (error instanceof TypeError)
    return stage === "request" ? "network_error" : "type_error";
  if (error instanceof RangeError) return "range_error";
  return error instanceof Error ? "error" : "unknown_error";
}

/** One instance per load. Polling can make several HTTP requests within that load. */
export class HistoryLoad {
  readonly operation: Operation;
  readonly threadId: string;
  readonly offset: number;
  stage: Stage = "request";
  limit?: number;
  httpStatus?: number;

  constructor(operation: Operation, threadId: string, offset = 0) {
    this.operation = operation;
    this.threadId = threadId;
    this.offset = offset;
  }

  warn(error?: unknown) {
    const stage =
      this.stage === "request" && error instanceof SyntaxError
        ? "parse_envelope"
        : this.stage;
    const status =
      this.httpStatus ??
      (error instanceof ApiResponseError ? error.status : undefined);
    // Keep the error available for classification only. Even name/message can contain user data.
    console.warn("[chat-history] load failed", {
      operation: this.operation,
      stage,
      threadId: this.threadId,
      offset: this.offset,
      limit: this.limit ?? "unknown",
      httpStatus: status ?? "unknown",
      errorType: classify(error, stage),
    });
  }
}
