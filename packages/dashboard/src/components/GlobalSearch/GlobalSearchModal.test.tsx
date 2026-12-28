import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import GlobalSearchModal from "./GlobalSearchModal";
import styles from "./GlobalSearchModal.module.less";
import type { useGlobalThreadSearch } from "../../hooks/useGlobalThreadSearch";

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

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
    recent: [],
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
  function renderModal(
    search = searchStub(),
    onOpenConversation = vi.fn(),
    onOpenFile = vi.fn(),
  ) {
    return render(
      <GlobalSearchModal
        open
        search={search}
        onClose={vi.fn()}
        agentNames={
          new Map([
            ["agt", "小林"],
            ["prod", "文档专家"],
          ])
        }
        onOpenConversation={onOpenConversation}
        onOpenFile={onOpenFile}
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

  it("explains file search before typing without showing a no-results message", () => {
    const search = searchStub({
      scope: "files",
      query: "",
      submittedQuery: "",
    });
    search.files.items = [];
    renderModal(search);
    expect(
      screen.getByText("输入文件名或扩展名，查找会话中的文件"),
    ).toBeInTheDocument();
    expect(screen.queryByText("没有找到匹配结果")).not.toBeInTheDocument();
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

  it("labels each source, shows time and highlights a title only once", () => {
    const search = searchStub();
    const [first, second] = search.conversations.items;
    const title = {
      ...first,
      role: "title" as const,
      title: "灰度方案",
      snippet: "灰度方案",
      agent_name: "接口专家",
      last_active: Date.now() / 1000,
    };
    search.conversations.items = [
      title,
      { ...second, role: "user" },
      { ...first, anchor_key: "m3", agent_id: "unknown" },
    ];
    renderModal(search);
    const row = screen.getByText("接口专家").closest("button")!;
    expect(row).toHaveTextContent("标题");
    expect(row).toHaveTextContent("刚刚");
    expect(row.querySelector("mark")).toHaveTextContent("灰度");
    expect(row.querySelector(`.${styles.itemMeta}`)).toBeNull();
    expect(row.textContent?.match(/灰度方案/g)).toHaveLength(1);
    expect(screen.getByText("小林").closest("button")).toHaveTextContent("我");
    expect(screen.getByText("unknown").closest("button")).toHaveTextContent(
      "助手",
    );
    expect(screen.queryByText("可以搜索")).not.toBeInTheDocument();
    expect(screen.getAllByText("会话")).toHaveLength(1);
    expect(screen.getByText("选择")).toHaveTextContent("↑↓选择");
    expect(screen.getByText("打开")).toHaveTextContent("↵打开");
    expect(screen.getByText("关闭")).toHaveTextContent("Esc关闭");
  });

  it("shows the file source, path and time and opens the selected file on Enter", async () => {
    const user = userEvent.setup();
    const search = searchStub({ scope: "files" });
    const file = search.files.items[0];
    file.last_active = Date.now() / 1000 - 125;
    const onOpenFile = vi.fn();
    renderModal(search, vi.fn(), onOpenFile);
    expect(screen.getByText("文档专家 · 灰度会话")).toBeInTheDocument();
    expect(screen.getByText("docs/notes.md")).toBeInTheDocument();
    expect(screen.getByText("2分钟前")).toBeInTheDocument();
    expect(screen.getAllByText("文件")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenCalledWith(file);
  });

  it.each([
    ["backfilling", "正在回填历史索引"],
    ["partial_failed", "部分会话索引失败"],
    ["degraded", "正文索引不可用，仍可搜索会话标题和文件名"],
  ] as const)("keeps the %s status visible", (state, label) => {
    const search = searchStub();
    search.status = { ...search.status!, state };
    renderModal(search);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("lets arrow keys and Enter navigate the recent list for an empty query", async () => {
    const user = userEvent.setup();
    const search = searchStub({ query: " ", submittedQuery: "" });
    search.recent = search.conversations.items.map((hit, i) => ({
      ...hit,
      thread_id: String(i),
      title: "最近项目" + i,
    }));
    const open = vi.fn();
    renderModal(search, open);
    expect(screen.getByText("最近会话")).toBeInTheDocument();
    expect(screen.queryByText("助手")).not.toBeInTheDocument();
    expect(screen.queryByText("加载更多")).not.toBeInTheDocument();
    const scroll = vi.fn();
    screen.getByText("最近项目1").closest("button")!.scrollIntoView = scroll;
    await user.keyboard("{ArrowDown}{Enter}");
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    expect(open).toHaveBeenCalledWith(search.recent[1]);
    expect(search.submitNow).not.toHaveBeenCalled();
  });

  it("clears the search and restores input focus", async () => {
    const user = userEvent.setup();
    const search = searchStub();
    renderModal(search);
    await user.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(search.setQuery).toHaveBeenCalledWith("");
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it.each([{ query: "新的查询" }, { loading: true }])(
    "submits a pending query on Enter %o",
    async (partial) => {
      const user = userEvent.setup();
      const search = searchStub(partial);
      const open = vi.fn();
      renderModal(search, open);
      await user.keyboard("{Enter}");
      expect(search.submitNow).toHaveBeenCalledOnce();
      expect(open).not.toHaveBeenCalled();
    },
  );

  it("opens the active ready result unless Enter is composing", async () => {
    const user = userEvent.setup();
    const search = searchStub({ query: " 灰度 " });
    const open = vi.fn();
    renderModal(search, open);
    fireEvent.keyDown(screen.getByRole("textbox"), {
      key: "Enter",
      isComposing: true,
    });
    expect(open).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(open).toHaveBeenCalledWith(search.conversations.items[1]);
    expect(search.submitNow).not.toHaveBeenCalled();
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
