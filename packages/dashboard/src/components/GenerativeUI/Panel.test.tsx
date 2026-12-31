import { expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createQueryWrapper } from "@/test/queryTestUtils";
import { library } from "@/api/modules/uiArtifacts";
import Panel from "./Panel";
import { GenerativeContext } from "./Context";
import scenarios from "./scenarios.json";

const props = {
  full: false,
  maximize: vi.fn(),
  mark: vi.fn(),
  remember: vi.fn(),
  close: vi.fn(),
};
const saved = {
  artifact_id: "key",
  thread_id: "thread",
  agent_id: "agent",
  kind: "artifact" as const,
  title: "Estimate",
  versions: ["<p>10</p>", "<p>20</p>"],
  favorite: false,
  archived: false,
  revision: 2,
  updated_at: 1,
};
const host = { threadId: "thread", agentId: "agent", review: vi.fn() };
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
it("compares an older version, keeps the draft on conflict and saves a branch", async () => {
  vi.spyOn(library, "get").mockResolvedValue(saved);
  const edit = vi
    .spyOn(library, "edit")
    .mockRejectedValue(new Error("conflict"));
  const save = vi.spyOn(library, "save").mockResolvedValue({
    ...saved,
    artifact_id: "copy",
    versions: [saved.versions[0]],
  });
  render(<Panel {...props} id="key" />, { wrapper: createQueryWrapper() });
  fireEvent.change(await screen.findByLabelText("genui.version"), {
    target: { value: "0" },
  });
  expect(screen.getByText(saved.versions[0])).toBeVisible();
  expect(screen.getByText(saved.versions[1])).toBeVisible();
  expect(edit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("genui.save"));
  expect(await screen.findByRole("alert")).toHaveTextContent("conflict");
  expect(edit).toHaveBeenCalledWith(saved, {
    source: saved.versions[0],
    title: saved.title,
  });
  fireEvent.click(screen.getByText("genui.branch"));
  await waitFor(() => expect(props.remember).toHaveBeenCalledWith("copy"));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ source: saved.versions[0] }),
  );
});
it("only sends the reviewed source, then offers an explicit comparison after streaming", () => {
  const draft = {
    title: "Budget",
    kind: "artifact" as const,
    source: "<p>10</p>",
  };
  const view = (streaming = false, content = "") => (
    <GenerativeContext.Provider value={host}>
      <Panel
        {...props}
        draft={draft}
        messages={content ? [{ id: "new", role: "assistant", content }] : []}
        streaming={streaming}
      />
    </GenerativeContext.Provider>
  );
  const { rerender } = render(view(), { wrapper: createQueryWrapper() });
  fireEvent.change(screen.getByLabelText("genui.modify"), {
    target: { value: "Double it" },
  });
  fireEvent.click(screen.getByText("genui.reviewEdit"));
  expect(host.review).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("genui.send"));
  expect(host.review).toHaveBeenCalledWith(
    expect.stringContaining(draft.source),
  );
  const response = "```octop-artifact Budget\n<p>20</p>\n```";
  rerender(view(true, response));
  expect(screen.queryByText("genui.proposal")).toBeNull();
  rerender(view(false, response));
  fireEvent.click(screen.getByText("genui.proposal"));
  expect(screen.getByText("<p>20</p>")).toBeVisible();
  expect(screen.getByText("<p>10</p>")).toBeVisible();
});
it("only persists current field values on explicit save", async () => {
  const draft = {
    title: "Inspection",
    kind: "a2ui" as const,
    source: scenarios.find((s) => s.name === "quality")!.source,
  };
  const save = vi
    .spyOn(library, "save")
    .mockResolvedValue({ ...saved, kind: "a2ui", versions: [draft.source] });
  render(
    <GenerativeContext.Provider value={host}>
      <Panel {...props} draft={draft} />
    </GenerativeContext.Provider>,
    { wrapper: createQueryWrapper() },
  );
  fireEvent.change(screen.getByLabelText("Lot"), {
    target: { value: "AA-12" },
  });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("genui.saveLibrary"));
  await screen.findByText("genui.saved");
  expect(
    JSON.parse(save.mock.calls[0][0].source).createSurface.dataModel.code,
  ).toBe("AA-12");
  expect(host.review).not.toHaveBeenCalled();
});
