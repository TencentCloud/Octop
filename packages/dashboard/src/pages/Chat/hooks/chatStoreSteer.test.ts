import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./sseHelpers";
import { getOrCreate } from "./chatStoreRuntime";
import { applySteerProtocolFrame } from "./chatStoreSteer";

const tool = (
  id: string,
  status: ChatMessage["status"],
  name: string,
  output?: string,
): ChatMessage => ({
  id,
  role: "assistant",
  content: "",
  status,
  timestamp: 0,
  toolData: { name, output },
});

describe("a correction that interrupts the model", () => {
  it("removes the call it was still writing and keeps everything else", () => {
    const state = getOrCreate("interrupted");
    state.messages = [
      tool("done", "done", "click", "ok"),
      tool("ask", "streaming", "ask_user_question"),
      tool("half", "streaming", "type_text"),
    ];
    applySteerProtocolFrame(
      state,
      {
        type: "user",
        content: "not there",
        message_id: "m1",
        meta: { steer: true },
      },
      "interrupted",
    );
    expect(state.messages.map((m) => m.id)).toEqual(["done", "ask", "m1"]);
  });
});
