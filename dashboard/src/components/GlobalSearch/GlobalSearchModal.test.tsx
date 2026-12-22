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
    scope: "all",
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
    },
    experts: {
      items: [
        {
          agent_id: "agt",
          name: "灰度专家",
          description: "desc",
          highlights: [],
        },
      ],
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
  } as ReturnType<typeof useGlobalThreadSearch>;
}

describe("GlobalSearchModal", () => {
  it("keeps experts, files, and conversations as separate All sections", () => {
    render(
      <GlobalSearchModal
        open
        search={searchStub()}
        onClose={() => undefined}
        onOpenExpert={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={() => undefined}
        onBackToThread={() => undefined}
      />,
    );
    expect(screen.getByText("专家")).toBeInTheDocument();
    expect(screen.getByText("文件")).toBeInTheDocument();
    expect(screen.getByText("会话")).toBeInTheDocument();
    expect(screen.getByText("打开文件")).toBeInTheDocument();
    expect(screen.getByText("回到会话")).toBeInTheDocument();
    expect(screen.getByText("加载更多")).toBeInTheDocument();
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
    await user.click(screen.getByLabelText("搜索专家、文件或会话"));
    await user.keyboard("{Enter}");
    expect(search.submitNow).toHaveBeenCalled();
  });

  it("does not steal Enter from a focused action button", async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    render(
      <GlobalSearchModal
        open
        search={searchStub()}
        onClose={() => undefined}
        onOpenExpert={() => undefined}
        onOpenConversation={() => undefined}
        onOpenFile={onOpenFile}
        onBackToThread={() => undefined}
      />,
    );
    screen.getByText("打开文件").focus();
    await user.keyboard("{Enter}");
    expect(onOpenFile).toHaveBeenCalled();
  });

  it("shows a close control and wraps long file paths", () => {
    render(
      <GlobalSearchModal
        open
        search={searchStub({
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
