import { describe, expect, it } from "vitest";
import {
  chatStreamErrorAction,
  classifyChatStreamError,
  formatChatStreamError,
  isChatStreamError,
} from "./chatStreamError";

const t = ((
  key: string,
  opts?: { tool?: string; count?: string; limit?: string },
) =>
  opts?.tool
    ? `translated:${key}:${opts.tool}:${opts.count}:${opts.limit}`
    : opts?.count
      ? `translated:${key}:${opts.count}:${opts.limit}`
      : `translated:${key}`) as unknown as (
  key: string,
  opts?: { defaultValue?: string },
) => string;

describe("classifyChatStreamError", () => {
  it("classifies StreamChunkTimeoutError retry text as stream_stall", () => {
    const msg =
      "Model call failed after 3 attempts with StreamChunkTimeoutError: " +
      "No streaming chunk received for 120.0s (model=MiniMax-M2.7, chunks_received=122).";
    expect(classifyChatStreamError(msg)).toBe("stream_errors.stream_stall");
    expect(isChatStreamError(msg)).toBe(true);
  });

  it("classifies rate limit and auth errors", () => {
    expect(
      classifyChatStreamError("Error code: 429 - rate_limit_exceeded"),
    ).toBe("stream_errors.rate_limit");
    expect(
      classifyChatStreamError("Error code: 401 - Incorrect API key provided"),
    ).toBe("stream_errors.auth");
  });

  it("classifies insufficient balance / 402", () => {
    const msg =
      "Error code: 402 - {'error': {'message': 'Insufficient Balance', " +
      "'type': 'unknown_error', 'param': None, 'code': 'invalid_request_error'}}";
    expect(classifyChatStreamError(msg)).toBe(
      "stream_errors.insufficient_balance",
    );
    expect(
      classifyChatStreamError(
        "HTTP 402 POST https://api.example.com/v1/chat: Insufficient Balance",
      ),
    ).toBe("stream_errors.insufficient_balance");
    expect(chatStreamErrorAction(msg)).toEqual({
      path: "/admin/models",
      labelKey: "modelConfig.configureButton",
    });
  });

  it("classifies MindIE 422 parameter rejection as invalid_request", () => {
    const msg =
      "Error code: 422 - {error:'Check open ai req parameter error'," +
      "'error_type': 'Input Validation Error'}";
    expect(classifyChatStreamError(msg)).toBe("stream_errors.invalid_request");
    expect(chatStreamErrorAction(msg)).toEqual({
      path: "/admin/models",
      labelKey: "chat.disableStreamUsageAndRetry",
      fix: "disable_stream_usage",
    });
  });

  it("classifies exhausted accounts as insufficient balance even on 429 / 403", () => {
    const exhausted = [
      // OpenAI, surfaced by the model retry middleware
      "Model call failed after 3 attempts with RateLimitError: Error code: 429 - " +
        "{'error': {'message': 'You exceeded your current quota, please check your plan " +
        "and billing details. For more information on this error, read the docs: " +
        "https://platform.openai.com/docs/guides/error-codes/api-errors.', " +
        "'type': 'insufficient_quota', 'param': None, 'code': 'insufficient_quota'}}",
      // Zhipu 1113
      "Error code: 429 - {'error': {'code': '1113', 'message': '您的账户已欠费，请充值后重试'}}",
      // Moonshot / Kimi
      "Error code: 429 - {'error': {'message': 'Your account org-abc<ak-xyz> is suspended " +
        "due to insufficient balance, please recharge your account', " +
        "'type': 'exceeded_current_quota_error'}}",
      // Anthropic
      "Error code: 400 - {'type': 'error', 'error': {'type': 'invalid_request_error', " +
        "'message': 'Your credit balance is too low to access the Anthropic API. " +
        "Please go to Plans & Billing to upgrade or purchase credits.'}}",
      // SiliconFlow
      "Error code: 403 - {'code': 30001, 'message': 'Sorry, your account balance is " +
        "insufficient', 'data': None}",
      // Volcengine Ark
      "Error code: 403 - {'error': {'code': 'AccountOverdueError', 'message': 'The request " +
        "failed because your account has an overdue balance.', 'type': 'Forbidden'}}",
    ];
    for (const msg of exhausted) {
      expect(classifyChatStreamError(msg)).toBe(
        "stream_errors.insufficient_balance",
      );
    }
  });

  it("keeps throttling that reuses quota wording as a rate limit", () => {
    const throttled = [
      // DashScope compatible mode: Throttling.AllocationQuota
      "Error code: 429 - {'error': {'code': 'insufficient_quota', " +
        "'message': 'Allocated quota exceeded, please increase your quota limit.'}}",
      // DashScope compatible mode: TPM limit with OpenAI's quota text
      "Error code: 429 - {'error': {'message': 'You exceeded your current quota, please " +
        "check your plan and billing details. For details, see: " +
        "https://help.aliyun.com/zh/model-studio/error-code#token-limit', " +
        "'type': 'insufficient_quota', 'param': None, 'code': 'insufficient_quota'}}",
      // OpenAI TPM limit
      "Error code: 429 - {'error': {'message': 'Rate limit reached for gpt-4o in " +
        "organization org-abc on tokens per min (TPM): Limit 30000, Used 29854, " +
        "Requested 1200.', 'type': 'tokens', 'code': 'rate_limit_exceeded'}}",
      // Zhipu 1302
      "Error code: 429 - {'error': {'code': '1302', 'message': '您的账户已达到速率限制，请您控制请求频率'}}",
    ];
    for (const msg of throttled) {
      expect(classifyChatStreamError(msg)).toBe("stream_errors.rate_limit");
    }
  });

  it("classifies HTTP 5xx as provider_unavailable", () => {
    expect(classifyChatStreamError("HTTP 503: service overloaded")).toBe(
      "stream_errors.provider_unavailable",
    );
  });

  it("classifies a repeated tool call as a friendly config error", () => {
    const msg = "[tool_call_repeat]\ntool: search\ncount: 41\nlimit: 40";
    expect(classifyChatStreamError(msg)).toBe("stream_errors.tool_call_repeat");
    expect(isChatStreamError(msg)).toBe(true);
    expect(formatChatStreamError(msg, t)).toBe(
      "translated:stream_errors.tool_call_repeat:search:41:40",
    );
    expect(chatStreamErrorAction(msg)).toEqual({
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    });
  });

  it("classifies a LangChain run-limit sentence as a config error", () => {
    const msg = "Tool call limit reached: run limit exceeded (41/40 calls).";
    expect(classifyChatStreamError(msg)).toBe(
      "stream_errors.tool_call_run_limit",
    );
    expect(isChatStreamError(msg)).toBe(true);
    expect(formatChatStreamError(msg, t)).toBe(
      "translated:stream_errors.tool_call_run_limit:41:40",
    );
    expect(chatStreamErrorAction(msg)).toEqual({
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    });
    expect(
      classifyChatStreamError(
        "Tool call limit reached: thread limit exceeded (6/5 calls).",
      ),
    ).toBe("stream_errors.tool_call_run_limit");
  });

  it("classifies LangGraph recursion limit as recursion_limit", () => {
    const msg =
      "Recursion limit of 2 reached without hitting a stop condition. " +
      "You can increase the limit by setting the `recursion_limit` config key.\n" +
      "For troubleshooting, visit: " +
      "https://docs.langchain.com/oss/python/langgraph/errors/GRAPH_RECURSION_LIMIT";
    expect(classifyChatStreamError(msg)).toBe("stream_errors.recursion_limit");
    expect(
      classifyChatStreamError("GraphRecursionError: GRAPH_RECURSION_LIMIT"),
    ).toBe("stream_errors.recursion_limit");
    expect(chatStreamErrorAction(msg)).toEqual({
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    });
  });

  it("classifies leftover Windows outside-root paths", () => {
    const msg =
      String.raw`ValueError: Path:D:\octop-data\data\文章存稿\x.md ` +
      String.raw`outside root directory: C:\Users\Administrator`;
    expect(classifyChatStreamError(msg)).toBe(
      "stream_errors.path_outside_root",
    );
    expect(chatStreamErrorAction(msg)).toEqual({
      path: "/agent-config",
      labelKey: "chat.goToAgentConfig",
    });
  });

  it("classifies a length-limit dump without showing CompletionUsage", () => {
    const msg =
      "LLM call failed: chat model 'x' failed for tier='default': " +
      "LengthFinishReasonError('Could not parse response content as the " +
      "length limit was reached - CompletionUsage(prompt_tokens=1, completion_tokens=2)')";
    expect(classifyChatStreamError(msg)).toBe("stream_errors.context_length");
    expect(formatChatStreamError(msg, t)).toBe(
      "translated:stream_errors.context_length",
    );
    expect(formatChatStreamError(msg, t)).not.toContain("CompletionUsage");
  });

  it("leaves unknown messages alone", () => {
    expect(classifyChatStreamError("hello world")).toBeNull();
    expect(formatChatStreamError("hello world", t)).toBe("hello world");
  });

  it("keeps the concrete cause for retry-exhausted unknown errors", () => {
    const msg = "Model call failed after 3 attempts with RuntimeError: boom";
    expect(classifyChatStreamError(msg)).toBe(
      "stream_errors.model_call_failed",
    );
    expect(formatChatStreamError(msg, t)).toBe(
      "translated:stream_errors.model_call_failed_detail",
    );
  });

  it("classifies a model-retry recovery prompt by its technical detail", () => {
    const msg =
      "[model_call_failed]\nThe model API request failed.\n\n" +
      "Technical detail: Error code: 400 - This model's maximum context length is 128000 tokens";
    expect(classifyChatStreamError(msg)).toBe("stream_errors.context_length");
  });

  it("formats known failures through i18n", () => {
    const msg =
      "No streaming chunk received for 30.0s (model=x, chunks_received=1)";
    expect(formatChatStreamError(msg, t)).toBe(
      "translated:stream_errors.stream_stall",
    );
  });

  it("does not treat ordinary answers that mention errors as stream failures", () => {
    expect(
      isChatStreamError(
        "If you see Error code: 429 or rate_limit, wait and retry.",
      ),
    ).toBe(false);
    expect(isChatStreamError("Check HTTP 401 if the API key is wrong.")).toBe(
      false,
    );
    expect(isChatStreamError("The request timed out; we can try again.")).toBe(
      false,
    );
    expect(
      classifyChatStreamError(
        "If you see Error code: 429 or rate_limit, wait and retry.",
      ),
    ).toBe("stream_errors.rate_limit");
  });
});
