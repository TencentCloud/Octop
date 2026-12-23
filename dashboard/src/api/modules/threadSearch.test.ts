import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../request", () => ({ request }));

import { threadSearchApi } from "./threadSearch";

describe("threadSearchApi", () => {
  beforeEach(() => {
    request.mockReset();
    request.mockResolvedValue({});
  });

  it("posts warmup and reads status snapshots", async () => {
    await threadSearchApi.warmup({ retry_failed: true, agent_id: "agt" });
    await threadSearchApi.status({ as_user: 9 });
    expect(request).toHaveBeenNthCalledWith(1, "/threads/search/warmup", {
      method: "POST",
      body: JSON.stringify({ retry_failed: true, agent_id: "agt" }),
      signal: undefined,
    });
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/threads/search/status?as_user=9",
      { signal: undefined },
    );
  });

  it("defaults to a page of 20 conversations", async () => {
    await threadSearchApi.search({ q: "find" });
    expect(request.mock.calls[0][0]).toBe(
      "/threads/search?q=find&scope=conversations&limit=20",
    );
  });

  it("keeps a file path query and cursor in the files scope", async () => {
    await threadSearchApi.search({
      q: "docs/notes.md",
      scope: "files",
      cursor: "f20",
    });
    expect(request.mock.calls[0][0]).toBe(
      "/threads/search?q=docs%2Fnotes.md&scope=files&cursor=f20&limit=20",
    );
  });

  it("queries search and around with snake_case params", async () => {
    await threadSearchApi.search({
      q: "灰度",
      scope: "conversations",
      cursor: "c1",
      limit: 12,
    });
    await threadSearchApi.historyAround("agt", "thr", {
      anchor: "msg:m1",
      direction: "older",
      cursor: "old",
    });
    expect(request.mock.calls[0][0]).toContain("/threads/search?");
    expect(request.mock.calls[0][0]).toContain("q=%E7%81%B0%E5%BA%A6");
    expect(request.mock.calls[0][0]).toContain("scope=conversations");
    expect(request.mock.calls[0][0]).toContain("limit=12");
    expect(request.mock.calls[1][0]).toContain(
      "/agents/agt/threads/thr/history/around?",
    );
    expect(request.mock.calls[1][0]).toContain("anchor=msg%3Am1");
    expect(request.mock.calls[1][0]).toContain("direction=older");
  });
});
