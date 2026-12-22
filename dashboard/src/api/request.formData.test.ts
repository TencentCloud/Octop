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

function tokenExpiredResponse(): Response {
  return new Response(
    JSON.stringify({ error: { code: "TOKEN_EXPIRED", message: "expired" } }),
    { status: 401, headers: { "content-type": "application/json" } },
  );
}

function tokenFor(uname: string): string {
  const payload = btoa(JSON.stringify({ sub: "1", uname }))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `h.${payload}.s`;
}

function installDesktopBridge(renewedToken: string): void {
  (globalThis as unknown as { octopDesktop: unknown }).octopDesktop = {
    session: {
      register: vi.fn().mockResolvedValue(true),
      renew: vi
        .fn()
        .mockResolvedValue({ access_token: renewedToken, expires_in: 86400 }),
      revoke: vi.fn().mockResolvedValue(true),
    },
  };
}

function sentHeaders(fetchMock: ReturnType<typeof vi.fn>, call = 0): Headers {
  const [, init] = fetchMock.mock.calls[call] as [string, RequestInit];
  return new Headers(init.headers);
}

function contentTypeNames(headers: Headers): string[] {
  return Array.from(headers.keys()).filter(
    (name) => name.toLowerCase() === "content-type",
  );
}

function zipFormData(): FormData {
  const formData = new FormData();
  formData.append(
    "file",
    new File(["zip"], "theme.zip", { type: "application/zip" }),
  );
  return formData;
}

const CONTENT_TYPE_SPELLINGS = ["Content-Type", "content-type", "CONTENT-TYPE"];

describe("request() Content-Type handling", () => {
  let mod: typeof import("./request");
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    delete (globalThis as unknown as { octopDesktop?: unknown }).octopDesktop;
    fetchMock = vi.fn(() => Promise.resolve(okJson()));
    vi.stubGlobal("fetch", fetchMock);
    mod = await import("./request");
  });

  it("omits Content-Type when the body is FormData", async () => {
    const formData = zipFormData();

    await mod.request("/admin/themes/upload", {
      method: "POST",
      body: formData,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(sentHeaders(fetchMock).has("Content-Type")).toBe(false);
    expect(init.body).toBe(formData);
  });

  it.each(CONTENT_TYPE_SPELLINGS)(
    "drops an explicit %s on FormData",
    async (name) => {
      const formData = zipFormData();

      await mod.request("/admin/themes/upload", {
        method: "POST",
        body: formData,
        headers: { [name]: "application/json" },
      });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(sentHeaders(fetchMock).has("content-type")).toBe(false);
      expect(init.body).toBe(formData);
    },
  );

  it("defaults to application/json when the body is not FormData", async () => {
    await mod.request("/admin/themes/active", {
      method: "PUT",
      body: JSON.stringify({ theme: "default" }),
    });

    const headers = sentHeaders(fetchMock);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(contentTypeNames(headers)).toHaveLength(1);
  });

  it.each(CONTENT_TYPE_SPELLINGS)(
    "lets the caller override the default with %s without duplicates",
    async (name) => {
      await mod.request("/hooks/raw", {
        method: "POST",
        body: "a=1",
        headers: { [name]: "application/x-www-form-urlencoded" },
      });

      const headers = sentHeaders(fetchMock);
      expect(headers.get("content-type")).toBe(
        "application/x-www-form-urlencoded",
      );
      expect(contentTypeNames(headers)).toHaveLength(1);
    },
  );

  it("lets a caller-supplied Authorization override the stored token", async () => {
    mod.setAuthToken("stored-token");

    await mod.request("/setup/status", {
      headers: new Headers({ authorization: "Bearer wizard-token" }),
    });

    expect(sentHeaders(fetchMock).get("Authorization")).toBe(
      "Bearer wizard-token",
    );
  });

  it("keeps a caller-supplied Accept-Language", async () => {
    await mod.request("/agents", { headers: { "accept-language": "zh" } });

    expect(sentHeaders(fetchMock).get("Accept-Language")).toBe("zh");
  });

  describe("desktop session retry", () => {
    beforeEach(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { pathname: "/chat", replace: vi.fn() },
      });
    });

    it.each(CONTENT_TYPE_SPELLINGS)(
      "still omits %s on the retried FormData request",
      async (name) => {
        const renewed = tokenFor("local");
        installDesktopBridge(renewed);
        mod.setAuthToken(tokenFor("local"));
        fetchMock
          .mockResolvedValueOnce(tokenExpiredResponse())
          .mockResolvedValueOnce(okJson());
        const formData = zipFormData();

        await mod.request("/admin/themes/upload", {
          method: "POST",
          body: formData,
          headers: { [name]: "application/json" },
        });

        expect(fetchMock).toHaveBeenCalledTimes(2);
        const [, retryInit] = fetchMock.mock.calls[1] as [string, RequestInit];
        const headers = sentHeaders(fetchMock, 1);
        expect(headers.has("content-type")).toBe(false);
        expect(headers.get("Authorization")).toBe(`Bearer ${renewed}`);
        expect(retryInit.body).toBe(formData);
      },
    );
  });
});
