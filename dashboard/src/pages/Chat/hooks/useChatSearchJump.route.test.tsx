import { render, screen, waitFor } from "@testing-library/react";
import { act, useEffect, useState } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { threadSearchApi } from "../../../api/modules/threadSearch";
import {
  peekPendingSearchJump,
  setPendingSearchJump,
  takePendingSearchJump,
} from "../../../components/GlobalSearch/globalSearchSession";
import * as chatStore from "./chatStore";
import { useChat } from "./useChat";
import { useChatNavigation } from "./useChatNavigation";

vi.mock("../../../api/modules/octopAgents", () => ({
  octopAgentsApi: {
    markRead: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../../api/modules/octopThreads", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../api/modules/octopThreads")
  >();
  return {
    ...actual,
    octopThreadsApi: {
      ...actual.octopThreadsApi,
      history: vi.fn(),
      rebind: vi.fn().mockResolvedValue({}),
    },
  };
});

vi.mock("../../../api/modules/threadSearch", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../api/modules/threadSearch")
  >();
  return {
    ...actual,
    threadSearchApi: {
      ...actual.threadSearchApi,
      historyAround: vi.fn(),
    },
  };
});

const history = vi.mocked(octopThreadsApi.history);
const around = vi.mocked(threadSearchApi.historyAround);

class SettledSocket {
  readyState = 0;
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  constructor(_url: string) {
    queueMicrotask(() => {
      this.onerror?.({});
      this.readyState = 3;
      this.onclose?.({});
    });
  }
  send() {}
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({});
  }
  addEventListener() {}
  removeEventListener() {}
}

async function flushUpdates() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function ChatJumpHarness() {
  const { agentId, threadId } = useParams();
  const navigate = useNavigate();
  const chat = useChat(threadId ?? null, agentId ?? null);
  const { openAnchorWindow } = chat;
  const [searchJumpHold, setSearchJumpHold] = useState(false);
  const pending = peekPendingSearchJump();
  const skipHistoryLoad =
    Boolean(chat.anchorWindowActive) ||
    Boolean(chat.anchorLoading) ||
    searchJumpHold ||
    Boolean(pending?.kind === "conversation" && pending.anchorKey);

  useEffect(() => {
    const applyJump = () => {
      const jump = peekPendingSearchJump();
      if (!jump || jump.kind !== "conversation" || !jump.anchorKey) return;
      if (jump.agentId !== agentId || jump.threadId !== threadId) return;
      takePendingSearchJump();
      setSearchJumpHold(true);
      void openAnchorWindow(jump.threadId!, jump.anchorKey, jump.query).finally(
        () => {
          setSearchJumpHold(false);
        },
      );
    };
    applyJump();
    window.addEventListener("octop:search-jump", applyJump);
    return () => window.removeEventListener("octop:search-jump", applyJump);
  }, [agentId, openAnchorWindow, threadId]);

  useChatNavigation({
    routeAgentId: agentId,
    threadId,
    resolvedAgentId: agentId ?? null,
    activeThreadId: threadId ?? null,
    sessions: threadId
      ? [
          {
            id: threadId,
            name: threadId,
            threadId,
            updatedAt: null,
            channelType: "dashboard",
            hasActivity: true,
          },
        ]
      : [],
    sessionsLoading: false,
    prefillInputRef: { current: "" },
    loadHistory: chat.loadHistory,
    skipHistoryLoad,
    clearMessages: chat.clearMessages,
    ensureThreadInList: async () => "found",
    fetchSessions: async () => [],
    refreshAgents: async () => undefined,
  });

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setPendingSearchJump({
            kind: "conversation",
            agentId: "lumen",
            threadId: "middle",
            anchorKey: "msg:m42",
            query: " anchor ",
          });
          navigate("/chat/lumen/middle");
        }}
      >
        jump
      </button>
      <button type="button" onClick={() => navigate("/chat/atlas/start")}>
        leave
      </button>
      <div data-testid="query">{chat.anchorHighlightQuery}</div>
      <div data-testid="target">{chat.targetAnchorKey ?? ""}</div>
      <div data-testid="window">{chat.anchorWindowActive ? "1" : "0"}</div>
      <div data-testid="body">
        {chat.messages.map((message) => message.content).join("|")}
      </div>
      <div data-testid="streaming">{chat.isStreaming ? "1" : "0"}</div>
    </div>
  );
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", SettledSocket);
});

afterEach(async () => {
  await flushUpdates();
  takePendingSearchJump();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  chatStore.removeSession("start");
  chatStore.removeSession("middle");
});

describe("search jump across routes", () => {
  it("keeps the around window when ordinary history interleaves after a route change", async () => {
    const aroundWait =
      deferred<Awaited<ReturnType<typeof threadSearchApi.historyAround>>>();
    history.mockImplementation(async (_agent, threadId) => ({
      thread_id: threadId,
      messages: [
        {
          role: "assistant",
          content: threadId === "middle" ? "tail m94" : "atlas start",
          id: threadId === "middle" ? "m94" : "start",
        },
      ],
      has_more: false,
    }));
    around.mockImplementation(() => aroundWait.promise);

    render(
      <MemoryRouter initialEntries={["/chat/atlas/start"]}>
        <Routes>
          <Route
            path="/chat/:agentId/:threadId"
            element={<ChatJumpHarness />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("body").textContent).toContain("atlas start");
    });
    await flushUpdates();

    await act(async () => {
      screen.getByText("jump").click();
    });
    await flushUpdates();

    await waitFor(() => {
      expect(around).toHaveBeenCalled();
    });

    await act(async () => {
      aroundWait.resolve({
        messages: [
          {
            anchor_key: "msg:m42",
            seq: 42,
            message_id: null,
            role: "user",
            message: { role: "user", content: "anchor m42" },
            created_at: 3,
          },
        ],
        target_anchor_key: "msg:m42",
        anchor_stale: false,
        has_older: true,
        has_newer: true,
        older_cursor: "old",
        newer_cursor: "new",
        generation: 2,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("target").textContent).toBe("msg:m42");
      expect(screen.getByTestId("window").textContent).toBe("1");
      expect(screen.getByTestId("query")).toHaveTextContent("anchor");
      expect(screen.getByTestId("body").textContent).toContain("anchor m42");
    });
    await flushUpdates();
    expect(screen.getByTestId("body").textContent).not.toContain("tail m94");
    await act(async () => {
      screen.getByText("leave").click();
    });
    expect(screen.getByTestId("query")).toBeEmptyDOMElement();
  });

  it("discards a late around response after leaving the target route", async () => {
    const aroundWait =
      deferred<Awaited<ReturnType<typeof threadSearchApi.historyAround>>>();
    history.mockImplementation(async (_agent, threadId) => ({
      thread_id: threadId,
      messages: [
        {
          role: "assistant",
          content: threadId === "middle" ? "tail m94" : "atlas start",
          id: threadId,
        },
      ],
      has_more: false,
    }));
    around.mockImplementation(() => aroundWait.promise);

    render(
      <MemoryRouter initialEntries={["/chat/atlas/start"]}>
        <Routes>
          <Route
            path="/chat/:agentId/:threadId"
            element={<ChatJumpHarness />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("body").textContent).toContain("atlas start");
    });
    await flushUpdates();
    await act(async () => {
      screen.getByText("jump").click();
    });
    await flushUpdates();
    await waitFor(() => {
      expect(around).toHaveBeenCalled();
    });
    await act(async () => {
      screen.getByText("leave").click();
    });
    await flushUpdates();
    await act(async () => {
      aroundWait.resolve({
        messages: [
          {
            anchor_key: "msg:m42",
            seq: 42,
            message_id: null,
            role: "user",
            message: { role: "user", content: "late around" },
            created_at: 3,
          },
        ],
        target_anchor_key: "msg:m42",
        anchor_stale: false,
        has_older: false,
        has_newer: false,
        older_cursor: null,
        newer_cursor: null,
        generation: 2,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("body").textContent).toContain("atlas start");
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("body").textContent).not.toContain("late around");
    expect(screen.getByTestId("window").textContent).toBe("0");
    expect(screen.getByTestId("query")).toBeEmptyDOMElement();
  });
});
