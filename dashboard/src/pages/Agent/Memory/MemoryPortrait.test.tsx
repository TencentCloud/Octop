import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { makeAtom } from "../../../test/memoryFixtures";
import MemoryPortrait from "./MemoryPortrait";

describe("MemoryPortrait", () => {
  it("updates the evidence and opens the selected record, falling back when that record disappears", () => {
    const preference = makeAtom();
    const task = makeAtom({
      id: "task",
      kind: "Task",
      assertion: "整理本周的记录",
      verbatim_quote: "周五帮我把记录整理好",
    });
    const props = {
      items: [preference],
      loading: false,
      onOpen: vi.fn(),
      onRetry: vi.fn(),
    };
    const view = render(<MemoryPortrait {...props} task={task} />);
    expect(screen.getByText(preference.verbatim_quote)).toBeVisible();
    const entry = screen.getByRole("button", { name: task.assertion });
    fireEvent.click(entry);
    expect(entry).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(task.verbatim_quote)).toBeVisible();
    expect(screen.queryByText(preference.verbatim_quote)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看记忆详情" }));
    expect(props.onOpen).toHaveBeenCalledWith(task);
    view.rerender(<MemoryPortrait {...props} />);
    expect(screen.getByText(preference.verbatim_quote)).toBeVisible();
    expect(screen.queryByText(task.verbatim_quote)).toBeNull();
  });

  it("keeps the underdrawing without inventing evidence for an empty expert", () => {
    render(
      <MemoryPortrait
        items={[]}
        loading={false}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("img", { name: "由记忆纹路组成的人像" }),
    ).toBeVisible();
    expect(screen.getByText("还没有可明确归到你名下的偏好。")).toBeVisible();
    expect(screen.queryByRole("button", { name: "查看记忆详情" })).toBeNull();
  });
});
