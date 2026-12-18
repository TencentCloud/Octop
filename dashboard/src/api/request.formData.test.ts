import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./config", () => ({
  getApiUrl: (path: string) => `/api${path}`,
}));

vi.mock("../i18n", () => ({
  default: { language: "en" },
}));

function okJson(): Response {
  return new Response("{}", {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function headerNames(init: RequestInit | undefined): string[] {
  const headers = init?.headers;
  if (!headers) return [];
  if (headers instanceof Headers) return Array.from(headers.keys());
  if (Array.isArray(headers)) return headers.map(([key]) => key);
  return Object.keys(headers);
}

describe("request() FormData content type", () => {
  let mod: typeof import("./request");
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    fetchMock = vi.fn(() => Promise.resolve(okJson()));
    vi.stubGlobal("fetch", fetchMock);
    mod = await import("./request");
  });

  it("omits Content-Type when the body is FormData", async () => {
    const formData = new FormData();
    const file = new File(["zip"], "theme.zip", { type: "application/zip" });
    formData.append("file", file);

    await mod.request("/admin/themes/upload", {
      method: "POST",
      body: formData,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const names = headerNames(init);
    expect(names).not.toContain("Content-Type");
    expect(names).not.toContain("content-type");
    expect(init.body).toBe(formData);
  });

  it("drops an explicit JSON content type on FormData", async () => {
    const formData = new FormData();
    formData.append(
      "file",
      new File(["zip"], "theme.zip", { type: "application/zip" }),
    );

    await mod.request("/admin/themes/upload", {
      method: "POST",
      body: formData,
      headers: { "Content-Type": "application/json" },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const names = headerNames(init);
    expect(names).not.toContain("Content-Type");
    expect(names).not.toContain("content-type");
    expect(init.body).toBe(formData);
  });

  it("keeps application/json for a JSON body", async () => {
    await mod.request("/admin/themes/active", {
      method: "PUT",
      body: JSON.stringify({ theme: "default" }),
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
  });
});
