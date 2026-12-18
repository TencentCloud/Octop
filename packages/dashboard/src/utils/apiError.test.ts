import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { ApiResponseError } from "../api/responseError";
import { apiErrorMessage } from "./apiError";

describe("apiErrorMessage", () => {
  it("does not duplicate reason when already interpolated in translation", () => {
    const err = new ApiResponseError(
      400,
      {
        code: "CONNECTOR_MCP_URL_INVALID",
        message: "url must be http or https",
        details: { reason: "url must be http or https" },
      },
      null,
    );
    const t = ((key: string, opts?: Record<string, unknown>) => {
      if (key === "apiErrors.CONNECTOR_MCP_URL_INVALID") {
        return `MCP 服务地址无效：${String(opts?.reason ?? "")}`;
      }
      return key;
    }) as unknown as TFunction;

    expect(apiErrorMessage(err, "fallback", t)).toBe(
      "MCP 服务地址无效：url must be http or https",
    );
  });

  it("appends reason once when translation does not include it", () => {
    const err = new ApiResponseError(
      400,
      {
        code: "CONNECTOR_INVALID_CREDENTIALS",
        message: "bad token",
        details: { reason: "bad token" },
      },
      null,
    );
    const t = ((key: string) => {
      if (key === "apiErrors.CONNECTOR_INVALID_CREDENTIALS") {
        return "凭据无效。";
      }
      return key;
    }) as unknown as TFunction;

    expect(apiErrorMessage(err, "fallback", t)).toBe("凭据无效：bad token");
  });
});
