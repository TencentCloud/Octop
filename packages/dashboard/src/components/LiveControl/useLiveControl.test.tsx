import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/pages/Chat/hooks/sseHelpers";
import { useLiveControl } from "./useLiveControl";

const mocks = vi.hoisted(() => ({
  chat: {
    threadId: "t1",
    booting: false,
    bootError: null,
    messages: [] as unknown[],
    isStreaming: false,
    send: vi.fn(),
    cancelStream: vi.fn(),
    startNewThread: vi.fn(),
    catchUp: vi.fn(),
    resolveHitl: vi.fn(),
  },
  offline: false,
  steer: vi.fn(),
  restore: null as null | ((event: Record<string, unknown>) => void),
  setup: {
    loading: false,
    need: null as string | null,
    connectors: ["open-computer-use__1"],
    busy: false,
    error: "",
    fix: vi.fn(),
    refresh: vi.fn(),
  },
  voice: {
    options: null as null | {
      onStart: () => void;
      onText: (text: string) => void;
    },
    recording: false,
    stop: vi.fn(),
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/context/AgentContext", () => ({
  useAgent: (pick: (state: unknown) => unknown) =>
    pick({
      agents: [
        { agent_id: "a1", is_owner: true, name: "A" },
        {
          agent_id: "bridge:c1:r1",
          bridge: true,
          name: "R",
          bridge_disconnected: mocks.offline,
        },
      ],
      activeAgentId: "a1",
      loading: false,
      refresh: vi.fn(),
    }),
}));
vi.mock("@/hooks/useAgentThreadChat", () => ({
  useAgentThreadChat: () => ({ ...mocks.chat }),
}));
vi.mock("@/hooks/useVoiceConfig", () => ({
  useVoiceConfig: () => ({ active: { stt: "tencent", stt_realtime: true } }),
}));
vi.mock("@/hooks/useVoiceInput", () => ({
  isSttAvailable: () => true,
  useVoiceInput: (options: typeof mocks.voice.options) => {
    mocks.voice.options = options;
    return {
      recording: mocks.voice.recording,
      transcribing: false,
      stop: mocks.voice.stop,
      toggle: vi.fn(),
    };
  },
}));
vi.mock("@/pages/Chat/hooks/chatStoreSteer", () => ({
  getActiveTurnId: () => "turn-1",
  sendSteerWhileBusy: mocks.steer,
  onSteerRestore: (listener: typeof mocks.restore) => {
    mocks.restore = listener;
    return () => {
      mocks.restore = null;
    };
  },
}));
vi.mock("@/pages/Chat/hooks/chatStoreSession", () => ({
  getSnapshot: () => mocks.chat,
}));
vi.mock("./useLiveControlSetup", () => ({
  useLiveControlSetup: () => mocks.setup,
}));

const TURN = {
  mcpServers: ["open-computer-use__1"],
  surface: "live_control",
};

const pendingCard = (name: string, args: Record<string, unknown>) =>
  ({
    id: "card",
    role: "assistant",
    content: "",
    timestamp: 0,
    hitlData: {
      action_requests: [{ name, args }],
      status: "pending",
      pending_id: "p1",
    },
  }) as ChatMessage;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.offline = false;
  mocks.chat.messages = [];
  mocks.chat.isStreaming = false;
  mocks.voice.recording = false;
  mocks.setup.need = null;
  mocks.setup.error = "";
});

describe("useLiveControl", () => {
  it("offers cloud experts only where it is asked to", () => {
    const names = (cloud: boolean) =>
      renderHook(() => useLiveControl(true, cloud)).result.current.experts.map(
        (item) => item.name,
      );
    expect(names(false)).toEqual(["A"]);
    expect(names(true)).toEqual(["A", "R"]);
  });

  it("never hands a cloud expert's task to this computer", () => {
    localStorage.setItem("octop:live-control-expert", "bridge:gone:r1");
    const { result } = renderHook(() => useLiveControl(true, true));
    expect(result.current).toMatchObject({
      expert: null,
      cloudOffline: true,
      phase: "setup",
      canSend: false,
    });
  });

  it("catches up with the task when the cloud is back", () => {
    localStorage.setItem("octop:live-control-expert", "bridge:c1:r1");
    mocks.offline = true;
    const { result, rerender } = renderHook(() => useLiveControl(true, true));
    expect(result.current.phase).toBe("setup");
    expect(mocks.chat.catchUp).not.toHaveBeenCalled();
    mocks.offline = false;
    rerender();
    expect(mocks.chat.catchUp).toHaveBeenCalledTimes(1);
  });

  it("starts a turn with computer use attached", async () => {
    const { result } = renderHook(() => useLiveControl(true));
    act(() => void result.current.submit(" open the editor "));
    await waitFor(() =>
      expect(mocks.chat.send).toHaveBeenCalledWith("open the editor", TURN),
    );
    expect(mocks.chat.send).toHaveBeenCalledTimes(1);
  });

  it("holds a second sentence until the first turn can be steered", async () => {
    mocks.chat.send.mockImplementation(() => {
      mocks.chat.isStreaming = true;
    });
    mocks.steer.mockReturnValueOnce("no_socket").mockReturnValue("ok");
    const { result } = renderHook(() => useLiveControl(true));
    act(() => {
      mocks.voice.options?.onStart();
      mocks.voice.options?.onText("打开浏览器。");
      mocks.voice.options?.onText("打开浏览器。搜索天气。");
    });
    await waitFor(() => expect(mocks.steer).toHaveBeenCalledTimes(2));
    expect(mocks.chat.send).toHaveBeenCalledTimes(1);
    expect(mocks.chat.send).toHaveBeenCalledWith("打开浏览器。", TURN);
    expect(mocks.steer).toHaveBeenLastCalledWith("t1", "搜索天气。", {
      expectedTurnId: "turn-1",
      idleTurn: {
        mcp_servers: ["open-computer-use__1"],
        surface: "live_control",
      },
    });
  });

  it("answers the expert's question with what the user says", async () => {
    mocks.chat.messages = [
      pendingCard("ask_user_question", {
        questions: [{ question: "Send it?", options: [{ label: "Yes" }] }],
      }),
    ];
    const { result } = renderHook(() => useLiveControl(true));
    expect(result.current.phase).toBe("waiting");
    act(() => void result.current.submit("yes"));
    await waitFor(() =>
      expect(mocks.chat.resolveHitl).toHaveBeenCalledWith(
        [{ type: "respond", message: "yes" }],
        "p1",
      ),
    );
    expect(mocks.chat.send).not.toHaveBeenCalled();
  });

  it("steers with the sentence that follows an answer", async () => {
    mocks.chat.messages = [
      pendingCard("ask_user_question", {
        questions: [{ question: "Send it?", options: [{ label: "Yes" }] }],
      }),
    ];
    // The store moves on at once; the component has not rendered it yet.
    mocks.chat.resolveHitl.mockImplementation(() => {
      mocks.chat.messages = [];
      mocks.chat.isStreaming = true;
    });
    mocks.steer.mockReturnValue("ok");
    const { result } = renderHook(() => useLiveControl(true));
    act(() => {
      result.current.submit("yes");
      result.current.submit("but change the title");
    });
    await waitFor(() => expect(mocks.steer).toHaveBeenCalledTimes(1));
    expect(mocks.steer.mock.calls[0]?.[1]).toBe("but change the title");
    expect(mocks.chat.resolveHitl).toHaveBeenCalledTimes(1);
    expect(mocks.chat.send).not.toHaveBeenCalled();

    // It reached the server before the answer did.
    act(() =>
      mocks.restore?.({
        sessionId: "t1",
        text: "but change the title",
        reason: "hitl_paused",
      }),
    );
    await waitFor(() => expect(mocks.steer).toHaveBeenCalledTimes(2));
  });

  it("does not bring a sentence back after the task was stopped", () => {
    const { result } = renderHook(() => useLiveControl(true));
    act(() =>
      mocks.restore?.({
        sessionId: "t1",
        text: "too late",
        reason: "hitl_paused",
      }),
    );
    expect(result.current.running).toBe(false);
  });

  it("keeps showing a running task when a setup check fails", () => {
    mocks.setup.error = "offline";
    mocks.chat.isStreaming = true;
    const { result, rerender } = renderHook(() => useLiveControl(true));
    expect(result.current.phase).toBe("working");
    mocks.chat.isStreaming = false;
    rerender();
    expect(result.current.phase).toBe("setup");
  });

  it("does not take speech as an answer to a tool approval", () => {
    mocks.chat.messages = [pendingCard("execute", { command: "ls" })];
    const { result } = renderHook(() => useLiveControl(true));
    let accepted = true;
    act(() => {
      accepted = result.current.submit("yes");
    });
    expect(accepted).toBe(false);
    expect(mocks.chat.resolveHitl).not.toHaveBeenCalled();
  });

  it("refuses instructions while setup is incomplete", () => {
    mocks.setup.need = "connector";
    const { result } = renderHook(() => useLiveControl(true));
    expect(result.current.phase).toBe("setup");
    expect(result.current.submit("go")).toBe(false);
  });

  it("stops listening when the capsule is hidden, and leaves the task running", () => {
    mocks.voice.recording = true;
    mocks.chat.isStreaming = true;
    const { rerender } = renderHook(({ on }) => useLiveControl(on), {
      initialProps: { on: true },
    });
    expect(mocks.voice.stop).not.toHaveBeenCalled();
    rerender({ on: false });
    expect(mocks.voice.stop).toHaveBeenCalled();
    expect(mocks.chat.cancelStream).not.toHaveBeenCalled();
  });
});
