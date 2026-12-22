import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { threadSearchApi } from "../../api/modules/threadSearch";
import { CurrentUserProvider } from "../../hooks/useCurrentUser";
import GlobalSearchHost from "./GlobalSearchHost";
import { closeGlobalSearch, openGlobalSearch } from "./globalSearchSession";

vi.mock("../../api/modules/threadSearch", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../api/modules/threadSearch")
  >();
  return {
    ...actual,
    threadSearchApi: {
      warmup: vi.fn(),
      status: vi.fn(),
      search: vi.fn(),
      historyAround: vi.fn(),
    },
  };
});

const warmup = vi.mocked(threadSearchApi.warmup);
const status = vi.mocked(threadSearchApi.status);
const search = vi.mocked(threadSearchApi.search);

function statusSnap() {
  return {
    activated: true,
    state: "complete" as const,
    build_epoch: 1,
    total_threads: 2,
    ready_threads: 2,
    pending_ready_threads: 0,
    pending_legacy_threads: 0,
    failed_threads: 0,
    running: false,
  };
}

function allResponse(q: string) {
  const conversation =
    q === "分批查找"
      ? {
          thread_id: "batch",
          agent_id: "lumen",
          title: "项目第01期",
          last_active: 1,
          hit_count: 1,
          best_hit: {
            thread_id: "batch",
            agent_id: "lumen",
            title: "项目第01期",
            snippet: "分批查找",
            highlights: [],
            msg_seq: 1,
            anchor_key: "msg:b1",
            last_active: 1,
            generation: 1,
          },
        }
      : {
          thread_id: "middle",
          agent_id: "lumen",
          title: "秋季发布日程",
          last_active: 1,
          hit_count: 1,
          best_hit: {
            thread_id: "middle",
            agent_id: "lumen",
            title: "秋季发布日程",
            snippet: "星图",
            highlights: [],
            msg_seq: 42,
            anchor_key: "msg:m42",
            last_active: 1,
            generation: 1,
          },
        };
  return {
    items: [],
    next_cursor: null,
    scan_pending: false,
    index_state: "complete" as const,
    build_epoch: 1,
    truncated: false,
    single_char_title_only: false,
    cursor_stale: false,
    experts: [],
    files: {
      items:
        q === "星图方案"
          ? [
              {
                thread_id: "filethread",
                agent_id: "atlas",
                producer_agent_id: "lumen",
                title: "files",
                filename: "星图方案.md",
                relative_path: "notes/星图方案.md",
                last_active: 1,
                highlights: [],
              },
            ]
          : [],
      next_cursor: null,
      scan_pending: false,
      truncated: false,
      cursor_stale: false,
    },
    conversations: {
      items: q === "星图方案" ? [] : [conversation],
      next_cursor: null,
      scan_pending: false,
      truncated: false,
      single_char_title_only: false,
      cursor_stale: false,
    },
  };
}

function renderHost() {
  return render(
    <CurrentUserProvider user={{ id: 1 } as never} setUser={() => undefined}>
      <MemoryRouter>
        <GlobalSearchHost onOpenFilePreview={() => undefined} />
      </MemoryRouter>
    </CurrentUserProvider>,
  );
}

beforeEach(() => {
  warmup.mockResolvedValue(statusSnap());
  status.mockResolvedValue(statusSnap());
  search.mockImplementation(async (params) => allResponse(params.q));
});

afterEach(() => {
  act(() => {
    closeGlobalSearch();
  });
  vi.clearAllMocks();
});

describe("GlobalSearchHost restore", () => {
  it("searches the new keyword after opening a hit and pressing Meta+K", async () => {
    const user = userEvent.setup();
    renderHost();
    await act(async () => {
      openGlobalSearch();
    });
    const input = await screen.findByPlaceholderText("搜索专家、文件或会话");
    await waitFor(() => {
      expect(warmup).toHaveBeenCalled();
    });
    await user.type(input, "星图");
    await screen.findByText("秋季发布日程");
    await user.click(screen.getByText("秋季发布日程"));
    await user.keyboard("{Meta>}k{/Meta}");
    const restored = await screen.findByPlaceholderText("搜索专家、文件或会话");
    expect(restored).toHaveValue("星图");
    await waitFor(() => {
      expect(search.mock.calls.some((call) => call[0].q === "星图")).toBe(true);
    });
    search.mockClear();
    await user.clear(restored);
    await user.type(restored, "分批查找");
    await waitFor(() => {
      expect(search.mock.calls.some((call) => call[0].q === "分批查找")).toBe(
        true,
      );
    });
    expect(await screen.findByText("项目第01期")).toBeInTheDocument();
    expect(screen.queryByText("秋季发布日程")).not.toBeInTheDocument();
  });

  it("searches a new keyword after reopening search from a file preview", async () => {
    const user = userEvent.setup();
    renderHost();
    await act(async () => {
      openGlobalSearch();
    });
    const input = await screen.findByPlaceholderText("搜索专家、文件或会话");
    await waitFor(() => {
      expect(warmup).toHaveBeenCalled();
    });
    await user.type(input, "星图方案");
    await screen.findByText("星图方案.md");
    await user.click(screen.getByRole("button", { name: "打开文件" }));
    await user.keyboard("{Meta>}k{/Meta}");
    const restored = await screen.findByPlaceholderText("搜索专家、文件或会话");
    expect(restored).toHaveValue("星图方案");
    await waitFor(() => {
      expect(search.mock.calls.some((call) => call[0].q === "星图方案")).toBe(
        true,
      );
    });
    search.mockClear();
    await user.clear(restored);
    await user.type(restored, "分批查找");
    await waitFor(() => {
      expect(search.mock.calls.some((call) => call[0].q === "分批查找")).toBe(
        true,
      );
    });
    expect(await screen.findByText("项目第01期")).toBeInTheDocument();
  });
});
