// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestWorkbenchCode } from "./WorkbenchLogin";

describe("工作台免登授权", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("飞书仅申请基础身份", async () => {
    const requestAccess = vi.fn(({ success }) =>
      success({ code: "test-code" }),
    );
    vi.stubGlobal("h5sdk", { ready: (fn: () => void) => fn() });
    vi.stubGlobal("tt", { requestAccess });
    await expect(requestWorkbenchCode("feishu", "test-app", "")).resolves.toBe(
      "test-code",
    );
    expect(requestAccess).toHaveBeenCalledWith(
      expect.objectContaining({ appID: "test-app", scopeList: [] }),
    );
  });
  it("钉钉向当前企业请求免登码", async () => {
    const requestAuthCode = vi.fn(({ success }) =>
      success({ code: "test-code" }),
    );
    vi.stubGlobal("dd", { ready: (fn: () => void) => fn(), requestAuthCode });
    await expect(
      requestWorkbenchCode("dingtalk", "test-app", "dingExample"),
    ).resolves.toBe("test-code");
    expect(requestAuthCode).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "test-app", corpId: "dingExample" }),
    );
  });
  it("钉钉未替换企业占位符时不申请授权", async () => {
    await expect(
      requestWorkbenchCode("dingtalk", "test-app", "$CORPID$"),
    ).rejects.toThrow();
  });
});
