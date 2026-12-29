import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const imageState = {
  src: "",
  loadState: "loading" as "loading" | "ready" | "error",
};

vi.mock("@/hooks/useAuthImageSrc", () => ({
  useAuthImageSrc: () => imageState,
}));

import { ExpertIcon } from "@/components/iconForName";

describe("ExpertIcon portrait loading", () => {
  it("shows a gray placeholder instead of the default icon while loading", () => {
    imageState.src = "";
    imageState.loadState = "loading";
    const { container } = render(
      <ExpertIcon iconUrl="/api/agents/agt/avatar" iconName="cpu" size={42} />,
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("span")).toBeTruthy();
  });

  it("shows the portrait once it is ready", () => {
    imageState.src = "blob:avatar";
    imageState.loadState = "ready";
    const { container } = render(
      <ExpertIcon iconUrl="/api/agents/agt/avatar" iconName="cpu" size={42} />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "blob:avatar",
    );
    expect(container.querySelector("svg")).toBeNull();
  });

  it("falls back to the default icon when the portrait fails", () => {
    imageState.src = "";
    imageState.loadState = "error";
    const { container } = render(
      <ExpertIcon iconUrl="/api/agents/agt/avatar" iconName="cpu" size={42} />,
    );
    expect(container.querySelector("svg")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });
});
