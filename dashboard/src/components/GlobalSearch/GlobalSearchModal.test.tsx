import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import GlobalSearchModal from "./GlobalSearchModal";
import type { useGlobalThreadSearch } from "../../hooks/useGlobalThreadSearch";

function searchStub(
  partial: Partial<ReturnType<typeof useGlobalThreadSearch>> = {},
): ReturnType<typeof useGlobalThreadSearch> {
  return {
    query: "灰度",
    setQuery: vi.fn(),
    submitNow: vi.fn(),
    submittedQuery: "灰度",
    scope: "conversations",
    setScope: vi.fn(),
    status: {
      activated: true,
      state: "complete",
      build_epoch: 1,
      total_threads: 1,
      ready_threads: 1,
      pending_ready_threads: 0,
      pending_legacy_threads: 0,
      failed_threads: 0,
      running: false,
    },
    indexState: "complete",
    progress: 100,
    conversations: {
      items: [
        {
          thread_id: "t1",
          agent_id: "agt",
          title: "灰度会话",
          last_active: 1,
          hit_count: 2,
          best_hit: {
            thread_id: "t1",
            agent_id: "agt",
            title: "灰度会话",
            snippet: "灰度回滚",
            highlights: [{ start: 0, end: 2 }],
            msg_seq: 3,
            anchor_key: "msg:m1",
            last_active: 1,
            generation: 1,
          },
        },
      ],
      nextCursor: "c2",
      scanPending: false,
      truncated: false,
      loadedQuery: "灰度",
    },
    files: {
      items: [
        {
          thread_id: "t1",
          agent_id: "agt",
          producer_agent_id: "prod",
          title: "灰度会话",
          filename: "notes.md",
          relative_path: "docs/notes.md",
          last_active: 1,
          highlights: [],
        },
      ],
      nextCursor: null,
      scanPending: false,
      truncated: false,
      loadedQuery: "灰度",
    },
    experts: {
      items: [
        {
          agent_id: "agt",
          name: "灰度专家",
          description: "desc",
          name_highlights: [{ start: 0, end: 2 }],
          description_highlights: [],
        },
      ],
      nextCursor: null,
      scanPending: false,
      truncated: false,
      loadedQuery: "灰度",
    },
    expanded: null,
    expandedThreadId: null,
    expandThread: vi.fn(),
    collapseThread: vi.fn(),
    singleCharTitleOnly: false,
    loading: false,
    loadingMore: false,
    error: null,
    warmupError: null,
    warmup: vi.fn(),
    loadMoreConversations: vi.fn(),
    loadMoreFiles: vi.fn(),
    loadMoreExperts: vi.fn(),
    loadMoreExpanded: vi.fn(),
    dropFileHit: vi.fn(),
    retry: vi.fn(),
    retryFailedIndex: vi.fn(),
    restoreSnapshot: vi.fn(),
    takeSnapshot: vi.fn(),
    refreshVisibility: vi.fn(),
    setScrollTop: vi.fn(),
    scrollTop: 0,
    buildEpoch: 1,
    ...partial,
  };
}

describe("GlobalSearchModal", () => {
  function renderModal(search = searchStub()) {
    return render(
      <GlobalSearchModal
        open
        search={search}
        onClose={vi.fn()}
        onOpenExpert={vi.fn()}
        onOpenConversation={vi.fn()}
        onOpenFile={vi.fn()}
        onBackToThread={vi.fn()}
      />,
    );
  }

  it("shows exactly three tabs and only the active conversation results", () => {
    renderModal();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "会话",
      "文件",
      "专家",
    ]);
    expect(screen.queryByRole("tab", { name: "全部" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "会话",
    );
    expect(screen.getByText("灰度会话")).toBeInTheDocument();
    expect(screen.queryByText("打开文件")).not.toBeInTheDocument();
    expect(
      screen.queryByText("专家", { selector: "span" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("更多")).not.toBeInTheDocument();
    expect(screen.getByText("加载更多")).toBeInTheDocument();
  });

  it("keeps description-only highlights out of the team name", () => {
    const search = searchStub({
      scope: "experts",
      query: "采购",
      submittedQuery: "采购",
    });
    search.experts.items = [
      {
        agent_id: "audit",
        name: "天文小组",
        description: "采购合同复核",
        name_highlights: [],
        description_highlights: [{ start: 0, end: 2 }],
        kind: "team",
      },
    ];
    const { container } = renderModal(search);
    expect(
      screen.getByText("天文小组").parentElement?.querySelector("mark"),
    ).toBeNull();
    expect(screen.getByText("团队")).toBeInTheDocument();
    expect(container.querySelectorAll("mark")).toHaveLength(1);
    expect(
      screen.getByText("采购", { selector: "mark" }).parentElement,
    ).toHaveTextContent("采购合同复核");
  });

  it("highlights expert names separately without a team badge", () => {
    renderModal(searchStub({ scope: "experts" }));
    expect(
      screen.getByText("灰度", { selector: "mark" }).parentElement,
    ).toHaveTextContent("灰度专家");
    expect(screen.queryByText("团队")).not.toBeInTheDocument();
    expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
  });

  it("offers both search shortcuts for empty conversation results", async () => {
    const user = userEvent.setup();
    const search = searchStub();
    search.conversations.items = [];
    search.conversations.nextCursor = null;
    renderModal(search);
    expect(screen.getByText("没有找到匹配结果")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "在文件中搜索" }));
    await user.click(screen.getByRole("button", { name: "在专家中搜索" }));
    expect(vi.mocked(search.setScope).mock.calls).toEqual([
      ["files"],
      ["experts"],
    ]);
    expect(search.setQuery).not.toHaveBeenCalled();
  });

  it("shows scanning instead of shortcuts or load more while filling experts", () => {
    const search = searchStub({ scope: "experts" });
    search.experts = {
      ...search.experts,
      items: [],
      nextCursor: "pending",
      scanPending: true,
    };
    renderModal(search);
    expect(screen.getByText("正在继续查找")).toBeInTheDocument();
    expect(screen.queryByText("在文件中搜索")).not.toBeInTheDocument();
    expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
  });

  it("shows the non-CJK single character hint", () => {
    render(
      <GlobalSearchModal
        open
        search={searchStub({ query: "a", singleCharTitleOnly: true })}
        onClose={() => undefined}
        onOpenExpert={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={() => undefined}
        onBackToThread={() => undefined}
      />,
    );
    expect(
      screen.getByText(
        "单个非中文字符只匹配会话标题，输入至少 2 个字符可搜索正文。",
      ),
    ).toBeInTheDocument();
  });

  it("submits immediately on Enter", async () => {
    const user = userEvent.setup();
    const search = searchStub();
    render(
      <GlobalSearchModal
        open
        search={search}
        onClose={() => undefined}
        onOpenExpert={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={() => undefined}
        onBackToThread={() => undefined}
      />,
    );
    await user.click(screen.getByLabelText("搜索会话、文件或专家"));
    await user.keyboard("{Enter}");
    expect(search.submitNow).toHaveBeenCalled();
  });

  it("does not steal Enter from a focused action button", async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    render(
      <GlobalSearchModal
        open
        search={searchStub({ scope: "files" })}
        onClose={() => undefined}
        onOpenExpert={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={onOpenFile}
        onBackToThread={() => undefined}
      />,
    );
    expect(screen.getByText("回到会话")).toBeInTheDocument();
    screen.getByText("打开文件").focus();
    await user.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenCalled();
  });

  it("shows a close control and wraps long file paths", () => {
    render(
      <GlobalSearchModal
        open
        search={searchStub({
          scope: "files",
          files: {
            items: [
              {
                thread_id: "t1",
                agent_id: "agt",
                producer_agent_id: "prod",
                title: "灰度会话",
                filename: "notes.md",
                relative_path:
                  "very/long/nested/workspace/path/that/should/wrap/notes.md",
                last_active: 1,
                highlights: [],
              },
            ],
            nextCursor: null,
            scanPending: false,
            truncated: false,
            loadedQuery: "灰度",
          },
        })}
        onClose={() => undefined}
        onOpenExpert={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={() => undefined}
        onBackToThread={() => undefined}
      />,
    );
    expect(screen.getByLabelText("关闭搜索")).toBeInTheDocument();
    expect(
      screen.getByText(
        "very/long/nested/workspace/path/that/should/wrap/notes.md",
      ),
    ).toBeInTheDocument();
  });
});
