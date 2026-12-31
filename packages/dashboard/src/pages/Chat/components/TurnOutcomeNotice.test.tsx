import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import TurnOutcomeNotice, { shouldShowTurnOutcome } from "./TurnOutcomeNotice";
import { TURN_INSET_CLASS } from "./messageListRender";

describe("TurnOutcomeNotice", () => {
  it("hides completed turns", () => {
    expect(
      shouldShowTurnOutcome({
        id: "t1",
        status: "done",
        phase: "ended",
        resume_count: 0,
      }),
    ).toBe(false);
    const { container } = render(
      <TurnOutcomeNotice
        lastTurn={{
          id: "t1",
          status: "done",
          phase: "ended",
          resume_count: 0,
        }}
        canResume={false}
        isStreaming={false}
        onResume={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders aborted turns as a compact inline status pill", () => {
    const { container } = render(
      <TurnOutcomeNotice
        lastTurn={{
          id: "t2",
          status: "aborted",
          phase: "ended",
          resume_count: 0,
        }}
        canResume={false}
        isStreaming={false}
        onResume={vi.fn()}
      />,
    );
    expect(container.firstChild).toHaveClass(TURN_INSET_CLASS);
    expect(container.firstChild).toHaveClass("-mt-2.5");
    expect(container.firstElementChild?.className).not.toContain(
      "px-(--chat-column-pad-x",
    );
    expect(container.innerHTML).not.toContain("pl-[calc(");
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("chat.turn.aborted");
    expect(notice.className).toContain("turnOutcome_aborted");
    expect(notice.className).not.toContain("turnOutcomeBlock");
    expect(notice.querySelector("svg")).toBeNull();
  });

  it("drops the footer chrome when rendered inline above the action row", () => {
    const { container } = render(
      <TurnOutcomeNotice
        variant="inline"
        lastTurn={{
          id: "t4",
          status: "aborted",
          phase: "ended",
          resume_count: 0,
        }}
        canResume={false}
        isStreaming={false}
        onResume={vi.fn()}
      />,
    );
    expect(container.firstChild).not.toHaveClass(TURN_INSET_CLASS);
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("chat.turn.aborted");
    // Subdued tertiary text keeps the stop label apart from the reply body.
    expect(notice.className).toContain("text-muted-foreground/65");
    expect(notice.className).not.toContain("turnOutcomeBlock");
    expect(notice.querySelector("svg")).not.toBeNull();
  });

  it("keeps only the resume action for an inline failed turn", async () => {
    const onResume = vi.fn();
    render(
      <TurnOutcomeNotice
        variant="inline"
        lastTurn={{
          id: "failed-turn",
          status: "failed",
          phase: "ended",
          resume_count: 0,
          can_resume: true,
        }}
        canResume
        isStreaming={false}
        onResume={onResume}
      />,
    );
    expect(screen.queryByText("chat.turn.failed")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "chat.turn.resume" }),
    );
    expect(onResume).toHaveBeenCalledWith("failed-turn");
  });

  it("renders limit hint when non-resumable and triggers resume when resumable", async () => {
    const user = userEvent.setup();
    const onResume = vi.fn();
    const { rerender } = render(
      <TurnOutcomeNotice
        lastTurn={{
          id: "t3",
          status: "limit_reached",
          phase: "ended",
          resume_count: 0,
          recursion_limit: 25,
          can_resume: false,
        }}
        canResume
        isStreaming={false}
        onResume={onResume}
      />,
    );
    expect(
      screen.getByText("chat.turn.limit_reached (25)"),
    ).toBeInTheDocument();
    expect(screen.getByText("chat.turn.limitHint")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();

    rerender(
      <TurnOutcomeNotice
        lastTurn={{
          id: "t3",
          status: "limit_reached",
          phase: "ended",
          resume_count: 0,
          can_resume: true,
        }}
        canResume
        isStreaming={false}
        onResume={onResume}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "chat.turn.newBudget" }),
    );
    expect(onResume).toHaveBeenCalledWith("t3");
  });
});
