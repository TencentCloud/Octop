import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import HitlPolicyPicker from "./HitlPolicyPicker";

describe("HitlPolicyPicker", () => {
  it("draws smart approval as a shield with AI inside", () => {
    render(<HitlPolicyPicker policy={{ mode: "smart" }} onChange={vi.fn()} />);
    const paths = screen
      .getByTestId("hitl-policy-picker")
      .querySelectorAll("path");
    expect(paths.length).toBe(6);
    expect(paths[0]?.getAttribute("d")).toContain("M20 13");
  });

  it("stays visible while asking every time", () => {
    render(<HitlPolicyPicker policy={{ mode: "ask" }} onChange={vi.fn()} />);
    expect(screen.getByTestId("hitl-policy-picker")).toBeInTheDocument();
  });

  it("shows the current bypass and can reset to ask", async () => {
    const onChange = vi.fn();
    render(
      <HitlPolicyPicker policy={{ mode: "allow_all" }} onChange={onChange} />,
    );
    fireEvent.click(screen.getByTestId("hitl-policy-picker"));
    // The popup is the portal that owns the policy options.
    const popup = await screen.findByText("chat.hitl.policy.ask");
    expect(popup.closest('[data-slot="popover-content"]')).not.toBeNull();
    expect(
      popup
        .closest('[data-slot="popover-content"]')!
        .querySelectorAll("svg").length,
    ).toBeGreaterThan(0);
    fireEvent.click(await screen.findByText("chat.hitl.policy.ask"));
    expect(onChange).toHaveBeenCalledWith({ mode: "ask" });
  });

  it("can remove one allowed tool without closing the menu", async () => {
    const onChange = vi.fn();
    render(
      <HitlPolicyPicker
        policy={{ mode: "allow_tools", tools: ["execute", "write_file"] }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("hitl-policy-picker"));
    const removeButtons = await screen.findAllByRole("button", {
      name: "chat.hitl.policy.removeTool",
    });
    fireEvent.click(removeButtons[0]);
    expect(onChange).toHaveBeenCalledWith({
      mode: "allow_tools",
      tools: ["write_file"],
    });
    expect(
      document.querySelector('[data-slot="popover-content"]'),
    ).toBeInTheDocument();
  });
});
