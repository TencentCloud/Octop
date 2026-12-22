import { afterEach, describe, expect, it, vi } from "vitest";
import { threadSearchApi } from "../../../api/modules/threadSearch";
import { probeAuthResource } from "../../../api/request";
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

afterEach(() => {
  vi.clearAllMocks();
});

describe("revalidateSearchFileJump", () => {
  it("opens only when search returns the same producer and path", async () => {
    search.mockResolvedValue({
      items: [
        {
          thread_id: "t1",
          agent_id: "agt",
          producer_agent_id: "prod",
          title: "notes",
          filename: "notes.md",
          relative_path: "docs/notes.md",
          last_active: 1,
          highlights: [],
        },
      ],
      next_cursor: null,
      scan_pending: false,
      index_state: "complete",
      build_epoch: 1,
      truncated: false,
      single_char_title_only: false,
      cursor_stale: false,
    });
    probe.mockResolvedValue(undefined);
    const verified = await revalidateSearchFileJump(jump);
    expect(verified?.relative_path).toBe("docs/notes.md");
    expect(verified?.producer_agent_id).toBe("prod");
    expect(probe).toHaveBeenCalled();
  });

  it("rejects a hit whose producer no longer matches", async () => {
    search.mockResolvedValue({
      items: [
        {
          thread_id: "t1",
          agent_id: "agt",
          producer_agent_id: "other",
          title: "notes",
          filename: "notes.md",
          relative_path: "docs/notes.md",
          last_active: 1,
          highlights: [],
        },
      ],
      next_cursor: null,
      scan_pending: false,
      index_state: "complete",
      build_epoch: 1,
      truncated: false,
      single_char_title_only: false,
      cursor_stale: false,
    });
    artifacts.mockResolvedValue([]);
    await expect(revalidateSearchFileJump(jump)).resolves.toBeNull();
    expect(probe).not.toHaveBeenCalled();
  });
});
