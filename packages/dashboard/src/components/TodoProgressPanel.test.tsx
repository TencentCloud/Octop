import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TodoListItem } from "../utils/parseWriteTodos";
import { TodoListView } from "./TodoProgressPanel";

const sampleItems: TodoListItem[] = [
  { id: "1", content: "收集需求", status: "completed" },
  { id: "2", content: "编写测试用例", status: "in_progress" },
  { id: "3", content: "发布版本", status: "pending" },
  { id: "4", content: "废弃步骤", status: "cancelled" },
];

describe("TodoListView", () => {
  it("列表为空时不渲染内容", () => {
    const { container } = render(<TodoListView items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("默认展开：表头显示标题与完成计数，下方列出全部步骤", () => {
    const { container } = render(
      <TodoListView items={sampleItems} isStreaming />,
    );

    expect(screen.getByText("Task progress")).toBeInTheDocument();
    expect(screen.getByText("1/4")).toBeInTheDocument();
    const steps = container.querySelectorAll("li");
    expect(steps).toHaveLength(4);
    expect(screen.getByText("收集需求")).toBeInTheDocument();
    expect(steps[1]).toHaveTextContent("编写测试用例");
    expect(screen.getByText("发布版本")).toBeInTheDocument();
    expect(screen.getByText("废弃步骤")).toBeInTheDocument();
    expect(steps[1]).toHaveAttribute("data-running", "true");
    expect(steps[1].querySelector(".animate-spin")).toBeInTheDocument();
  });

  it("非流式时进行中步骤不展示旋转加载图标", () => {
    const { container } = render(<TodoListView items={sampleItems} />);

    const steps = container.querySelectorAll("li");
    expect(steps).toHaveLength(4);
    expect(steps[1]).not.toHaveAttribute("data-running");
    expect(steps[1].querySelector(".animate-spin")).toBeNull();
  });

  it("本轮正常结束未回写时只显示中性状态，不修改进度", () => {
    const { container } = render(<TodoListView items={sampleItems} />);
    expect(screen.getByText("Progress not updated")).toBeInTheDocument();
    expect(screen.queryByText("Stopped")).not.toBeInTheDocument();
    expect(screen.getByText("1/4")).toBeInTheDocument();
    expect(container.querySelector("[data-tone=alert]")).toBeNull();
    expect(container.querySelector("[data-running]")).toBeNull();
  });

  it("本轮确实中断且有未完成步骤时显示已停止", () => {
    const { container } = render(
      <TodoListView items={sampleItems} interrupted />,
    );
    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(container.querySelector("section")).toHaveAttribute(
      "data-tone",
      "alert",
    );
    expect(container.querySelectorAll("li")).toHaveLength(4);
  });

  it("全部完成或取消时展示对应完成计数与删除线样式", () => {
    const done: TodoListItem[] = [
      { id: "1", content: "收集需求", status: "completed" },
      { id: "2", content: "废弃步骤", status: "cancelled" },
    ];
    render(<TodoListView items={done} />);

    expect(screen.getByText("1/2")).toBeInTheDocument();
    expect(screen.getByText("收集需求").className).toContain("line-through");
    expect(screen.getByText("废弃步骤").className).toContain("line-through");
  });
});
