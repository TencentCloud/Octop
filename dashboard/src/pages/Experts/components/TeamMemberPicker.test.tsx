import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TeamMemberPicker, { selectedRosterIds } from "./TeamMemberPicker";

const experts = [
  {
    agent_id: "a",
    name: "Alpha",
    kind: "expert",
    is_owner: true,
  },
  {
    agent_id: "b",
    name: "Beta",
    kind: "expert",
    is_owner: true,
  },
  {
    agent_id: "c",
    name: "Gamma",
    kind: "expert",
    is_owner: true,
  },
];

function openMembers() {
  fireEvent.mouseDown(screen.getByRole("combobox"));
}

describe("TeamMemberPicker", () => {
  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("adds and removes members like create", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TeamMemberPicker
        value={["a", "b"]}
        onChange={onChange}
        experts={experts}
      />,
    );

    openMembers();
    fireEvent.click(screen.getByRole("option", { name: "Gamma" }));
    expect(onChange).toHaveBeenCalledWith(["a", "b", "c"]);

    fireEvent.click(screen.getByRole("option", { name: "Alpha" }));
    expect(onChange).toHaveBeenCalledWith(["b"]);

    rerender(
      <TeamMemberPicker
        value={["b", "missing"]}
        onChange={onChange}
        experts={experts}
      />,
    );
    openMembers();
    fireEvent.click(screen.getByRole("option", { name: "Gamma" }));
    expect(onChange).toHaveBeenLastCalledWith(["b", "c"]);
  });

  it("treats selection as one full roster, dropping unusable ids", () => {
    expect(
      selectedRosterIds(
        ["a", "missing", "other-team", "b", "a"],
        [
          ...experts,
          {
            agent_id: "other-team",
            name: "Nested",
            kind: "team",
            is_owner: true,
          },
        ],
      ),
    ).toEqual(["a", "b"]);
  });

  it("does not pick peer (cloud-collab) experts for a local team", () => {
    expect(
      selectedRosterIds(
        ["a", "bridge:c1:x", "b"],
        [
          ...experts,
          {
            agent_id: "bridge:c1:x",
            name: "Peer",
            kind: "expert",
            is_owner: true,
            bridge: true,
          },
        ],
      ),
    ).toEqual(["a", "b"]);
  });

  it("offers only pickable experts", () => {
    render(
      <TeamMemberPicker
        value={[]}
        experts={[
          ...experts,
          {
            agent_id: "team",
            name: "Nested",
            kind: "team",
            is_owner: true,
          },
        ]}
      />,
    );
    openMembers();
    expect(screen.getByRole("option", { name: "Alpha" })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Nested" }),
    ).not.toBeInTheDocument();
  });
});
