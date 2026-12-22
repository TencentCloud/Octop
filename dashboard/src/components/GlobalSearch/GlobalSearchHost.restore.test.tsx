import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  threadSearchApi,
  type SearchQueryParams,
  type SearchResponse,
} from "../../api/modules/threadSearch";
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

function scopedResponse({ q, scope }: SearchQueryParams): SearchResponse {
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
    items:
      scope === "files" && q === "星图方案"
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
        : scope === "conversations" && q !== "星图方案"
        ? [conversation]
        : [],
    next_cursor: null,
    scan_pending: false,
    index_state: "complete" as const,
    build_epoch: 1,
    truncated: false,
    single_char_title_only: false,
    cursor_stale: false,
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
  search.mockImplementation(async (params) => scopedResponse(params));
});

afterEach(() => {
  act(() => {
    closeGlobalSearch();
  });
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("GlobalSearchHost restore", () => {
  it.each(["button", "scroll"])(
    "shows all 25 experts via %s and stops at the last page",
    async (method) => {
      const user = userEvent.setup();
      let intersect: (() => void) | undefined;
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(
            callback: (entries: { isIntersecting: boolean }[]) => void,
          ) {
            intersect = () => callback([{ isIntersecting: true }]);
          }
          observe() {}
          disconnect() {}
        },
      );
      const experts = Array.from({ length: 25 }, (_, index) => ({
        agent_id: String(index),
        name: "星图专家" + (index + 1),
        description: null,
        name_highlights: [],
        description_highlights: [],
      }));
      search.mockImplementation(async (params) => ({
        ...scopedResponse(params),
        items:
          params.scope !== "experts"
            ? []
            : params.cursor
            ? experts.slice(20)
            : experts.slice(0, 20),
        next_cursor:
          params.scope === "experts" && !params.cursor ? "e20" : null,
      }));
      renderHost();
      await act(async () => {
        openGlobalSearch();
      });
      const input = await screen.findByRole("textbox");
      await user.type(input, "星图");
      await user.click(
        await screen.findByRole("button", { name: "在专家中搜索" }),
      );
      expect(input).toHaveValue("星图");
      const loadButton = await screen.findByRole("button", {
        name: "加载更多",
      });
      expect(screen.getAllByText(/^星图专家/)).toHaveLength(20);
      if (method === "button") {
        await user.click(loadButton);
      } else {
        expect(intersect).toBeDefined();
        await act(async () => {
          intersect?.();
        });
      }
      expect(await screen.findByText("星图专家25")).toBeInTheDocument();
      expect(screen.getAllByText(/^星图专家/)).toHaveLength(25);
      expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
      expect(
        search.mock.calls.map(([{ scope, q, cursor }]) => [scope, q, cursor]),
      ).toEqual([
        ["conversations", "星图", undefined],
        ["experts", "星图", undefined],
        ["experts", "星图", "e20"],
      ]);
    },
  );

  it("searches the new keyword after opening a hit and pressing Meta+K", async () => {
    const user = userEvent.setup();
    renderHost();
    await act(async () => {
      openGlobalSearch();
    });
    const input = await screen.findByPlaceholderText("搜索会话、文件或专家");
    await waitFor(() => {
      expect(warmup).toHaveBeenCalled();
    });
    await user.type(input, "星图");
    await screen.findByText("秋季发布日程");
    await user.click(screen.getByText("秋季发布日程"));
    await user.keyboard("{Meta>}k{/Meta}");
    const restored = await screen.findByPlaceholderText("搜索会话、文件或专家");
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
    const input = await screen.findByPlaceholderText("搜索会话、文件或专家");
    await waitFor(() => {
      expect(warmup).toHaveBeenCalled();
    });
    await user.type(input, "星图方案");
    await user.click(
      await screen.findByRole("button", { name: "在文件中搜索" }),
    );
    expect(input).toHaveValue("星图方案");
    await screen.findByText("星图方案.md");
    await user.click(screen.getByRole("button", { name: "打开文件" }));
    await user.keyboard("{Meta>}k{/Meta}");
    const restored = await screen.findByPlaceholderText("搜索会话、文件或专家");
    expect(restored).toHaveValue("星图方案");
    expect(screen.getByRole("tab", { name: "文件" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() => {
      expect(search.mock.calls.some((call) => call[0].q === "星图方案")).toBe(
        true,
      );
    });
    search.mockClear();
    await user.clear(restored);
    await user.type(restored, "分批查找");
    await waitFor(() => {
      expect(search).toHaveBeenCalledWith(
        expect.objectContaining({ q: "分批查找", scope: "files" }),
      );
    });
    await user.click(screen.getByRole("tab", { name: "会话" }));
    expect(await screen.findByText("项目第01期")).toBeInTheDocument();
  });
});
