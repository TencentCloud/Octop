import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/request", () => ({
  requestBlob: vi.fn(async () => new Blob(["img"], { type: "image/png" })),
}));

import { requestBlob } from "../api/request";
import { acquireAuthImageSrc, releaseAuthImageSrc } from "./useAuthImageSrc";

afterEach(() => {
  vi.mocked(requestBlob).mockClear();
});

describe("auth image cache", () => {
  it("keeps an idle object URL so the next mount does not refetch", async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: (blob: Blob) => {
        const url = `blob:${created.length}:${blob.size}`;
        created.push(url);
        return url;
      },
      revokeObjectURL: (url: string) => {
        revoked.push(url);
      },
    });

    const first = await acquireAuthImageSrc("/api/media/keep");
    releaseAuthImageSrc("/api/media/keep");
    const second = await acquireAuthImageSrc("/api/media/keep");
    releaseAuthImageSrc("/api/media/keep");

    expect(second).toBe(first);
    expect(requestBlob).toHaveBeenCalledTimes(1);
    expect(requestBlob).toHaveBeenCalledWith(
      "/media/keep",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(revoked).not.toContain(first);
  });

  it("uses the browser cache for avatars instead of a frontend Blob cache", async () => {
    const created: string[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: () => {
        const url = `blob:avatar-${created.length}`;
        created.push(url);
        return url;
      },
      revokeObjectURL: vi.fn(),
    });

    const avatar = "/api/agents/agt/avatar";
    const first = await acquireAuthImageSrc(avatar);
    releaseAuthImageSrc(avatar);
    const second = await acquireAuthImageSrc(avatar);
    releaseAuthImageSrc(avatar);

    expect(second).not.toBe(first);
    expect(requestBlob).toHaveBeenCalledWith(
      "/agents/agt/avatar",
      expect.objectContaining({
        cache: "default",
        consumeRenewedAccessToken: false,
      }),
    );
    const avatarFetches = vi
      .mocked(requestBlob)
      .mock.calls.filter((call) => String(call[0]).includes("/avatar"));
    expect(avatarFetches).toHaveLength(2);
  });
});
