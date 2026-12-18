import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Dropdown } from "./overlay";

describe("Dropdown click trigger", () => {
  it("opens when the trigger stops the click from bubbling", () => {
    const onRowClick = vi.fn();
    render(
      <div onClick={onRowClick}>
        <Dropdown
          trigger={["click"]}
          menu={{ items: [{ key: "rename", label: "重命名" }] }}
        >
          <button
            type="button"
            aria-label="更多"
            onClick={(event) => event.stopPropagation()}
          >
            more
          </button>
        </Dropdown>
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "更多" }));

    expect(
      screen.getByRole("menuitem", { name: "重命名" }),
    ).toBeInTheDocument();
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
