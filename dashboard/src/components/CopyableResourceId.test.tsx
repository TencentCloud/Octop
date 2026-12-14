import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CopyableResourceId } from "./CopyableResourceId";

const mocks = vi.hoisted(() => ({
  copyText: vi.fn<(text: string) => Promise<boolean>>(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/utils/copyText", () => ({
  copyText: mocks.copyText,
}));

vi.mock("@/utils/antdMessage", () => ({
  message: {
    success: mocks.success,
    error: mocks.error,
  },
}));

afterEach(() => {
  mocks.copyText.mockReset();
  mocks.success.mockReset();
  mocks.error.mockReset();
});

describe("CopyableResourceId", () => {
  it("默认模式分别渲染标签和值，点击后复制并提示成功", async () => {
    mocks.copyText.mockResolvedValue(true);
    const user = userEvent.setup();

    render(<CopyableResourceId label="Agent ID" value="agent_123" />);
    expect(screen.getByText("Agent ID")).toBeInTheDocument();
    expect(screen.getByText("agent_123")).toBeInTheDocument();

    await user.click(screen.getByRole("button"));
    expect(mocks.copyText).toHaveBeenCalledWith("agent_123");
    expect(mocks.success).toHaveBeenCalledWith("common.copied");
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("支持 inline 与 valueOnly 展示，复制失败时提示错误", async () => {
    mocks.copyText.mockResolvedValue(false);
    const user = userEvent.setup();

    const { rerender } = render(
      <CopyableResourceId label="ID" value="res_999" inline />,
    );
    expect(screen.getByText("ID: res_999")).toBeInTheDocument();

    rerender(
      <CopyableResourceId label="ID" value="res_999" inline valueOnly />,
    );
    expect(screen.getByText("res_999")).toBeInTheDocument();
    expect(screen.queryByText("ID: res_999")).toBeNull();

    await user.click(screen.getByRole("button"));
    expect(mocks.copyText).toHaveBeenCalledWith("res_999");
    expect(mocks.error).toHaveBeenCalledWith("common.copyFailed");
  });
});
