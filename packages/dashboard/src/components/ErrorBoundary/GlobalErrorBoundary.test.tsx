import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GlobalErrorBoundary from "./index";

function Bomb({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error("boom in route");
  }
  return <div data-testid="healthy">route ok</div>;
}

describe("GlobalErrorBoundary", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("resets error state when resetKey changes (route switch)", () => {
    const { rerender } = render(
      <GlobalErrorBoundary resetKey="/broken" compact>
        <Bomb shouldThrow />
      </GlobalErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();

    rerender(
      <GlobalErrorBoundary resetKey="/healthy" compact>
        <Bomb shouldThrow={false} />
      </GlobalErrorBoundary>,
    );

    expect(screen.getByTestId("healthy")).toBeInTheDocument();
  });

  it("invokes custom onHome callback and clears error state", () => {
    const onHome = vi.fn();
    render(
      <GlobalErrorBoundary resetKey="/broken" compact onHome={onHome}>
        <Bomb shouldThrow />
      </GlobalErrorBoundary>,
    );

    const buttons = screen.getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);
    expect(onHome).toHaveBeenCalledTimes(1);
  });
});
