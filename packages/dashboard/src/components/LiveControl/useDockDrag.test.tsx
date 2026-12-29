import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useDockDrag } from "./useDockDrag";

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height }) as DOMRect;

function Dock() {
  const { style, onPointerDown } = useDockDrag();
  return (
    <div data-testid="dock" style={style} onPointerDown={onPointerDown}>
      <header>
        bar<button>close</button>
      </header>
      <p>body</p>
    </div>
  );
}

function setup() {
  render(<Dock />);
  const dock = screen.getByTestId("dock");
  const area = dock.parentElement!;
  Object.defineProperty(dock, "offsetParent", { value: area });
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue(
    rect(0, 0, 1000, 800),
  );
  vi.spyOn(dock, "getBoundingClientRect").mockReturnValue(
    rect(300, 600, 400, 184),
  );
  const drag = (target: Element, x: number, y: number) => {
    fireEvent.pointerDown(target, { button: 0, clientX: 500, clientY: 610 });
    fireEvent.pointerMove(document, { clientX: 500 + x, clientY: 610 + y });
    fireEvent.pointerUp(document);
  };
  return { dock, drag };
}

it("moves by its header, stays inside and sticks to the nearer edge", () => {
  const { dock, drag } = setup();
  drag(screen.getByText("bar"), 5000, 5000);
  expect(dock.style.bottom).toBe("12px");
  expect(dock.style.top).toBe("");
  expect(dock.style.left).toContain("78.8%");

  drag(screen.getByText("bar"), -5000, -5000);
  expect(dock.style.top).toBe("12px");
  expect(dock.style.bottom).toBe("auto");
});

it("leaves the buttons and the content alone", () => {
  const { dock, drag } = setup();
  drag(screen.getByRole("button"), -100, -100);
  drag(screen.getByText("body"), -100, -100);
  expect(dock.getAttribute("style")).toBeNull();
});
