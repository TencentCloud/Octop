import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TodoListItem } from "../utils/parseWriteTodos";
import { TodoListView } from "./TodoProgressPanel";

const sampleItems: TodoListItem[] = [
  { id: "1", content: "收集需求", status: "completed" },
  { id: "2", content: "编写测试用例", status: "in_progress" },
  { id: "3", content: "发布版本", status: "pending" },
  { id: "4", content: "废弃步骤", status: "cancelled" },
];

function card(container: HTMLElement): HTMLElement {
  return container.querySelector("section") as HTMLElement;
}

describe("TodoListView", () => {
  it("列表为空时不渲染内容", () => {
    const { container } = render(<TodoListView items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("默认收起：表头显示标题、当前步骤与完成计数", () => {
    const { container } = render(
      <TodoListView items={sampleItems} isStreaming />,
    );

    const header = screen.getByRole("button");
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Task progress")).toBeInTheDocument();
    expect(screen.getByText("编写测试用例")).toBeInTheDocument();
    expect(screen.getByText("1/4")).toBeInTheDocument();
    expect(screen.queryByText("收集需求")).not.toBeInTheDocument();
    expect(container.querySelectorAll("li")).toHaveLength(0);
    expect(card(container)).toHaveAttribute("data-tone", "active");
  });

  it("点击表头展开步骤时间线，再次点击收起", () => {
    const { container } = render(
      <TodoListView items={sampleItems} isStreaming />,
    );
    const header = screen.getByRole("button");

    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "true");
    const steps = container.querySelectorAll("li");
    expect(steps).toHaveLength(4);
    expect(screen.getByText("收集需求")).toBeInTheDocument();
    expect(screen.getByText("废弃步骤")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "completed" })).toBeInTheDocument();
    expect(steps[1]).toHaveAttribute("data-running", "true");

    fireEvent.click(header);
    expect(container.querySelectorAll("li")).toHaveLength(0);
  });

  it("本轮结束但仍有未完成步骤时显示已停止", () => {
    const { container } = render(<TodoListView items={sampleItems} />);

    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(card(container)).toHaveAttribute("data-tone", "alert");
    fireEvent.click(screen.getByRole("button"));
    expect(container.querySelector("[data-running]")).toBeNull();
  });

  it("全部完成或取消时进入完成态，不再显示当前步骤", () => {
    const done: TodoListItem[] = [
      { id: "1", content: "收集需求", status: "completed" },
      { id: "2", content: "废弃步骤", status: "cancelled" },
    ];
    const { container } = render(<TodoListView items={done} />);

    expect(card(container)).toHaveAttribute("data-tone", "done");
    expect(screen.getByText("1/2")).toBeInTheDocument();
    expect(screen.queryByText("Stopped")).not.toBeInTheDocument();
    expect(screen.queryByText("收集需求")).not.toBeInTheDocument();
  });
});
