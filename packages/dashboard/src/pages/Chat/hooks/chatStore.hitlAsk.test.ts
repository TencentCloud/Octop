import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getSnapshot,
  ingestHarnessChunk,
  removeSession,
  resumeHitl,
  setSessionTeamRoom,
} from "./chatStore";
import { findPendingAsk } from "../utils/pendingHitl";

vi.mock("../../../api/config", () => ({
  getApiUrl: (path: string) => `/api${path}`,
}));

const SESSION = "test-hitl-ask";

describe("ask_user_question HITL ingest", () => {
  afterEach(() => {
    removeSession(SESSION);
  });

  it("merges hitl_required onto the unanswered ask tool and stamps pending_id", () => {
    ingestHarnessChunk(SESSION, {
      type: "tool_call_chunk",
      name: "ask_user_question",
      id: "call-1",
      args: JSON.stringify({
        questions: [{ question: "Which DB?" }],
      }),
    });
    ingestHarnessChunk(SESSION, {
      type: "hitl_required",
      request: {
        pending_id: "ab12",
        action_requests: [
          {
            name: "ask_user_question",
            args: { questions: [{ question: "Which DB?" }] },
          },
        ],
      },
    });

    const messages = getSnapshot(SESSION).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]?.hitlData?.pending_id).toBe("ab12");
    expect(messages[0]?.toolData?.name).toBe("ask_user_question");
    expect(messages[0]?.status).toBe("done");
  });

  it("does not overwrite a pending tool approval with an ask interrupt", () => {
    ingestHarnessChunk(SESSION, {
      type: "hitl_required",
      request: {
        pending_id: "appr",
        action_requests: [{ name: "execute", args: { command: "ls" } }],
      },
    });
    ingestHarnessChunk(SESSION, {
      type: "hitl_required",
      request: {
        pending_id: "ask1",
        action_requests: [
          {
            name: "ask_user_question",
            args: { questions: [{ question: "Go?" }] },
          },
        ],
      },
    });

    const messages = getSnapshot(SESSION).messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]?.hitlData?.pending_id).toBe("appr");
    expect(messages[0]?.hitlData?.action_requests?.[0]?.name).toBe("execute");
    expect(messages[1]?.hitlData?.pending_id).toBe("ask1");
  });

  it("keeps a second member approval as its own card", () => {
    setSessionTeamRoom(SESSION, true);
    ingestHarnessChunk(
      SESSION,
      {
        type: "hitl_required",
        agent_id: "doctor",
        request: {
          pending_id: "doc",
          action_requests: [{ name: "execute", args: { command: "df" } }],
        },
      },
      "host",
    );
    ingestHarnessChunk(
      SESSION,
      {
        type: "hitl_required",
        agent_id: "nurse",
        request: {
          pending_id: "nur",
          action_requests: [{ name: "write_file", args: { path: "a.txt" } }],
        },
      },
      "host",
    );

    const messages = getSnapshot(SESSION).messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]?.speakerAgentId).toBe("doctor");
    expect(messages[0]?.hitlData?.pending_id).toBe("doc");
    expect(messages[1]?.speakerAgentId).toBe("nurse");
    expect(messages[1]?.hitlData?.pending_id).toBe("nur");
  });

  it("opens a fresh pending ask card on the second round even if round 1 had no tool_result", async () => {
    // Round 1: tool_call_chunk + hitl_required
    ingestHarnessChunk(SESSION, {
      type: "tool_call_chunk",
      name: "ask_user_question",
      id: "call-1",
      args: JSON.stringify({ questions: [{ question: "Round 1?" }] }),
    });
    ingestHarnessChunk(SESSION, {
      type: "hitl_required",
      request: {
        pending_id: "ask-1",
        action_requests: [
          {
            name: "ask_user_question",
            args: { questions: [{ question: "Round 1?" }] },
          },
        ],
      },
    });
    expect(findPendingAsk(getSnapshot(SESSION).messages)?.pendingId).toBe(
      "ask-1",
    );

    // Round 2 arrives via HITL resume SSE without a prior tool_result closing call-1
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          [
            'event: chunk\ndata: {"type":"hitl_required","request":{"pending_id":"ask-2","action_requests":[{"name":"ask_user_question","args":{"questions":[{"question":"Round 2?"}]}}]}}\n\n',
            'event: chunk\ndata: {"type":"done","hitl_paused":true}\n\n',
          ].join(""),
          {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          },
        ),
      ),
    );

    try {
      await resumeHitl(
        SESSION,
        "agent-1",
        "thr-1",
        [{ type: "respond", message: "A1" }],
        undefined,
        false,
        undefined,
        "ask-1",
      );
    } finally {
      vi.unstubAllGlobals();
    }

    const messages = getSnapshot(SESSION).messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]?.hitlData?.pending_id).toBe("ask-1");
    expect(messages[0]?.hitlData?.status).toBe("approved");
    expect(messages[1]?.hitlData?.pending_id).toBe("ask-2");
    expect(messages[1]?.hitlData?.status).toBe("pending");

    const pending = findPendingAsk(messages);
    expect(pending?.pendingId).toBe("ask-2");
    expect(pending?.messageId).toBe(messages[1]?.id);
    expect(pending?.questions[0]?.question).toBe("Round 2?");
  });
});
