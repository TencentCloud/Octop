import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { Menu, MenuContent, MenuItem, MenuTrigger } from "./menu";
import { Dropdown, Tooltip } from "./overlay";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import {
  Tooltip as ShadcnTooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

describe("Tooltip suppression when enclosing popup opens", () => {
  it("closes Tooltip immediately when Dropdown opens on click", async () => {
    render(
      <Dropdown
        trigger={["click"]}
        menu={{ items: [{ key: "item", label: "选项一" }] }}
      >
        <Tooltip title="更多操作" mouseEnterDelay={0}>
          <button type="button" aria-label="更多">
            more
          </button>
        </Tooltip>
      </Dropdown>,
    );

    const trigger = screen.getByRole("button", { name: "更多" });
    fireEvent.mouseEnter(trigger);
    fireEvent.focus(trigger);

    expect(await screen.findByRole("tooltip")).toHaveTextContent("更多操作");

    fireEvent.click(trigger);

    expect(
      await screen.findByRole("menuitem", { name: "选项一" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    // Hovering/focusing while dropdown stays open must not reopen the tooltip.
    fireEvent.mouseEnter(trigger);
    fireEvent.focus(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("closes compound Tooltip when Menu opens (Menu > Tooltip > TooltipTrigger render={MenuTrigger})", async () => {
    function Example() {
      const [menuOpen, setMenuOpen] = useState(false);
      return (
        <TooltipProvider delay={0}>
          <Menu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
            <ShadcnTooltip>
              <TooltipTrigger
                render={
                  <MenuTrigger
                    render={
                      <button type="button" aria-label="添加面板">
                        +
                      </button>
                    }
                  />
                }
              />
              <TooltipContent side="bottom">添加面板</TooltipContent>
            </ShadcnTooltip>
            <MenuContent>
              <MenuItem>浏览器</MenuItem>
            </MenuContent>
          </Menu>
        </TooltipProvider>
      );
    }

    render(<Example />);

    const trigger = screen.getByRole("button", { name: "添加面板" });
    fireEvent.mouseEnter(trigger);
    fireEvent.focus(trigger);

    expect(await screen.findByRole("tooltip")).toHaveTextContent("添加面板");

    fireEvent.click(trigger);

    expect(
      await screen.findByRole("menuitem", { name: "浏览器" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });
  });

  it("closes compound Tooltip when Popover opens", async () => {
    render(
      <TooltipProvider delay={0}>
        <Popover>
          <ShadcnTooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <button type="button" aria-label="筛选">
                      filter
                    </button>
                  }
                />
              }
            />
            <TooltipContent side="bottom">筛选和排序</TooltipContent>
          </ShadcnTooltip>
          <PopoverContent>
            <div tabIndex={-1}>筛选面板</div>
            <Tooltip title="重置提示" mouseEnterDelay={0}>
              <button type="button" aria-label="重置">
                reset
              </button>
            </Tooltip>
          </PopoverContent>
        </Popover>
      </TooltipProvider>,
    );

    const trigger = screen.getByRole("button", { name: "筛选" });
    fireEvent.mouseEnter(trigger);
    fireEvent.focus(trigger);

    expect(await screen.findByRole("tooltip")).toHaveTextContent("筛选和排序");

    fireEvent.click(trigger);

    expect(await screen.findByText("筛选面板")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("筛选和排序")).not.toBeInTheDocument();
    });

    // Tooltip inside the opened PopoverContent still works.
    const resetBtn = screen.getByRole("button", { name: "重置" });
    fireEvent.mouseEnter(resetBtn);
    fireEvent.focus(resetBtn);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("重置提示");
  });
});
