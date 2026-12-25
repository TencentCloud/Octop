import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Dropdown } from "./overlay";

describe("Dropdown click trigger", () => {
  it("opens when the trigger stops the click from bubbling", async () => {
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
      await screen.findByRole("menuitem", { name: "重命名" }),
    ).toBeInTheDocument();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("renders a Base UI menu popup and handles rapid toggle clicks", async () => {
    render(
      <Dropdown
        trigger={["click"]}
        menu={{ items: [{ key: "rename", label: "重命名" }] }}
      >
        <button type="button" aria-label="更多">
          more
        </button>
      </Dropdown>,
    );

    const trigger = screen.getByRole("button", { name: "更多" });
    fireEvent.click(trigger);
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="menu-content"]'),
      ).toBeInTheDocument();
    });

    fireEvent.click(trigger);
    await waitFor(() => {
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    fireEvent.click(trigger);
    await waitFor(() => {
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(
        document.querySelector('[data-slot="menu-content"]'),
      ).toBeInTheDocument();
    });
  });

  it("forwards overlayStyle zIndex to the Base UI positioner wrapper", async () => {
    render(
      <Dropdown
        trigger={["click"]}
        overlayStyle={{ zIndex: 2100 }}
        menu={{ items: [{ key: "layout", label: "右侧停靠" }] }}
      >
        <button type="button" aria-label="布局">
          layout
        </button>
      </Dropdown>,
    );

    fireEvent.click(screen.getByRole("button", { name: "布局" }));

    const popup = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-slot="menu-content"]',
      );
      expect(el).toBeInTheDocument();
      return el!;
    });
    expect(popup.parentElement).toHaveStyle({ zIndex: "2100" });
  });

  it("marks disabled items aria-disabled and blocks clicks", async () => {
    const onItemClick = vi.fn();
    render(
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            {
              key: "delete",
              label: "删除",
              disabled: true,
              onClick: onItemClick,
            },
          ],
        }}
      >
        <button type="button" aria-label="操作">
          actions
        </button>
      </Dropdown>,
    );

    fireEvent.click(screen.getByRole("button", { name: "操作" }));

    const item = await screen.findByRole("menuitem", { name: "删除" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(item);
    expect(onItemClick).not.toHaveBeenCalled();
  });
});
