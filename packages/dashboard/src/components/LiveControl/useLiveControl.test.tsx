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
    resolveHitl: vi.fn(),
  },
  steer: vi.fn(),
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
      agents: [{ agent_id: "a1", is_owner: true, name: "A" }],
      activeAgentId: "a1",
      loading: false,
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
  mocks.chat.messages = [];
  mocks.chat.isStreaming = false;
  mocks.voice.recording = false;
  mocks.setup.need = null;
});

describe("useLiveControl", () => {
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
