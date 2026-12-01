import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { formatTokenScaleLabel, TokenCountInput } from "./TokenCountInput";

describe("formatTokenScaleLabel", () => {
  it("按 K / M 缩放并去掉多余小数零", () => {
    expect(formatTokenScaleLabel(500)).toBe("500");
    expect(formatTokenScaleLabel(1_000)).toBe("1K");
    expect(formatTokenScaleLabel(128_000)).toBe("128K");
    expect(formatTokenScaleLabel(1_500)).toBe("1.5K");
    expect(formatTokenScaleLabel(1_000_000)).toBe("1M");
    expect(formatTokenScaleLabel(2_500_000)).toBe("2.5M");
  });
});

describe("TokenCountInput", () => {
  it("点击预设按钮触发 onChange，并展示当前值预览", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();

    render(
      <TokenCountInput
        value={64_000}
        onChange={onChange}
        presets={[32_000, 64_000, 1_000_000]}
      />,
    );

    const preset32k = screen.getByRole("button", { name: "32K" });
    const preset1m = screen.getByRole("button", { name: "1M" });

    await user.click(preset32k);
    expect(onChange).toHaveBeenCalledWith(32_000);

    await user.click(preset1m);
    expect(onChange).toHaveBeenCalledWith(1_000_000);
    expect(screen.getByText("common.tokenCountPreview")).toBeInTheDocument();
  });

  it("disabled 状态下禁用预设按钮且空值不展示预览", () => {
    render(
      <TokenCountInput
        value={null}
        presets={[16_000]}
        disabled
      />,
    );

    expect(screen.getByRole("button", { name: "16K" })).toBeDisabled();
    expect(screen.queryByText("common.tokenCountPreview")).toBeNull();
  });
});
