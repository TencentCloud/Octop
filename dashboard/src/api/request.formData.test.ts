import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./config", () => ({ getApiUrl: (path: string) => `/api${path}` }));
vi.mock("../i18n", () => ({ default: { language: "zh" } }));

describe("request multipart headers", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("lets the browser set Content-Type for FormData bodies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { request } = await import("./request");
    const form = new FormData();
    form.append("file", new Blob(["zip"]), "theme.zip");

    await request("/admin/themes/upload", { method: "POST", body: form });

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["Content-Type"]).toBeUndefined();
    expect(headers["content-type"]).toBeUndefined();
    expect(headers["Accept-Language"]).toBe("zh");
  });

  it("keeps JSON Content-Type for non-FormData bodies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { request } = await import("./request");

    await request("/admin/themes/active", {
      method: "PUT",
      body: JSON.stringify({ theme: "default" }),
    });

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
  });
});
