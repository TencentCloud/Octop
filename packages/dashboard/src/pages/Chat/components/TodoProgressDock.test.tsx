import { fireEvent, render } from "@testing-library/react";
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
  it("shows 3/3 during the final answer, then hides the dock at completion and on reload", () => {
    const history = [
      first,
      ...["a", "b", "c"].map((id) => plan(id, "Image " + id)),
      { role: "assistant", content: "Images generated" },
    ];
    const messages = convertHistoryMessages(history);
    const view = render(<TodoProgressDock messages={messages} isStreaming />);
    expect(view.getByText("3/3")).toBeInTheDocument();
    view.rerender(
      <TodoProgressDock
        messages={messages}
        isStreaming={false}
        turnStatus="done"
      />,
    );
    expect(view.container.firstChild).toBeNull();
    view.unmount();
    const reload = render(
      <TodoProgressDock
        messages={convertHistoryMessages(history)}
        isStreaming={false}
      />,
    );
    expect(reload.container.firstChild).toBeNull();
  });

  it.each(["aborted", "failed", "limit_reached", "running"] as const)(
    "keeps the last known progress if the reply is %s",
    (turnStatus) => {
      const messages = convertHistoryMessages([first, plan("image", "Image")]);
      const view = render(
        <TodoProgressDock
          messages={messages}
          isStreaming={false}
          turnStatus={turnStatus}
        />,
      );
      expect(view.getByText("1/1")).toBeInTheDocument();
    },
  );

  it("does not treat cancelled items as completed", () => {
    const messages = convertHistoryMessages([
      first,
      plan("image", "Image", "cancelled"),
    ]);
    const view = render(
      <TodoProgressDock
        messages={messages}
        isStreaming={false}
        turnStatus="done"
      />,
    );
    expect(view.getByText("0/1")).toBeInTheDocument();
  });

  it.each([
    ["pending", "alert"],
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
          plan("extra", "Thumbnail", "in_progress"),
        ])}
        isStreaming={false}
      />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("stacks above the right-edge floating rail and toggles collapsed state", () => {
    const messages = convertHistoryMessages([
      first,
      plan("step-1", "Draft reply", "in_progress"),
    ]);
    const { container, getByRole } = render(
      <TodoProgressDock messages={messages} isStreaming />,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("relative");
    expect(wrapper?.className).toContain("z-10");

    const toggle = getByRole("button");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});
