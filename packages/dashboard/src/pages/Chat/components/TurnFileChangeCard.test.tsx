import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@octop/ui";
import { ChatFilePreviewProvider } from "../ChatFilePreviewContext";
import type { ChatMessage } from "../hooks/useChat";
import TurnFileChangeCard, { turnSummaryCache } from "./TurnFileChangeCard";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const templates: Record<string, string> = {
        "chat.fileChangePending": "进行中",
        "chat.fileChangeMore": "还有 {{count}} 个",
        "chat.editFileCard": "编辑了{{count}}个文件",
        "git.filesChanged": "{{count}} 个文件变更",
        "git.review": "Review",
        "git.turnReview": "查看本轮改动",
        "git.open": "打开",
        "git.undo": "撤销",
        "git.reverted": "已撤销",
        "git.rewindSafe": "可回滚",
        "git.rewindUnsafe": "已被外部修改",
        "git.rewindIgnored": "已忽略",
        "git.rewindCannotApply": "有文件在本轮之后被修改，无法安全回滚。",
        "git.diffUnavailable": "暂时无法预览这份 Diff。",
        "git.rewindApply": "回滚",
      };
      let text = templates[key] ?? key;
      if (opts) {
        for (const [name, value] of Object.entries(opts)) {
          if (typeof value === "number") {
            text = text.replaceAll(`{{${name}}}`, String(value));
          }
        }
      }
      return text;
    },
  }),
}));

const viewer = vi.hoisted(() => ({ id: 1 }));
vi.mock("@/hooks/useCurrentUser", () => ({ useCurrentUser: () => viewer }));

const checkpoints = vi.hoisted(() => ({
  latestMessage: vi.fn(),
  turnSummary: vi.fn(),
  turnDiff: vi.fn(),
  rewindPreview: vi.fn(),
  rewindApply: vi.fn(),
}));
vi.mock("@/api/modules/fileCheckpoints", () => ({
  fileCheckpointsApi: checkpoints,
}));

function writeMessage(path = "src/app.py"): ChatMessage {
  return {
    id: "assistant-1",
    role: "assistant",
    content: "",
    timestamp: 1,
    status: "done",
    toolData: {
      name: "write_file",
      arguments: JSON.stringify({
        file_path: path,
        content: "one\ntwo\n",
      }),
      output: "Updated file src/app.py",
    },
  };
}

function renderCard(
  messages: ChatMessage[],
  threadId: string | null = "th-1",
  isLatestTurn = false,
) {
  const openFilePreview = vi.fn();
  const openGitChange = vi.fn();
  const openTurnDiff = vi.fn();
  const card = (streaming = false) => (
    <App>
      <ChatFilePreviewProvider
        openFilePreview={openFilePreview}
        openGitChange={openGitChange}
        openTurnDiff={openTurnDiff}
        openKnowledgeCitation={vi.fn()}
        threadId={threadId}
      >
        <TurnFileChangeCard
          messages={[...messages]}
          isLatestTurn={isLatestTurn}
          streaming={streaming}
          agentId="ag-1"
          onOpenList={vi.fn()}
        />
      </ChatFilePreviewProvider>
    </App>
  );
  const view = render(card());
  return {
    ...view,
    update: (streaming = false) => view.rerender(card(streaming)),
    openFilePreview,
    openGitChange,
    openTurnDiff,
  };
}

describe("TurnFileChangeCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    viewer.id = 1;
    checkpoints.latestMessage.mockResolvedValue({ message_id: null });
    turnSummaryCache.clear();
    checkpoints.turnSummary.mockResolvedValue({
      files: [],
      additions: 0,
      deletions: 0,
      reverted: false,
    });
  });

  it("reads historical misses once and retries only the latest text-only turn", async () => {
    vi.useFakeTimers();
    try {
      const views = Array.from({ length: 4 }, (_, i) =>
        renderCard(
          [{ ...writeMessage(), id: String(i), toolData: undefined }],
          "th-1",
          i === 3,
        ),
      );
      await act(async () => {});
      for (const view of views) view.update();
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      expect(checkpoints.turnSummary.mock.calls.map(([, , id]) => id)).toEqual([
        "0",
        "1",
        "2",
        "3",
        "3",
      ]);
      expect(checkpoints.latestMessage).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("coalesces concurrent reads but keeps separate viewers isolated", async () => {
    const messages = [writeMessage()];
    renderCard(messages);
    renderCard(messages);
    expect(checkpoints.turnSummary).toHaveBeenCalledTimes(1);
    await act(async () => {});
    viewer.id = 2;
    renderCard(messages);
    await act(async () => {});
    expect(checkpoints.turnSummary).toHaveBeenCalledTimes(2);
  });

  it("resolves a late live checkpoint once, reuses its summary and reviews its real ID", async () => {
    vi.useFakeTimers();
    try {
      checkpoints.latestMessage
        .mockResolvedValueOnce({ message_id: null })
        .mockResolvedValueOnce({ message_id: "server-id" });
      const view = renderCard([writeMessage()], "th-1", true);
      await act(async () => {});
      view.update();
      expect(checkpoints.turnSummary).toHaveBeenCalledTimes(1);
      checkpoints.turnSummary.mockImplementation(
        async (_agent, _thread, id) => ({
          files:
            id === "server-id"
              ? [{ path: "src/app.py", added: 1, removed: 0 }]
              : [],
          reverted: false,
        }),
      );
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(checkpoints.turnSummary.mock.calls.map(([, , id]) => id)).toEqual([
        "assistant-1",
        "assistant-1",
        "server-id",
      ]);
      expect(checkpoints.latestMessage).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("turn-undo")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /1 个文件变更/ }));
      fireEvent.click(screen.getByRole("button", { name: "查看本轮改动" }));
      expect(view.openTurnDiff).toHaveBeenCalledWith(
        "ag-1",
        "th-1",
        "server-id",
        "src/app.py",
        "src/app.py",
      );
      view.unmount();
      renderCard([writeMessage()], "th-1", true);
      await act(async () => {});
      expect(checkpoints.turnSummary).toHaveBeenCalledTimes(3);
      expect(checkpoints.latestMessage).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never offers undo for a different latest checkpoint", async () => {
    checkpoints.latestMessage.mockResolvedValue({ message_id: "earlier" });
    checkpoints.turnSummary
      .mockResolvedValueOnce({ files: [] })
      .mockResolvedValueOnce({
        files: [{ path: "other.txt", added: 1, removed: 0 }],
      });
    const view = renderCard([writeMessage()], "th-1", true);
    await act(async () => {});
    expect(checkpoints.turnSummary).toHaveBeenCalledWith(
      "ag-1",
      "th-1",
      "earlier",
    );
    expect(screen.queryByTestId("turn-undo")).not.toBeInTheDocument();
    view.unmount();
  });

  it("discards a pending read if the stream resumes before the response", async () => {
    let finish!: () => void;
    checkpoints.turnSummary.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () =>
          resolve({ files: [{ path: "src/app.py", added: 1, removed: 0 }] });
      }),
    );
    const view = renderCard([writeMessage()]);
    view.update(true);
    await act(async () => finish());
    expect(turnSummaryCache.size).toBe(0);
    view.update(false);
    await act(async () => {});
    expect(checkpoints.turnSummary).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("turn-undo")).not.toBeInTheDocument();
  });

  it("counts a virtual write and its absolute checkpoint once and reviews the original path", async () => {
    const path = "/private/preview/home/agents/ag-1/output/report.md";
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        { path, workspace_path: "output/report.md", added: 121, removed: 0 },
      ],
      additions: 121,
      deletions: 0,
      reverted: false,
    });
    const message = writeMessage("/output/report.md");
    const { openTurnDiff } = renderCard([message]);
    await screen.findByTestId("turn-undo");
    expect(screen.getByTestId("turn-change-card")).toHaveTextContent(
      "1 个文件变更+121",
    );
    fireEvent.click(screen.getByRole("button", { name: /1 个文件变更/ }));
    expect(screen.getAllByTestId("turn-change-row")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "查看本轮改动" }));
    expect(openTurnDiff).toHaveBeenCalledWith(
      "ag-1",
      "th-1",
      "assistant-1",
      path,
      "/output/report.md",
    );
  });

  it("retains unrelated files and counts an alias only once across tool and edited-file rows", async () => {
    const path = "/custom/team/output/report.md";
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        { path, workspace_path: "output/report.md", added: 121, removed: 0 },
        {
          path: "/custom/team/archive/report.md",
          workspace_path: "archive/report.md",
          added: 4,
          removed: 0,
        },
      ],
      additions: 125,
      deletions: 0,
      reverted: false,
    });
    renderCard([
      {
        ...writeMessage("/output/report.md"),
        editedFiles: [path, "drafts/report.md"],
      },
    ]);
    await screen.findByTestId("turn-undo");
    expect(screen.getByTestId("turn-change-card")).toHaveTextContent(
      "3 个文件变更+125",
    );
  });

  it("Review opens the turn diff in the right-side dock", async () => {
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        {
          path: "src/app.py",
          added: 2,
          removed: 0,
          write_count: 1,
          tool_names: ["write_file"],
        },
      ],
      additions: 2,
      deletions: 0,
      reverted: false,
    });
    const { openTurnDiff } = renderCard([writeMessage()]);
    fireEvent.click(screen.getByRole("button", { name: /1 个文件变更/ }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "查看本轮改动" }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "查看本轮改动" }));
    expect(openTurnDiff).toHaveBeenCalledWith(
      "ag-1",
      "th-1",
      "assistant-1",
      "src/app.py",
      "src/app.py",
    );
    expect(checkpoints.turnDiff).not.toHaveBeenCalled();
  });

  it("falls back to the git panel when no checkpoint context exists", () => {
    const { openGitChange, openTurnDiff } = renderCard([writeMessage()], null);
    fireEvent.click(screen.getByRole("button", { name: /1 个文件变更/ }));
    fireEvent.click(screen.getByRole("button", { name: "查看本轮改动" }));
    expect(openGitChange).toHaveBeenCalledWith("src/app.py", "ag-1");
    expect(openTurnDiff).not.toHaveBeenCalled();
  });

  it("Undo previews and applies rewind when the preview is safe", async () => {
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        {
          path: "src/app.py",
          added: 2,
          removed: 0,
          write_count: 1,
          tool_names: ["write_file"],
        },
      ],
      additions: 2,
      deletions: 0,
      reverted: false,
    });
    checkpoints.rewindPreview.mockResolvedValue({
      safe: [{ path: "src/app.py", before: null, after: "one\ntwo\n" }],
      unsafe: [],
      ignored: [],
      can_apply: true,
    });
    checkpoints.rewindApply.mockResolvedValue({
      applied: ["src/app.py"],
      blocked: [],
    });
    renderCard([writeMessage()]);
    await waitFor(() =>
      expect(screen.getByTestId("turn-undo")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("turn-undo"));
    await waitFor(() => {
      expect(checkpoints.rewindPreview).toHaveBeenCalled();
    });
    expect(await screen.findByText("可回滚")).toBeInTheDocument();
    checkpoints.turnSummary.mockResolvedValueOnce({
      files: [{ path: "src/app.py", added: 2, removed: 0 }],
      reverted: true,
    });
    fireEvent.click(screen.getByRole("button", { name: /回滚 \(1\)/ }));
    await waitFor(() => {
      expect(checkpoints.rewindApply).toHaveBeenCalledWith(
        "ag-1",
        "th-1",
        "assistant-1",
      );
    });
    expect(
      await screen.findByTestId("turn-change-reverted"),
    ).toBeInTheDocument();
    expect(checkpoints.turnSummary).toHaveBeenCalledTimes(2);
  });

  it("blocks undo when any file is unsafe (all-or-nothing)", async () => {
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        {
          path: "src/app.py",
          added: 2,
          removed: 0,
          write_count: 1,
          tool_names: ["write_file"],
        },
      ],
      additions: 2,
      deletions: 0,
      reverted: false,
    });
    checkpoints.rewindPreview.mockResolvedValue({
      safe: [{ path: "src/app.py", before: null, after: "one\ntwo\n" }],
      unsafe: [{ path: "other.md", reason: "external_modified" }],
      ignored: [],
      can_apply: false,
    });
    renderCard([writeMessage()]);
    await waitFor(() =>
      expect(screen.getByTestId("turn-undo")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("turn-undo"));
    const applyButton = await screen.findByRole("button", {
      name: /回滚 \(1\)/,
    });
    expect(applyButton).toBeDisabled();
    expect(
      screen.getByText("有文件在本轮之后被修改，无法安全回滚。"),
    ).toBeInTheDocument();
    expect(checkpoints.rewindApply).not.toHaveBeenCalled();
  });

  it("marks rewound turns and hides undo", async () => {
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        {
          path: "src/app.py",
          added: 2,
          removed: 0,
          write_count: 1,
          tool_names: [],
        },
      ],
      additions: 2,
      deletions: 0,
      reverted: true,
    });
    renderCard([writeMessage()]);
    expect(
      await screen.findByTestId("turn-change-reverted"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("turn-undo")).not.toBeInTheDocument();
  });

  it("shows the server-only list when the client estimate is empty", async () => {
    // Subagent turns write files the client-side tool scan cannot see; the
    // card must still render the server-authoritative list.
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        {
          path: "src/octop_harness/middleware/file_capture.py",
          added: 312,
          removed: 0,
          write_count: 3,
          tool_names: ["write_file"],
        },
        {
          path: "src/octop_harness/middleware/tool_paths.py",
          added: 35,
          removed: 0,
          write_count: 1,
          tool_names: ["edit_file"],
        },
      ],
      additions: 347,
      deletions: 0,
      reverted: false,
    });
    const textOnly: ChatMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        content: "delegated the edits",
        timestamp: 1,
        status: "done",
      },
    ];
    renderCard(textOnly);
    expect(
      await screen.findByRole("button", { name: /2 个文件变更/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2 个文件变更/ }));
    expect(
      await screen.findByText("middleware/file_capture.py"),
    ).toBeInTheDocument();
    expect(screen.getByText("middleware/tool_paths.py")).toBeInTheDocument();
  });

  it("reuses a warm cache on remount without a second request", async () => {
    checkpoints.turnSummary.mockResolvedValue({
      files: [
        { path: "a.md", added: 1, removed: 0, write_count: 1, tool_names: [] },
      ],
      additions: 1,
      deletions: 0,
      reverted: false,
    });
    const { unmount } = renderCard([writeMessage()]);
    await screen.findByRole("button", { name: /1 个文件变更/ });
    unmount();
    const second = renderCard([writeMessage()]);
    await waitFor(() => {
      expect(
        second.container.querySelector('[data-testid="turn-change-card"]'),
      ).not.toBeNull();
    });
    await new Promise((r) => setTimeout(r, 900));
    expect(checkpoints.turnSummary).toHaveBeenCalledTimes(1);
    expect(
      second.container.querySelector('[data-testid="turn-change-card"]'),
    ).not.toBeNull();
  });

  it("does not cache a failed summary and retries on remount", async () => {
    checkpoints.turnSummary.mockRejectedValue(new Error("500"));
    const { unmount } = renderCard([writeMessage()]);
    // Failure falls back to the client estimate, never caching the miss.
    await waitFor(() => {
      expect(checkpoints.turnSummary).toHaveBeenCalled();
    });
    unmount();
    renderCard([writeMessage()]);
    await waitFor(() => {
      expect(checkpoints.turnSummary).toHaveBeenCalledTimes(2);
    });
  });

  it("renders nothing when no source knows about files", async () => {
    checkpoints.turnSummary.mockResolvedValue({
      files: [],
      additions: 0,
      deletions: 0,
      reverted: false,
    });
    const textOnly: ChatMessage[] = [
      {
        id: "assistant-1",
        role: "assistant",
        content: "plain",
        timestamp: 1,
        status: "done",
      },
    ];
    const { container } = renderCard(textOnly);
    await waitFor(() => {
      expect(checkpoints.turnSummary).toHaveBeenCalled();
    });
    expect(
      container.querySelector('[data-testid="turn-change-card"]'),
    ).toBeNull();
  });

  it("Open still opens the file viewer", async () => {
    const { openFilePreview } = renderCard([writeMessage()]);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /1 个文件变更/ }));
    fireEvent.click(screen.getByRole("button", { name: "打开" }));
    expect(openFilePreview).toHaveBeenCalledWith("src/app.py", "ag-1");
  });
});
