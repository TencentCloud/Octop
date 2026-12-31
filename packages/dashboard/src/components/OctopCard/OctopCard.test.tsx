import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OctopCard, OctopCardState } from "./OctopCard";

describe("OctopCard", () => {
  it("adds button semantics and activates on Enter and Space when clickable", () => {
    const onClick = vi.fn();
    render(
      <OctopCard clickable onClick={onClick}>
        <span>Card body</span>
        <button type="button" onClick={(e) => e.stopPropagation()}>
          Inner
        </button>
      </OctopCard>,
    );

    const card = screen.getByRole("button", { name: /Card body/ });
    expect(card).toHaveAttribute("tabindex", "0");
    expect(card.className).toContain("cursor-pointer");
    expect(card.className).toContain("group/card");
    expect(card.className).not.toContain("active:scale");

    fireEvent.keyDown(card, { key: "Enter" });
    fireEvent.keyDown(card, { key: " " });
    expect(onClick).toHaveBeenCalledTimes(2);

    // Pressing Enter on an inner button must not trigger the card handler.
    const inner = screen.getByRole("button", { name: "Inner" });
    fireEvent.keyDown(inner, { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("applies semantic tone classes on OctopCardState", () => {
    const { rerender } = render(
      <OctopCardState tone="success">Connected</OctopCardState>,
    );
    const pill = screen.getByText("Connected");
    expect(pill.className).toContain("text-success");

    rerender(<OctopCardState tone="danger">Disconnected</OctopCardState>);
    expect(screen.getByText("Disconnected").className).toContain(
      "text-destructive",
    );

    rerender(<OctopCardState tone="info">Configured</OctopCardState>);
    expect(screen.getByText("Configured").className).toContain("text-info");
  });
});
