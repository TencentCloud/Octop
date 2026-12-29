import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { navigateMock, sendTurnMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  sendTurnMock: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("@/utils/antdMessage", () => ({
  message: {
    warning: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("../localExecution", () => ({
  localDirectoryMissing: () => false,
  pinLocalExecution: vi.fn(),
}));

vi.mock("./chatStore", () => ({
  appendUserMessage: vi.fn(),
  getSnapshot: vi.fn(() => ({ messages: [] })),
  detachSessionKey: vi.fn(),
  setMessages: vi.fn(),
  clearMessages: vi.fn(),
  renameSessionKey: vi.fn(),
  sendTurn: sendTurnMock,
  onSessionEvent: vi.fn(() => () => {}),
  hostWorkDelegated: vi.fn(() => false),
}));

import { useChatSend } from "./useChatSend";
import { resetSessionStoreForTests, useSessions } from "./useSessions";
import { octopThreadsApi } from "@/api/modules/octopThreads";

describe("useChatSend — omit mcp_servers before connectors finish loading (#3209)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("omits mcpServers when connectorsReady is false on an existing thread", () => {
    const sendMessage = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        resolvedAgentId: "expertA",
        activeThreadId: "thr_1",
        selectedModel: null,
        selectedConnectors: [],
        connectorsReady: false,
        selectedKnowledgeBaseIds: [],
        reasoningMode: "auto",
        reasoningEffort: null,
        conversationMode: "craft",
        sendMessage,
        createSession: vi.fn(),
        t: ((key: string, fallback?: string) => fallback ?? key) as never,
      }),
    );

    act(() => {
      result.current.handleSend("hello");
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[2]?.mcpServers).toBeUndefined();
  });

  it("omits mcpServers when connectorsReady is false on a brand-new thread", async () => {
    const sendMessage = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        resolvedAgentId: "expertA",
        activeThreadId: null,
        selectedModel: null,
        selectedConnectors: [],
        connectorsReady: false,
        selectedKnowledgeBaseIds: [],
        reasoningMode: "auto",
        reasoningEffort: null,
        conversationMode: "craft",
        sendMessage,
        createSession: () => ({
          session: { id: "__pending__" } as never,
          resolvedId: Promise.resolve("thr_new"),
        }),
        t: ((key: string, fallback?: string) => fallback ?? key) as never,
      }),
    );

    await act(async () => {
      result.current.handleSend("hello");
      await Promise.resolve();
    });

    expect(sendTurnMock).toHaveBeenCalledTimes(1);
    expect(sendTurnMock.mock.calls[0]?.[8]).toBeUndefined();
  });

  it("sends explicit empty mcpServers when connectorsReady is true (Dashboard opt-out)", () => {
    const sendMessage = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        resolvedAgentId: "expertA",
        activeThreadId: "thr_1",
        selectedModel: null,
        selectedConnectors: [],
        connectorsReady: true,
        selectedKnowledgeBaseIds: [],
        reasoningMode: "auto",
        reasoningEffort: null,
        conversationMode: "craft",
        sendMessage,
        createSession: vi.fn(),
        t: ((key: string, fallback?: string) => fallback ?? key) as never,
      }),
    );

    act(() => {
      result.current.handleSend("hello");
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[2]?.mcpServers).toEqual([]);
  });

  it("sends explicit empty mcpServers in ask/plan mode even while connectors are loading", () => {
    const sendMessage = vi.fn();
    const { result } = renderHook(() =>
      useChatSend({
        resolvedAgentId: "expertA",
        activeThreadId: "thr_1",
        selectedModel: null,
        selectedConnectors: [],
        connectorsReady: false,
        selectedKnowledgeBaseIds: [],
        reasoningMode: "auto",
        reasoningEffort: null,
        conversationMode: "ask",
        sendMessage,
        createSession: vi.fn(),
        t: ((key: string, fallback?: string) => fallback ?? key) as never,
      }),
    );

    act(() => {
      result.current.handleSend("hello");
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[2]?.mcpServers).toEqual([]);
  });

  it("syncs composer settings onto __pending__ and the created thread on first send", async () => {
    resetSessionStoreForTests();
    vi.spyOn(octopThreadsApi, "list").mockResolvedValue([]);
    let resolveCreate!: (value: { thread_id: string }) => void;
    vi.spyOn(octopThreadsApi, "create").mockReturnValue(
      new Promise<{ thread_id: string }>((resolve) => {
        resolveCreate = resolve;
      }) as never,
    );

    const { result } = renderHook(() => {
      const sessionsState = useSessions("expertA");
      const sendState = useChatSend({
        resolvedAgentId: "expertA",
        activeThreadId: null,
        selectedModel: "prov/picked",
        selectedConnectors: ["mcp_extra"],
        connectorsReady: true,
        selectedKnowledgeBaseIds: ["kb_extra"],
        reasoningMode: "enabled",
        reasoningEffort: "high",
        conversationMode: "plan",
        hitlPolicy: { mode: "allow_all" },
        sessionMode: "auto",
        sendMessage: vi.fn(),
        createSession: sessionsState.createSession,
        t: ((key: string, fallback?: string) => fallback ?? key) as never,
      });
      return {
        loading: sessionsState.loading,
        sessions: sessionsState.sessions,
        handleSend: sendState.handleSend,
      };
    });

    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.handleSend("hello");
    });

    expect(result.current.sessions[0]).toMatchObject({
      id: "__pending__",
      modelRef: "prov/picked",
      reasoningMode: "enabled",
      reasoningEffort: "high",
      conversationMode: "plan",
      hitlPolicy: { mode: "allow_all" },
      sessionMode: "auto",
    });

    await act(async () => {
      resolveCreate({ thread_id: "thr_created" });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.sessions[0]).toMatchObject({
      id: "thr_created",
      modelRef: "prov/picked",
      reasoningMode: "enabled",
      reasoningEffort: "high",
      conversationMode: "plan",
      hitlPolicy: { mode: "allow_all" },
      sessionMode: "auto",
    });
    expect(sendTurnMock).toHaveBeenCalledTimes(1);
    expect(sendTurnMock.mock.calls[0]?.[6]).toBe("prov/picked");
  });
});
