import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import SegmentPreview from "./SegmentPreview";

const data = {
  id: "doc",
  filename: "steps.md",
  chunks: [
    { ordinal: 4, text: "Step A" },
    { ordinal: 5, text: "Step B" },
  ],
};

it("groups by stored ordinals and keeps source chunks collapsed", async () => {
  const user = userEvent.setup();
  const { container } = render(
    <SegmentPreview
      data={{
        ...data,
        groups: [
          {
            ordinal: 4,
            text: "Step A and Step B ![caption](https://example.org/image)",
            members: [4, 5],
            section: "Guide",
            reason: "item",
          },
        ],
      }}
    />,
  );
  expect(container.querySelectorAll("article")).toHaveLength(1);
  expect(screen.getByText("Guide")).toBeTruthy();
  expect(screen.getByText("knowledgeBases.segmentReasons.item")).toBeTruthy();
  expect(container.querySelector("img")).toBeNull();
  const details = container.querySelector("details");
  expect(details?.open).toBe(false);
  await user.click(screen.getByText("knowledgeBases.showChildren"));
  expect(details?.open).toBe(true);
  expect(
    [...container.querySelectorAll("pre")].map((el) => el.textContent),
  ).toEqual(["Step A", "Step B"]);
});

it("falls back to one passage per chunk for older servers", () => {
  const { container } = render(<SegmentPreview data={data} />);
  expect(container.querySelectorAll("article")).toHaveLength(2);
});
