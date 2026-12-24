import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { convertHistoryMessages } from "../hooks/useChat";
import TodoProgressDock from "./TodoProgressDock";

function plan(id: string, content: string, status = "completed") {
  return {
    role: "assistant",
    content: [
      {
        type: "tool_use",
        id,
        name: "write_todos",
        input: { todos: [{ id, content, status }] },
      },
    ],
  };
}

const first = { role: "user", content: "Generate an image" };
const next = { role: "user", content: "Translate this" };

describe("the task progress above the composer", () => {
  it.each([
    ["completed", "done"],
    ["in_progress", "alert"],
  ])(
    "hides the %s plan on the next question and keeps it hidden after reload",
    (status, tone) => {
      const history = [first, plan("image", "Image", status)];
      const messages = convertHistoryMessages(history);
      const { container, rerender } = render(
        <TodoProgressDock messages={messages} isStreaming={false} />,
      );
      expect(container.querySelector("section")?.dataset.tone).toBe(tone);

      rerender(<TodoProgressDock messages={[...messages, next]} isStreaming />);
      expect(container.firstChild).toBeNull();

      const reloaded = convertHistoryMessages([
        ...history,
        next,
        { role: "assistant", content: "Hello!" },
      ]);
      expect(reloaded.some((m) => m.toolData?.name === "write_todos")).toBe(
        true,
      );
      rerender(<TodoProgressDock messages={reloaded} isStreaming={false} />);
      expect(container.firstChild).toBeNull();
    },
  );

  it("shows only the new turn's plan", () => {
    const messages = convertHistoryMessages([
      first,
      plan("image", "Image"),
      next,
      plan("translation", "Translation", "in_progress"),
    ]);
    const { container } = render(
      <TodoProgressDock messages={messages} isStreaming />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("li")?.textContent).toContain("Translation");
    expect(container.querySelector("section")?.dataset.tone).toBe("active");
  });

  it("keeps the current plan across a queued steer, its history replay and subsequent updates", () => {
    const history = [first, plan("image", "Image")];
    const steer = { role: "user", content: "Also make a thumbnail" };
    const { container, rerender } = render(
      <TodoProgressDock
        messages={[
          ...convertHistoryMessages(history),
          { ...steer, steerPending: true },
        ]}
        isStreaming
      />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(1);
    const replay = [...history, { ...steer, steer: true }];
    rerender(
      <TodoProgressDock
        messages={convertHistoryMessages(replay)}
        isStreaming
      />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(1);
    rerender(
      <TodoProgressDock
        messages={convertHistoryMessages([
          ...replay,
          plan("extra", "Thumbnail"),
        ])}
        isStreaming={false}
      />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });
});
