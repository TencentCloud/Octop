import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Table } from "./table";

const rows = Array.from({ length: 1000 }, (_, key) => ({
  key,
  name: `Row ${key}`,
}));
const columns = [{ title: "Name", dataIndex: "name" }];

describe("Table scrolling", () => {
  it("reports the scrollable element as currentTarget without virtualization", () => {
    const onScroll = vi.fn();
    render(
      <Table
        dataSource={rows.slice(0, 10)}
        columns={columns}
        scroll={{ y: 200 }}
        onScroll={(event) => onScroll(event.currentTarget)}
      />,
    );
    const viewport = screen.getByRole("table").parentElement!;
    expect(viewport).toHaveStyle({ maxHeight: "200px", overflowY: "auto" });
    fireEvent.scroll(viewport);
    expect(onScroll).toHaveBeenCalledWith(viewport);
  });

  it("windows the page while preserving full scroll height and row indexes", () => {
    const onClick = vi.fn();
    const onScroll = vi.fn();
    const { container } = render(
      <Table
        virtual
        virtualRowHeight={40}
        scroll={{ y: 400 }}
        pagination={false}
        dataSource={rows}
        columns={columns}
        onRow={(_, index) => ({ onClick: () => onClick(index) })}
        onScroll={(event) => onScroll(event.currentTarget)}
      />,
    );
    const table = screen.getByRole("table") as HTMLTableElement;
    const viewport = table.parentElement!;
    const body = table.tBodies[0];
    expect(container.querySelector("[virtual], [virtualrowheight]")).toBeNull();
    expect(body.rows.length).toBeLessThan(40);
    expect(screen.getByText("Row 0")).toBeInTheDocument();
    expect(body.lastElementChild).toHaveAttribute("aria-hidden", "true");
    expect(body.lastElementChild).toHaveStyle({
      height: `${(rows.length - (body.rows.length - 1)) * 40}px`,
    });

    fireEvent.scroll(viewport, { target: { scrollTop: 20000 } });
    expect(onScroll).toHaveBeenCalledWith(viewport);
    expect(screen.queryByText("Row 0")).toBeNull();
    fireEvent.click(screen.getByText("Row 500"));
    expect(onClick).toHaveBeenCalledWith(500);
    expect(body.rows.length).toBeLessThan(40);
    expect(body.querySelectorAll('tr[aria-hidden="true"]')).toHaveLength(2);
    expect(
      Array.from(body.rows).reduce(
        (sum, row) => sum + parseFloat(row.style.height),
        0,
      ),
    ).toBe(40000);

    fireEvent.scroll(viewport, { target: { scrollTop: 39640 } });
    expect(screen.getByText("Row 999")).toBeInTheDocument();
    expect(body.lastElementChild).not.toHaveAttribute("aria-hidden");
  });

  it("updates the window when a CSS-sized viewport resizes", ({
    onTestFinished,
  }) => {
    let resize: () => void;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    onTestFinished(() => vi.unstubAllGlobals());
    render(
      <Table
        virtual
        scroll={{ y: "50vh" }}
        pagination={false}
        columns={columns}
        dataSource={rows}
      />,
    );
    const table = screen.getByRole("table") as HTMLTableElement;
    const viewport = table.parentElement!;
    expect(viewport).toHaveStyle({ maxHeight: "50vh" });
    let height = 200;
    Object.defineProperty(viewport, "clientHeight", { get: () => height });
    act(() => resize());
    const initialCount = table.tBodies[0].rows.length;
    height = 600;
    act(() => resize());
    expect(table.tBodies[0].rows.length).toBeGreaterThan(initialCount);
  });

  it("selects the full sorted page, including rows outside the window", () => {
    const onChange = vi.fn();
    render(
      <Table
        virtual
        dataSource={rows}
        columns={[{ ...columns[0], sorter: true }]}
        pagination={{ pageSize: 50 }}
        rowSelection={{ onChange }}
      />,
    );
    expect(screen.getByRole("table").parentElement).toHaveStyle({
      maxHeight: "480px",
      overflowY: "auto",
    });
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(screen.getByText("Row 949")).toBeInTheDocument();
    expect(screen.queryByText("Row 900")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(onChange.mock.calls[0][0]).toEqual(
      Array.from({ length: 50 }, (_, i) => 949 - i),
    );
  });
});
