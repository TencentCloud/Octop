import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  threadSearchApi,
  type SearchQueryParams,
  type SearchResponse,
} from "../../api/modules/threadSearch";
import { CurrentUserProvider } from "../../hooks/useCurrentUser";
import GlobalSearchHost from "./GlobalSearchHost";
import {
  closeGlobalSearch,
  openGlobalSearch,
  takePendingSearchJump,
  readGlobalSearchSnapshot,
  clearGlobalSearchSnapshot,
} from "./globalSearchSession";

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));
vi.mock("../../context/AgentContext", () => ({
  useAgent: () => ({ agents: [{ agent_id: "lumen", name: "星图专家" }] }),
}));

vi.mock("../../api/modules/threadSearch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../api/modules/threadSearch")>();
  return {
    ...actual,
    threadSearchApi: {
      warmup: vi.fn(),
      recent: vi.fn().mockResolvedValue({ items: [] }),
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

function fileHit(filename: string) {
  return {
    thread_id: "filethread",
    agent_id: "atlas",
    producer_agent_id: "lumen",
    title: "files",
    filename,
    relative_path: `notes/${filename}`,
    last_active: 1,
    highlights: [],
  };
}

function scopedResponse({ q, scope }: SearchQueryParams): SearchResponse {
  const conversation =
    q === "分批查找"
      ? {
          thread_id: "batch",
          agent_id: "lumen",
          title: "项目第01期",
          snippet: "分批查找",
          highlights: [],
          msg_seq: 1,
          anchor_key: "msg:b1",
          last_active: 1,
          generation: 1,
        }
      : {
          thread_id: "middle",
          agent_id: "lumen",
          title: "秋季发布日程",
          snippet: "星图",
          highlights: [],
          msg_seq: 42,
          anchor_key: "msg:m42",
          last_active: 1,
          generation: 1,
        };
  return {
    items:
      scope === "files" && q === "星图方案"
        ? [fileHit("星图方案.md")]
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

function mockIntersection() {
  let intersect: () => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  return () => intersect();
}

function CurrentPath() {
  return <output data-testid="current-path">{useLocation().pathname}</output>;
}

function renderHost(isProjectLayout = false) {
  return render(
    <CurrentUserProvider user={{ id: 1 } as never} setUser={() => undefined}>
      <MemoryRouter initialEntries={[isProjectLayout ? "/session" : "/chat"]}>
        <GlobalSearchHost isProjectLayout={isProjectLayout} />
        <CurrentPath />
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
    clearGlobalSearchSnapshot();
    takePendingSearchJump();
  });
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("GlobalSearchHost restore", () => {
  it.each(["button", "scroll"])(
    "shows all 25 files via %s and stops at the last page",
    async (method) => {
      const user = userEvent.setup();
      const intersect = mockIntersection();
      const files = Array.from({ length: 25 }, (_, index) =>
        fileHit(`星图${index + 1}.md`),
      );
      search.mockImplementation(async (params) => ({
        ...scopedResponse(params),
        items:
          params.scope !== "files"
            ? []
            : params.cursor
              ? files.slice(20)
              : files.slice(0, 20),
        next_cursor: params.scope === "files" && !params.cursor ? "f20" : null,
      }));
      renderHost();
      await act(async () => {
        openGlobalSearch();
      });
      const input = await screen.findByRole("textbox");
      await user.type(input, "星图");
      await user.click(
        await screen.findByRole("button", { name: "按文件名查找" }),
      );
      expect(input).toHaveValue("星图");
      const loadButton = await screen.findByRole("button", {
        name: "加载更多",
      });
      expect(screen.getAllByText(/^星图\d+\.md$/)).toHaveLength(20);
      if (method === "button") {
        await user.click(loadButton);
      } else {
        await act(async () => {
          intersect();
        });
      }
      expect(await screen.findByText("星图25.md")).toBeInTheDocument();
      expect(screen.getAllByText(/^星图\d+\.md$/)).toHaveLength(25);
      expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
      expect(
        search.mock.calls.map(([{ scope, q, cursor }]) => [scope, q, cursor]),
      ).toEqual([
        ["conversations", "星图", undefined],
        ["files", "星图", undefined],
        ["files", "星图", "f20"],
      ]);
    },
  );

  it.each(["button", "scroll"])(
    "opens the exact anchor of a same-thread match from the second page via %s",
    async (method) => {
      const user = userEvent.setup();
      const intersect = mockIntersection();
      const items = Array.from({ length: 25 }, (_, i) => ({
        thread_id: "middle",
        agent_id: "lumen",
        title: "秋季发布日程",
        snippet: `星图计划 ${i + 1}`,
        highlights: [],
        msg_seq: i + 1,
        anchor_key: `msg:m${i + 1}`,
        last_active: 1,
        generation: 1,
      }));
      search.mockImplementation(async (params) => ({
        ...scopedResponse(params),
        items: params.cursor ? items.slice(20) : items.slice(0, 20),
        next_cursor: params.cursor ? null : "c20",
      }));
      renderHost(true);
      await act(async () => {
        openGlobalSearch();
      });
      await user.type(await screen.findByRole("textbox"), "星图");
      const loadButton = await screen.findByRole("button", {
        name: "加载更多",
      });
      expect(screen.getAllByText("秋季发布日程")).toHaveLength(20);
      if (method === "button") {
        await user.click(loadButton);
      } else {
        await act(async () => {
          intersect();
        });
      }
      const target = await screen.findByText("星图计划 24");
      expect(screen.getAllByText("秋季发布日程")).toHaveLength(25);
      expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
      expect(
        search.mock.calls.map(([{ scope, cursor }]) => [scope, cursor]),
      ).toEqual([
        ["conversations", undefined],
        ["conversations", "c20"],
      ]);
      await user.click(target);
      expect(screen.getByTestId("current-path")).toHaveTextContent(
        /^\/session\/middle$/,
      );
      expect(takePendingSearchJump()).toEqual({
        kind: "conversation",
        agentId: "lumen",
        threadId: "middle",
        anchorKey: "msg:m24",
      });
      expect(readGlobalSearchSnapshot()).toEqual({
        identityKey: "1::",
        query: "星图",
        scope: "conversations",
        scrollTop: 0,
      });
    },
  );

  it("opens a recent title without passing a query to the thread", async () => {
    const user = userEvent.setup();
    vi.mocked(threadSearchApi.recent).mockResolvedValueOnce({
      items: [
        {
          thread_id: "recent",
          agent_id: "lumen",
          title: "最近项目",
          snippet: "",
          msg_seq: null,
          anchor_key: null,
          generation: 1,
          last_active: 1,
          highlights: [],
          role: "title",
        },
      ],
    });
    renderHost();
    await act(async () => {
      openGlobalSearch();
    });
    expect(await screen.findByText("最近会话")).toBeInTheDocument();
    expect(screen.getByText("星图专家")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("current-path")).toHaveTextContent(
      /^\/chat\/lumen\/recent$/,
    );
    expect(search).not.toHaveBeenCalled();
    expect(takePendingSearchJump()).toEqual({
      kind: "conversation",
      agentId: "lumen",
      threadId: "recent",
      anchorKey: null,
    });
  });

  it("searches the new keyword after opening a hit and pressing Meta+K", async () => {
    const user = userEvent.setup();
    renderHost();
    await act(async () => {
      openGlobalSearch();
    });
    const input = await screen.findByPlaceholderText("搜索会话或文件名");
    await waitFor(() => {
      expect(warmup).toHaveBeenCalled();
    });
    await user.type(input, "星图");
    await screen.findByText("秋季发布日程");
    await user.click(screen.getByText("秋季发布日程"));
    await user.keyboard("{Meta>}k{/Meta}");
    const restored = await screen.findByPlaceholderText("搜索会话或文件名");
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
    renderHost(true);
    await act(async () => {
      openGlobalSearch();
    });
    const input = await screen.findByPlaceholderText("搜索会话或文件名");
    await waitFor(() => {
      expect(warmup).toHaveBeenCalled();
    });
    await user.type(input, "星图方案");
    await user.click(
      await screen.findByRole("button", { name: "按文件名查找" }),
    );
    expect(input).toHaveValue("星图方案");
    await screen.findByText("星图方案.md");
    await user.click(screen.getByRole("button", { name: "打开文件" }));
    expect(screen.getByTestId("current-path")).toHaveTextContent(
      /^\/session\/filethread$/,
    );
    expect(takePendingSearchJump()).toEqual({
      kind: "file",
      agentId: "atlas",
      threadId: "filethread",
      producerAgentId: "lumen",
      relativePath: "notes/星图方案.md",
      filename: "星图方案.md",
    });
    await user.keyboard("{Meta>}k{/Meta}");
    const restored = await screen.findByPlaceholderText("搜索会话或文件名");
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

  it("saves snapshot when toggled closed with Meta+K and ignores Meta+Shift+K", async () => {
    const user = userEvent.setup();
    renderHost();
    await act(async () => {
      openGlobalSearch();
    });
    const input = await screen.findByPlaceholderText("搜索会话或文件名");
    await user.type(input, "分批查找");
    await screen.findByText("项目第01期");

    // Shift+Meta+K must not close the modal.
    fireEvent.keyDown(window, { key: "k", metaKey: true, shiftKey: true });
    expect(screen.getByPlaceholderText("搜索会话或文件名")).toBeInTheDocument();

    // Meta+K closes and preserves the query snapshot.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(
      screen.queryByPlaceholderText("搜索会话或文件名"),
    ).not.toBeInTheDocument();

    // Reopening with Meta+K restores the saved query.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByPlaceholderText("搜索会话或文件名")).toHaveValue(
      "分批查找",
    );
  });
});
