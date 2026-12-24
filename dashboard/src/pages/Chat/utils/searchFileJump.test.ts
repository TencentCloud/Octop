import { afterEach, describe, expect, it, vi } from "vitest";
import { threadSearchApi } from "../../../api/modules/threadSearch";
import { probeAuthResource } from "../../../api/request";
import { ApiResponseError } from "../../../api/responseError";
import { fetchAndSyncSessionArtifacts } from "../hooks/useSessions";
import { revalidateSearchFileJump } from "./searchFileJump";

vi.mock("../../../api/modules/threadSearch", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../api/modules/threadSearch")
  >();
  return {
    ...actual,
    threadSearchApi: {
      ...actual.threadSearchApi,
      search: vi.fn(),
    },
  };
});

vi.mock("../../../api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/request")>();
  return {
    ...actual,
    probeAuthResource: vi.fn(),
  };
});

vi.mock("../hooks/useSessions", () => ({
  fetchAndSyncSessionArtifacts: vi.fn(),
}));

const search = vi.mocked(threadSearchApi.search);
const probe = vi.mocked(probeAuthResource);
const artifacts = vi.mocked(fetchAndSyncSessionArtifacts);

const jump = {
  kind: "file" as const,
  agentId: "agt",
  threadId: "t1",
  producerAgentId: "prod",
  relativePath: "docs/notes.md",
  filename: "notes.md",
};

function fileHit(
  producer: string,
  path = "docs/notes.md",
): {
  thread_id: string;
  agent_id: string;
  producer_agent_id: string;
  title: string;
  filename: string;
  relative_path: string;
  last_active: number;
  highlights: [];
} {
  return {
    thread_id: "t1",
    agent_id: "agt",
    producer_agent_id: producer,
    title: "notes",
    filename: "notes.md",
    relative_path: path,
    last_active: 1,
    highlights: [],
  };
}

function filePage(
  items: ReturnType<typeof fileHit>[],
  next_cursor: string | null = null,
) {
  return {
    items,
    next_cursor,
    scan_pending: Boolean(next_cursor),
    index_state: "complete" as const,
    build_epoch: 1,
    truncated: false,
    single_char_title_only: false,
    cursor_stale: false,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("revalidateSearchFileJump", () => {
  it("opens only when search returns the same producer and path", async () => {
    search.mockResolvedValue(filePage([fileHit("prod")]));
    probe.mockResolvedValue(undefined);
    const verified = await revalidateSearchFileJump(jump);
    expect(verified).toEqual({
      status: "ok",
      file: expect.objectContaining({
        relative_path: "docs/notes.md",
        producer_agent_id: "prod",
      }),
    });
    expect(probe).toHaveBeenCalled();
  });

  it("pages while next_cursor remains until the exact producer and path match", async () => {
    search
      .mockResolvedValueOnce(filePage([fileHit("other")], "c2"))
      .mockResolvedValueOnce(filePage([fileHit("prod")]));
    probe.mockResolvedValue(undefined);
    const verified = await revalidateSearchFileJump(jump);
    expect(verified.status).toBe("ok");
    expect(search.mock.calls.map((call) => call[0].cursor)).toEqual([
      undefined,
      "c2",
    ]);
  });

  it("rejects a hit whose producer no longer matches", async () => {
    search.mockResolvedValue(filePage([fileHit("other")]));
    artifacts.mockResolvedValue([]);
    await expect(revalidateSearchFileJump(jump)).resolves.toEqual({
      status: "denied",
    });
    expect(probe).not.toHaveBeenCalled();
  });

  it("does not treat an unowned artifact path as the producer file", async () => {
    search.mockResolvedValue(filePage([]));
    artifacts.mockResolvedValue([{ path: "docs/notes.md" }]);
    await expect(revalidateSearchFileJump(jump)).resolves.toEqual({
      status: "denied",
    });
    expect(probe).not.toHaveBeenCalled();
  });

  it("reports missing when the association is still visible but the file is gone", async () => {
    search.mockResolvedValue(filePage([fileHit("prod")]));
    probe.mockRejectedValue(new ApiResponseError(404, null, null));
    await expect(revalidateSearchFileJump(jump)).resolves.toEqual({
      status: "missing",
    });
  });

  it("reports denied when the file probe is forbidden", async () => {
    search.mockResolvedValue(filePage([fileHit("prod")]));
    probe.mockRejectedValue(new ApiResponseError(403, null, null));
    await expect(revalidateSearchFileJump(jump)).resolves.toEqual({
      status: "denied",
    });
  });
});
