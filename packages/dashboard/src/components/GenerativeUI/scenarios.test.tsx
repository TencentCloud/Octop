import { splitViews } from "./blocks";
import { expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import View from "./View";
import { decodeSurface } from "./surface";
import { exportCells, readSheet } from "./spreadsheet";
import scenarios from "./scenarios.json";

it.each(scenarios)(
  "renders $name from a complete response",
  ({ source, title }) => {
    const surface = decodeSurface(source);
    expect(surface?.nodes.has("root")).toBe(true);
    render(<View kind="a2ui" data={source} identity={title} />);
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  },
);
it("keeps filtered ledger edits on the correct row and updates the linked chart", () => {
  render(<View kind="a2ui" data={scenarios[0].source} identity="ledger" />);
  fireEvent.click(screen.getByLabelText("genui.next"));
  expect(screen.getByRole("cell", { name: "Harbor" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Margin" }));
  expect(screen.getAllByRole("cell")[0]).toHaveTextContent("East");
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "West" },
  });
  expect(screen.getByRole("img").querySelectorAll("rect")).toHaveLength(1);
  fireEvent.click(screen.getByText("genui.edit"));
  const cell = screen.getByLabelText("Margin 2");
  fireEvent.change(cell, { target: { value: "39" } });
  fireEvent.blur(cell);
  expect(screen.getByRole("img")).toHaveTextContent("West · 39");
  fireEvent.click(screen.getByLabelText("genui.undo"));
  expect(screen.getByRole("img")).toHaveTextContent("West · -7");
  fireEvent.click(screen.getByLabelText("genui.redo"));
  expect(screen.getByRole("img")).toHaveTextContent("West · 39");
});
it("imports CSV and XLSX with reordered columns and keeps exported CSV cells inert", async () => {
  const x = await import("xlsx");
  const book = x.utils.book_new();
  x.utils.book_append_sheet(
    book,
    x.utils.aoa_to_sheet([
      ["qty", "item"],
      [3, "茶"],
    ]),
  );
  for (const bookType of ["csv", "xlsx"] as const) {
    const buf = x.write(book, { type: "array", bookType });
    const rows = await readSheet(
      {
        name: "stock." + bookType,
        size: buf.byteLength,
        arrayBuffer: async () => buf,
      } as File,
      ["item", "qty"],
    );
    expect(rows).toEqual([{ item: "茶", qty: 3 }]);
  }
  expect(
    exportCells(["item", "qty"], [{ item: " =A1", qty: -2 }], true)[1],
  ).toEqual(["' =A1", -2]);
});
it("repairs trailing commas without altering strings and disables actions on degraded surfaces", () => {
  const data = scenarios[0].source
    .replace("Branch margins", "Expenses,}")
    .replace('"component":"Table"', '"component":"Unknown"')
    .replace(/}$/, ",}");
  expect(() => decodeSurface(data)).toThrow();
  render(<View kind="a2ui" data={data} identity="t" />);
  expect(screen.getByText("Expenses,}")).toBeVisible();
  expect(screen.getByText("genui.degraded")).toBeVisible();
});

it("keeps a workshop calculator inert until Run, even with a tagged response", () => {
  const source =
    '<octop-artifact title="Workshop"><output>600</output><script>document.body.textContent=42</script></octop-artifact>';
  const block = splitViews(source, false)[0];
  render(
    <View
      kind="artifact"
      identity="workshop"
      data={{ title: block.title, html: block.source }}
    />,
  );
  const frame = screen.getByTitle("Workshop");
  expect(frame.getAttribute("srcdoc")).toContain("<output>600</output>");
  expect(frame.getAttribute("srcdoc")).not.toContain("<script>");
  fireEvent.click(screen.getByText("genui.run"));
  expect(screen.getByTitle("Workshop")).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  );
  fireEvent.click(screen.getByText("genui.stop"));
  expect(screen.getByTitle("Workshop")).toHaveAttribute("sandbox", "");
});
it("shows an incident summary, expands the checklist and preserves a multiselect", () => {
  const data = JSON.parse(
    scenarios.find((item) => item.name === "volunteer")!.source,
  );
  const nodes = data.createSurface.components;
  nodes[0].children = ["metric", "more"];
  nodes.push(
    {
      id: "metric",
      component: "Metric",
      label: "Affected customers",
      value: 240,
    },
    {
      id: "more",
      component: "Accordion",
      title: "Responders",
      child: "options",
    },
  );
  render(<View kind="a2ui" identity="incident" data={data} />);
  expect(screen.getByText("240")).toBeVisible();
  fireEvent.click(screen.getByText("Responders"));
  fireEvent.click(screen.getByLabelText("Cleanup"));
  expect(screen.getByLabelText("Cleanup")).toBeChecked();
  expect(screen.getByText(/"Cleanup"/)).toBeInTheDocument();
});
it("renders a bound itinerary across progressive updates", () => {
  const data = JSON.parse(
    scenarios.find((item) => item.name === "timeline")!.source,
  );
  const update = {
    version: "1.0",
    updateDataModel: {
      surfaceId: "timeline",
      path: "/items",
      value: [
        { title: "Lab", detail: "10:30" },
        { title: "Dome", detail: "12:30" },
      ],
    },
  };
  render(<View kind="a2ui" data={[data, update]} identity="trip" />);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText("Dome")).toBeVisible();
});
it("keeps a 500-row stock report paginated and searchable", () => {
  const data = JSON.parse(scenarios[0].source);
  data.createSurface.dataModel.items = Array.from({ length: 500 }, (_, i) => ({
    Branch: "Depot " + i,
    Margin: 500 - i,
  }));
  render(<View kind="a2ui" data={data} identity="stock" />);
  expect(screen.getAllByRole("cell")).toHaveLength(20);
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "Depot 499" },
  });
  expect(screen.getAllByRole("cell")[1]).toHaveTextContent("1");
  expect(screen.getByRole("img").querySelectorAll("rect")).toHaveLength(1);
});
it("keeps a fleet warning visible alongside an unsupported child without sending data", () => {
  const data = JSON.parse(scenarios[0].source);
  data.createSurface.components[1] = {
    id: "heading",
    component: "Callout",
    title: "Route B",
    text: "Two late stops",
  };
  data.createSurface.components[2].component = "Unsupported";
  render(<View kind="a2ui" identity="fleet" data={data} />);
  expect(screen.getByText("Two late stops")).toBeVisible();
  expect(screen.getByText("genui.degraded")).toBeVisible();
});
