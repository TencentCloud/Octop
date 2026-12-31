import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { Tree } from "./tree";

it.each([
  [320, "320px"],
  ["50vh", "50vh"],
] as const)(
  "bounds the tree with height %s without leaking a DOM attribute",
  (height, maxHeight) => {
    render(<Tree height={height} style={{ width: 240 }} />);
    const tree = screen.getByRole("tree");
    expect(tree).not.toHaveAttribute("height");
    expect(tree).toHaveStyle({ maxHeight, overflowY: "auto", width: "240px" });
  },
);
