import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TodoListItem } from "../utils/parseWriteTodos";
import { TodoListView, TodoProgressPanel } from "./TodoProgressPanel";

const sampleItems: TodoListItem[] = [
  { id: "1", content: "收集需求", status: "completed" },
  { id: "2", content: "编写测试用例", status: "in_progress" },
  { id: "3", content: "发布版本", status: "pending" },
  { id: "4", content: "废弃步骤", status: "cancelled" },
];

describe("TodoListView & TodoProgressPanel", () => {
  it("列表为空时不渲染内容", () => {
    const { container } = render(<TodoListView items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("渲染任务标题、完成进度计数与各状态条目", () => {
    render(<TodoListView items={sampleItems} />);

    expect(screen.getByText("Task progress")).toBeInTheDocument();
    expect(screen.getByText("1/4 done")).toBeInTheDocument();
    expect(screen.getByText("收集需求")).toBeInTheDocument();
    expect(screen.getByText("编写测试用例")).toBeInTheDocument();
    expect(screen.getByText("发布版本")).toBeInTheDocument();
    expect(screen.getByText("废弃步骤")).toBeInTheDocument();
    expect(screen.getByText("completed")).toBeInTheDocument();
    expect(screen.getByText("in_progress")).toBeInTheDocument();
  });

  it("TodoProgressPanel 在 streaming 与 followingProcessSummary 下正常渲染", () => {
    const { container } = render(
      <TodoProgressPanel
        items={sampleItems}
        isStreaming
        followingProcessSummary
      />,
    );

    expect(screen.getByText("1/4 done")).toBeInTheDocument();
    expect(container.querySelectorAll("li")).toHaveLength(4);
  });
});
