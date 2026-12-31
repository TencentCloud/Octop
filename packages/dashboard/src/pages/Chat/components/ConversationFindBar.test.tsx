import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ConversationFindBar from "./ConversationFindBar";

function setup() {
  const props = {
    inputRef: createRef<HTMLInputElement>(),
    query: "蛋白",
    current: 2,
    total: 5,
    loading: false,
    incomplete: false,
    onQueryChange: vi.fn(),
    onStep: vi.fn(),
    onClose: vi.fn(),
  };
  const view = render(<ConversationFindBar {...props} />);
  const input = screen.getByRole("searchbox", { name: "在对话中查找" });
  return { ...view, props, input };
}

describe("ConversationFindBar", () => {
  it("reports the position and returns focus to the input after stepping", () => {
    const { input, props } = setup();
    expect(props.inputRef.current).toBe(input);
    expect(screen.getByRole("status")).toHaveTextContent("2 / 5");
    fireEvent.click(screen.getByRole("button", { name: "上一处" }));
    expect(input).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "下一处" }));
    expect(props.onStep.mock.calls).toEqual([[-1], [1]]);
    fireEvent.click(screen.getByRole("button", { name: "关闭查找" }));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("handles Enter, Shift+Enter, the arrows and Escape locally", () => {
    const { input, props } = setup();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    fireEvent.keyDown(input, { key: "g", ctrlKey: true });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.onStep.mock.calls).toEqual([[1], [-1], [-1], [1]]);
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("commits only the final IME text and leaves IME keys alone", () => {
    const { input, props } = setup();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "dan" } });
    expect(input).toHaveValue("dan");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(props.onQueryChange).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input, { target: { value: "蛋" } });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    expect(props.onQueryChange.mock.calls).toEqual([["蛋"]]);
    expect(props.onStep).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("distinguishes empty input, pending search, no matches and partial results", () => {
    const { input, props, rerender } = setup();
    const empty = { ...props, current: 0, total: 0 };
    const status = screen.getByRole("status");
    rerender(<ConversationFindBar {...empty} query="" />);
    expect(status).toBeEmptyDOMElement();
    fireEvent.change(input, { target: { value: "蛋白" } });
    expect(props.onQueryChange).toHaveBeenCalledWith("蛋白");
    rerender(<ConversationFindBar {...empty} loading />);
    expect(status).toHaveTextContent("查找中");
    rerender(<ConversationFindBar {...empty} />);
    expect(status).toHaveTextContent("无匹配");
    expect(screen.getByRole("button", { name: "上一处" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "下一处" })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onStep).not.toHaveBeenCalled();
    rerender(<ConversationFindBar {...empty} incomplete />);
    expect(status).toHaveTextContent("仅已加载");
    rerender(<ConversationFindBar {...props} incomplete />);
    expect(status).toHaveTextContent("2 / 5 · 仅已加载");
    expect(screen.getByRole("button", { name: "下一处" })).toBeEnabled();
  });
});
