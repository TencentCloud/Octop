import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emitSessionEvent } from "./chatStore";
import {
  resetSessionStoreForTests,
  sortSessions,
  syncSessionComposerSettings,
  toSession,
  useSessions,
  type Session,
} from "./useSessions";

const listMock = vi.fn();
const createMock = vi.fn();

vi.mock("@/api/modules/octopThreads", () => ({
  octopThreadsApi: {
    list: (...args: unknown[]) => listMock(...args),
    create: (...args: unknown[]) => createMock(...args),
    delete: vi.fn(),
    patch: vi.fn(),
    rename: vi.fn(),
    rebind: vi.fn(),
  },
  normalizeThreadArtifacts: () => [],
}));

function threadRow(threadId: string, agentExtra?: Partial<{ title: string }>) {
  return {
    thread_id: threadId,
    title: agentExtra?.title ?? null,
    last_active: 1,
    created_at: 1,
    channel_type: "dashboard",
    is_active: false,
    has_messages: true,
    pinned: false,
  };
}

describe("toSession / sortSessions ordering", () => {
  it("sorts empty new chats by created_at above older active ones", () => {
    const olderActive = toSession({
      thread_id: "thr_old",
      title: "old",
      last_active: 100,
      created_at: 10,
      has_messages: true,
    });
    const emptyNew = toSession({
      thread_id: "thr_new",
      title: null,
      last_active: 0,
      created_at: 200,
      has_messages: false,
    });
    expect(
      sortSessions([olderActive, emptyNew]).map((s: Session) => s.id),
    ).toEqual(["thr_new", "thr_old"]);
  });

  it("keeps pinned sessions first", () => {
    const pinned = toSession({
      thread_id: "thr_pin",
      title: "pin",
      last_active: 1,
      created_at: 1,
      pinned: true,
    });
    const recent = toSession({
      thread_id: "thr_recent",
      title: "recent",
      last_active: 999,
      created_at: 999,
    });
    expect(sortSessions([recent, pinned]).map((s) => s.id)).toEqual([
      "thr_pin",
      "thr_recent",
    ]);
  });

  it("maps turn_active and awaiting_user onto the session", () => {
    const session = toSession({
      thread_id: "thr_work",
      title: "busy",
      last_active: 1,
      turn_active: true,
      awaiting_user: true,
    });
    expect(session.turnActive).toBe(true);
    expect(session.awaitingUser).toBe(true);
  });
});

describe("useSessions agent switch", () => {
  beforeEach(() => {
    resetSessionStoreForTests();
    listMock.mockReset();
    createMock.mockReset();
  });

  afterEach(() => {
    resetSessionStoreForTests();
  });

  it("clears the sidebar working flag when the turn is stopped", async () => {
    listMock.mockResolvedValue([
      {
        ...threadRow("thr_busy"),
        turn_active: true,
      },
    ]);

    const { result } = renderHook(() => useSessions("agent-new"));
    await waitFor(() => {
      expect(result.current.sessions[0]?.turnActive).toBe(true);
    });

    act(() => {
      emitSessionEvent({ kind: "turnSettled", sessionId: "thr_busy" });
    });

    expect(result.current.sessions[0]?.turnActive).toBe(false);
  });

  it("clears previous-agent threads on the first render of a new agent", async () => {
    listMock.mockImplementation(async (agentId: string) => {
      if (agentId === "agent-a") {
        return [threadRow("thr_from_a")];
      }
      // Keep B's fetch pending so we can observe the sync clear.
      return new Promise(() => {});
    });

    const { result, rerender } = renderHook(
      ({ agentId }: { agentId: string | null }) => useSessions(agentId),
      { initialProps: { agentId: "agent-a" } },
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.sessions.map((s) => s.id)).toEqual(["thr_from_a"]);
    });

    rerender({ agentId: "agent-b" });

    // Critical: no one-frame leak of agent-a's thr_* into agent-b.
    expect(result.current.sessions).toEqual([]);
    expect(result.current.loading).toBe(true);
    expect(result.current.sessions.some((s) => s.id === "thr_from_a")).toBe(
      false,
    );
  });

  it("ensureThreadInList returns unknown on probe network errors", async () => {
    listMock
      .mockResolvedValueOnce([]) // initial fetch for agent
      .mockRejectedValueOnce(new Error("network down")); // probe

    const { result } = renderHook(() => useSessions("agent-new"));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let probe: string | undefined;
    await act(async () => {
      probe = await result.current.ensureThreadInList("thr_foreign");
    });
    expect(probe).toBe("unknown");
  });

  it("ensureThreadInList returns missing when probe confirms absence", async () => {
    listMock.mockResolvedValue([]);

    const { result } = renderHook(() => useSessions("agent-new"));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let probe: string | undefined;
    await act(async () => {
      probe = await result.current.ensureThreadInList("thr_foreign");
    });
    expect(probe).toBe("missing");
  });

  it("ensureThreadInList returns unknown when probe page is truncated (hasMore)", async () => {
    const fiftyOne = Array.from({ length: 51 }, (_, i) =>
      threadRow(`thr_${i}`),
    );
    listMock.mockResolvedValue(fiftyOne);

    const { result } = renderHook(() => useSessions("agent-many"));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let probe: string | undefined;
    await act(async () => {
      probe = await result.current.ensureThreadInList("thr_old_999");
    });
    expect(probe).toBe("unknown");
  });

  it("ensureThreadInList returns found when the thread is already listed", async () => {
    listMock.mockResolvedValue([threadRow("thr_ok")]);

    const { result } = renderHook(() => useSessions("agent-new"));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.sessions.map((s) => s.id)).toEqual(["thr_ok"]);
    });

    let probe: string | undefined;
    await act(async () => {
      probe = await result.current.ensureThreadInList("thr_ok");
    });
    expect(probe).toBe("found");
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it("keeps another agent's delayed title off the pending chat", async () => {
    listMock.mockResolvedValue([]);
    createMock.mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() => useSessions("agent-b"));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    act(() => {
      result.current.createSession();
    });
    expect(result.current.sessions[0]?.id).toBe("__pending__");

    act(() => {
      emitSessionEvent({
        kind: "sessionRenamed",
        sessionId: "thr_a",
        agentId: "agent-a",
        title: "来自 A",
      });
    });
    expect(result.current.sessions[0]?.name).toBe("New Chat");

    act(() => {
      emitSessionEvent({
        kind: "sessionRenamed",
        sessionId: "thr_b",
        agentId: "agent-b",
        title: "本会话",
        provisional: true,
      });
    });
    expect(result.current.sessions[0]?.name).toBe("本会话");
  });

  it("preserves synced composer settings when __pending__ resolves to a real thread", async () => {
    listMock.mockResolvedValue([]);
    let resolveCreate!: (value: { thread_id: string }) => void;
    createMock.mockReturnValue(
      new Promise<{ thread_id: string }>((resolve) => {
        resolveCreate = resolve;
      }),
    );

    const { result } = renderHook(() => useSessions("agent-a"));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let resolvedId!: Promise<string>;
    act(() => {
      ({ resolvedId } = result.current.createSession());
      syncSessionComposerSettings("__pending__", {
        modelRef: "prov/picked",
        reasoningMode: "enabled",
        reasoningEffort: "high",
        conversationMode: "plan",
        hitlPolicy: { mode: "allow_all" },
        sessionMode: "auto",
      });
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
      resolveCreate({ thread_id: "thr_new" });
      await resolvedId;
    });

    expect(result.current.sessions[0]).toMatchObject({
      id: "thr_new",
      modelRef: "prov/picked",
      reasoningMode: "enabled",
      reasoningEffort: "high",
      conversationMode: "plan",
      hitlPolicy: { mode: "allow_all" },
      sessionMode: "auto",
    });
  });
});
