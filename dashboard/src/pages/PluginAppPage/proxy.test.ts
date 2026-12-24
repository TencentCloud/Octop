import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildProxyRequestInit,
  fetchAsDataUrl,
  isStaticAvatarAssetPath,
  normalizeProxyApiPath,
} from "./proxy";

vi.mock("../../api/request", () => ({
  getAuthToken: () => "test-jwt-token",
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PluginAppPage proxy helpers", () => {
  it("normalizes /api prefixes and blocks sensitive auth/setup endpoints", () => {
    expect(normalizeProxyApiPath("/api/voice/tts")).toBe("/voice/tts");
    expect(normalizeProxyApiPath("/agents")).toBe("/agents");
    expect(normalizeProxyApiPath("/api/auth/login")).toBeNull();
    expect(normalizeProxyApiPath("/auth/password/reset")).toBeNull();
    expect(normalizeProxyApiPath("/setup")).toBeNull();
    expect(normalizeProxyApiPath("https://evil.example/api/agents")).toBeNull();
    expect(normalizeProxyApiPath("//evil.example/agents")).toBeNull();
  });

  it("validates static avatar asset paths strictly", () => {
    expect(isStaticAvatarAssetPath("/experts/avatars/a.png")).toBe(true);
    expect(isStaticAvatarAssetPath("/experts/avatars/../secret")).toBe(false);
    expect(isStaticAvatarAssetPath("/api/agents/1/avatar")).toBe(false);
  });

  it("builds sanitized RequestInit for GET and JSON-bodied non-GET requests", () => {
    expect(buildProxyRequestInit("GET", { ignored: true })).toEqual({
      method: "GET",
    });
    expect(buildProxyRequestInit("INVALID", { x: 1 })).toEqual({
      method: "GET",
    });
    expect(
      buildProxyRequestInit("post", { text: "hello", speed: 1.0 }),
    ).toEqual({
      method: "POST",
      body: JSON.stringify({ text: "hello", speed: 1.0 }),
    });
    expect(buildProxyRequestInit("PUT", '{"raw":true}')).toEqual({
      method: "PUT",
      body: '{"raw":true}',
    });
  });

  it("forwards method, JSON body, and auth header for POST dataUrl responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => new Blob(["ID3-audio"], { type: "audio/mpeg" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const init = buildProxyRequestInit("POST", { text: "任务完成" });
    const dataUrl = await fetchAsDataUrl("/api/voice/tts", true, init);

    expect(fetchMock).toHaveBeenCalledWith("/api/voice/tts", {
      method: "POST",
      body: JSON.stringify({ text: "任务完成" }),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-jwt-token",
      },
    });
    expect(dataUrl).toMatch(/^data:audio\/mpeg;base64,/);
  });

  it("omits Authorization and Content-Type for unauthenticated GET static assets", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => new Blob(["png"], { type: "image/png" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const dataUrl = await fetchAsDataUrl("/experts/avatars/demo.png", false);

    expect(fetchMock).toHaveBeenCalledWith("/experts/avatars/demo.png", {
      method: "GET",
      body: undefined,
      headers: {},
    });
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it("propagates HTTP status on non-OK dataUrl responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
      }),
    );

    await expect(
      fetchAsDataUrl(
        "/api/voice/tts",
        true,
        buildProxyRequestInit("POST", { text: "hi" }),
      ),
    ).rejects.toMatchObject({ message: "HTTP 503", status: 503 });
  });
});
