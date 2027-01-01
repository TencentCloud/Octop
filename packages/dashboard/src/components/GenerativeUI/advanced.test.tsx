import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { octopCronApi } from "@/api/modules/cronjob";
import {
  createQueryWrapper,
  createTestQueryClient,
} from "@/test/queryTestUtils";
import { GenerativeContext } from "./Context";
import { splitViews } from "./blocks";
import { catalog, cleanJSON, decodeSurface, lookup } from "./surface";
import { resolveRevision } from "./revisions";
import { SurfaceView } from "./SurfaceView";
import { Visuals } from "./Visuals";
import View from "./View";
import { RefreshSchedule } from "./RefreshSchedule";

afterEach(() => vi.restoreAllMocks());

function create(components: unknown[], dataModel: object = {}) {
  return JSON.stringify({
    version: "1.0",
    createSurface: {
      surfaceId: "demo",
      catalogId: catalog,
      components,
      dataModel,
    },
  });
}
const raw = create(
  [
    { id: "root", component: "Column", children: ["title", "email", "submit"] },
    { id: "title", component: "Text", text: { path: "/title" } },
    {
      id: "email",
      component: "TextField",
      value: { "@path": "/address" },
      label: "Contact",
      format: "email",
      required: true,
      visibleWhen: { value: { path: "/shown" }, equals: true },
    },
    {
      id: "submit",
      component: "Button",
      child: "label",
      action: {
        event: { name: "apply", context: { address: { path: "/address" } } },
      },
    },
    { id: "label", component: "Text", text: "Send" },
  ],
  { title: "One", shown: true },
);
const patch = JSON.stringify({
  version: "1.0",
  updateDataModel: { surfaceId: "demo", path: "/title", value: "Two" },
});
function message(id: string, source: string, role = "assistant") {
  return { id, role, content: "```a2ui\n" + source + "\n```" };
}
const host = { agentId: "a", threadId: "t", review: vi.fn() };

it("folds assistant patches, ignores examples, and ends a revision at deletion or re-creation", () => {
  const first = message("1", raw);
  const history = [
    first,
    message("2", patch),
    message("3", patch.replace("Two", "Untrusted"), "user"),
  ];
  expect(resolveRevision(raw, false, history, "1").surface?.model.title).toBe(
    "Two",
  );
  expect(resolveRevision(patch, false, history, "2").patch).toBe(true);
  expect(() => resolveRevision(patch, false, history.slice(1), "2")).toThrow();
  const stop = message(
    "4",
    JSON.stringify({ version: "1.0", deleteSurface: { surfaceId: "demo" } }),
  );
  expect(
    resolveRevision(raw, false, [...history, stop], "1").surface,
  ).toBeNull();
  expect(
    resolveRevision(raw, false, [...history, message("4", raw)], "1").surface
      ?.model.title,
  ).toBe("Two");
});

it("keeps local edits when a different field changes and validates visible fields", () => {
  const initial = decodeSurface(raw)!;
  const ui = (surface: typeof initial) => (
    <GenerativeContext.Provider value={host}>
      <SurfaceView surface={surface} partial={false} />
    </GenerativeContext.Provider>
  );
  const { rerender } = render(ui(initial));
  fireEvent.change(screen.getByLabelText("Contact"), {
    target: { value: "invalid" },
  });
  fireEvent.click(screen.getByText("Send"));
  expect(screen.getByRole("alert")).toBeInTheDocument();
  rerender(ui(decodeSurface(patch, false, true, initial)!));
  expect(screen.getByText("Two")).toBeVisible();
  expect(screen.getByLabelText("Contact")).toHaveValue("invalid");
  rerender(ui({ ...initial, model: { ...initial.model, shown: false } }));
  expect(screen.queryByLabelText("Contact")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(host.review).not.toHaveBeenCalled();
});

it("recovers complete model typos without inventing missing data", () => {
  expect(cleanJSON('{"x":[{"name":",]"}]}')).toBe('{"x":[{"name":",]"}]}');
  expect(cleanJSON('{"x":[{"a":1,}}]')).toBe('{"x":[{"a":1}]}');
  expect(cleanJSON('{"x":[{"a":1}')).toBe('{"x":[{"a":1}');
  expect(
    splitViews("<octop-artifact A4 folds>\n<main/>\n</octop-artifact>", false),
  ).toEqual([{ kind: "artifact", title: "A4 folds", source: "<main/>" }]);
  const table = decodeSurface(
    create([
      { id: "root", component: "Table", columns: [{ name: "Date" }], rows: [] },
    ]),
  );
  expect(table?.nodes.get("root")).toMatchObject({ columns: ["Date"] });
});

it("requests repair once per live turn, never on history mount", () => {
  const review = vi.fn();
  const props = {
    ...host,
    review,
    messages: [message("u1", "task", "user"), message("m1", "{")],
  };
  const ui = (streaming: boolean) => (
    <GenerativeContext.Provider value={props}>
      <View
        identity="repair"
        kind="a2ui"
        data="{"
        streaming={streaming}
        partial={streaming}
        messageId="m1"
      />
    </GenerativeContext.Provider>
  );
  const { rerender } = render(ui(false));
  expect(review).not.toHaveBeenCalled();
  rerender(ui(true));
  rerender(ui(false));
  rerender(ui(true));
  rerender(ui(false));
  expect(review).toHaveBeenCalledTimes(1);
});

it("computes numerical metrics and avoids infinities", () => {
  const formula = { op: "multiply", left: { path: "/units" }, right: 0.1 };
  expect(lookup({ units: "3" }, formula)).toBe(0.3);
  expect(lookup({ units: 3 }, { ...formula, op: "divide", right: 0 })).toBe(
    "—",
  );
});

it("filters calendar entries, changes month, and rejects cyclic trees", () => {
  const { rerender } = render(
    <Visuals
      kind="Calendar"
      data={[
        { date: "2024-02-29", label: "Leap" },
        { date: "2024-02-01", label: "Start" },
        { date: "2024-03-01", label: "March" },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "29" }));
  expect(screen.queryByText("Start")).toBeNull();
  expect(screen.getByText("Leap")).toBeVisible();
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "2024-03" },
  });
  expect(screen.getByText("March")).toBeVisible();
  rerender(
    <Visuals
      kind="Tree"
      data={[
        { id: "a", parent: "b" },
        { id: "b", parent: "a" },
      ]}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("genui.unsupported");
});

it("schedules only after consent and never includes saved values in the prompt", async () => {
  const source = create(
    [
      {
        id: "root",
        component: "Table",
        columns: ["date"],
        rows: { path: "/days" },
      },
    ],
    { days: [{ date: "private" }] },
  );
  const item = {
    agent_id: "expert",
    thread_id: "thread",
    artifact_id: "work",
    title: "Week",
    kind: "a2ui" as const,
    versions: [source],
    archived: false,
    revision: 1,
    favorite: false,
    updated_at: 0,
  };
  vi.spyOn(octopCronApi, "list").mockResolvedValue([]);
  const schedule = vi
    .spyOn(octopCronApi, "create")
    .mockRejectedValue(new Error("offline"));
  render(<RefreshSchedule item={item} surface={decodeSurface(source)!} />, {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });
  fireEvent.click(screen.getByText("genui.refresh"));
  expect(screen.getByText("genui.schedule")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("genui.refreshSource"), {
    target: { value: "Public weather observations" },
  });
  fireEvent.click(screen.getByText("genui.schedule"));
  await waitFor(() => expect(schedule).toHaveBeenCalledOnce());
  expect(schedule.mock.calls[0][1]).toMatchObject({
    session_key: "artifact:work:thread",
    fresh_thread: false,
    allow_all: false,
    trigger: "cron:0 9 * * 1",
    prompt: expect.not.stringContaining("private"),
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("offline");
});
