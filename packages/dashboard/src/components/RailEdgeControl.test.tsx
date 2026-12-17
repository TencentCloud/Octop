import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RailEdgeControl from "./RailEdgeControl";

describe("RailEdgeControl", () => {
  it("uses the panel icon while expanded and reveals on the edge", () => {
    render(
      <RailEdgeControl
        expanded
        onToggle={() => undefined}
        label="收起导航栏"
      />,
    );

    const button = screen.getByRole("button", { name: "收起导航栏" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button.querySelector("svg")?.getAttribute("class")).toContain(
      "lucide-chevron-left",
    );
    const edge = button.closest('[data-slot="rail-edge"]');
    expect(edge).toHaveAttribute("data-side", "end");
  });

  it("puts the resize grip on the upper stretch while a toggle is showing", () => {
    const onResizeStart = vi.fn();
    render(
      <RailEdgeControl
        expanded
        onToggle={() => undefined}
        onResizeStart={onResizeStart}
        resizeLabel="调整侧栏宽度"
      />,
    );

    const grip = screen.getByRole("separator", { name: "调整侧栏宽度" });
    expect(grip.className).toContain("inset-y-0");
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientX: 20 });
    expect(onResizeStart).toHaveBeenCalledTimes(1);
  });

  it("uses one centered hit width when the rail is collapsed or expanded", () => {
    const { container, rerender } = render(
      <RailEdgeControl
        expanded
        onToggle={() => undefined}
        showToggle={false}
        onResizeStart={() => undefined}
      />,
    );
    const expanded = container.querySelector('[data-slot="rail-edge"]');
    expect(expanded?.className).toContain("w-4");
    expect(expanded?.className).toContain("-right-2");

    rerender(
      <RailEdgeControl
        expanded={false}
        onToggle={() => undefined}
        showToggle={false}
        onResizeStart={() => undefined}
      />,
    );
    const collapsed = container.querySelector('[data-slot="rail-edge"]');
    expect(collapsed?.className).toContain("w-4");
    expect(collapsed?.className).toContain("-right-2");
    expect(collapsed?.className).not.toContain("w-3");
  });

  it("covers the whole line when the toggle is hidden", () => {
    render(
      <RailEdgeControl
        expanded
        onToggle={() => undefined}
        showToggle={false}
        onResizeStart={() => undefined}
        resizeLabel="调整侧栏宽度"
      />,
    );

    const grip = screen.getByRole("separator", { name: "调整侧栏宽度" });
    expect(grip.className).toContain("inset-y-0");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
