import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import GlobalSearchModal from "./GlobalSearchModal";
import styles from "./GlobalSearchModal.module.less";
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
      items: ["灰度回滚", "灰度发布"].map((snippet, index) => ({
        thread_id: "t1",
        agent_id: "agt",
        title: "灰度会话",
        snippet,
        highlights: [{ start: 0, end: 2 }],
        msg_seq: index + 1,
        anchor_key: `msg:m${index + 1}`,
        last_active: 1,
        generation: 1,
      })),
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
    singleCharTitleOnly: false,
    loading: false,
    loadingMore: false,
    error: null,
    warmupError: null,
    warmup: vi.fn(),
    loadMoreConversations: vi.fn(),
    loadMoreFiles: vi.fn(),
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
        onOpenConversation={vi.fn()}
        onOpenFile={vi.fn()}
        onBackToThread={vi.fn()}
      />,
    );
  }

  it("shows exactly two tabs and only the active conversation results", () => {
    renderModal();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "会话",
      "文件",
    ]);
    expect(screen.queryByRole("tab", { name: "全部" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "会话",
    );
    expect(screen.getAllByText("灰度会话")).toHaveLength(2);
    expect(screen.queryByText("打开文件")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "专家" })).not.toBeInTheDocument();
    expect(screen.queryByText("更多")).not.toBeInTheDocument();
    expect(screen.getByText("加载更多")).toBeInTheDocument();
  });

  it("shows same-thread matches as separate highlighted buttons with a single hover layer", () => {
    renderModal();
    const rows = screen.getAllByRole("button", { name: /灰度会话/ });
    expect(rows).toHaveLength(2);
    for (const [index, row] of rows.entries()) {
      expect(row).toHaveClass(styles.item);
      expect(row.parentElement).not.toHaveClass(styles.item);
      expect(row.querySelector("mark")).toHaveTextContent("灰度");
      expect(row).toHaveTextContent(index === 0 ? "灰度回滚" : "灰度发布");
    }
    expect(
      screen.queryByRole("button", { name: /展开/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps a single active row when switching between pointer and keyboard", async () => {
    const user = userEvent.setup();
    renderModal();
    const [first, second] = screen.getAllByRole("button", { name: /灰度会话/ });
    await user.hover(second);
    expect(first).not.toHaveClass(styles.itemActive);
    expect(second).toHaveClass(styles.itemActive);
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveClass(styles.itemActive);
    expect(second).not.toHaveClass(styles.itemActive);
  });

  it("offers only a file name shortcut for empty conversation results", async () => {
    const user = userEvent.setup();
    const search = searchStub();
    search.conversations.items = [];
    search.conversations.nextCursor = null;
    renderModal(search);
    expect(screen.getByText("没有找到匹配结果")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "在专家中搜索" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "按文件名查找" }));
    expect(vi.mocked(search.setScope).mock.calls).toEqual([["files"]]);
    expect(search.setQuery).not.toHaveBeenCalled();
  });

  it("shows scanning instead of shortcuts or load more while filling files", () => {
    const search = searchStub({ scope: "files" });
    search.files = {
      ...search.files,
      items: [],
      nextCursor: "pending",
      scanPending: true,
    };
    renderModal(search);
    expect(screen.getByText("正在继续查找")).toBeInTheDocument();
    expect(screen.queryByText("按文件名查找")).not.toBeInTheDocument();
    expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
  });

  it.each(["conversations", "files"] as const)(
    "limits the single-character title hint to conversations on the %s tab",
    (scope) => {
      renderModal(searchStub({ scope, query: "a", singleCharTitleOnly: true }));
      const hint = screen.queryByText(
        "单个非中文字符只匹配会话标题，输入至少 2 个字符可搜索正文。",
      );
      if (scope === "conversations") expect(hint).toBeInTheDocument();
      else expect(hint).not.toBeInTheDocument();
    },
  );

  it("submits immediately on Enter", async () => {
    const user = userEvent.setup();
    const search = searchStub();
    render(
      <GlobalSearchModal
        open
        search={search}
        onClose={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={() => undefined}
        onBackToThread={() => undefined}
      />,
    );
    await user.click(screen.getByLabelText("搜索会话或文件名"));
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
