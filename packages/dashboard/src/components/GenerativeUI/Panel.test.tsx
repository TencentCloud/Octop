import { expect, it, vi, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ModalProvider } from "@octop/ui";
import { MemoryRouter } from "react-router-dom";
import {
  createQueryWrapper,
  createTestQueryClient,
} from "@/test/queryTestUtils";
import { queryKeys } from "@/query/queryKeys";
import ArtifactLibrary from "@/pages/ArtifactLibrary";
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
vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 37 }),
}));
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
  const client = createTestQueryClient();
  const setData = vi.spyOn(client, "setQueryData");
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<Panel {...props} id="key" />, {
    wrapper: createQueryWrapper(client),
  });
  fireEvent.change(await screen.findByLabelText("genui.version"), {
    target: { value: "0" },
  });
  expect(screen.getByTitle("genui.latest")).toHaveAttribute("sandbox", "");
  expect(screen.getByTitle("genui.draft").getAttribute("srcdoc")).toContain(
    saved.versions[0],
  );
  expect(screen.getByText(saved.versions[0])).not.toBeVisible();
  screen
    .getAllByText("genui.source", { selector: "summary" })
    .forEach((el) => fireEvent.click(el));
  expect(screen.getByText(saved.versions[0])).toBeVisible();
  expect(screen.getByText(saved.versions[1])).toBeVisible();
  expect(edit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("genui.restore"));
  expect(await screen.findByRole("alert")).toHaveTextContent("conflict");
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: queryKeys.artifacts.detail(37, "key"),
    refetchType: "none",
  });
  expect(edit).toHaveBeenCalledWith(saved, {
    source: saved.versions[0],
    title: saved.title,
  });
  fireEvent.click(screen.getByText("genui.branch"));
  await waitFor(() => expect(props.remember).toHaveBeenCalledWith("copy"));
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: queryKeys.artifacts.list(37),
  });
  expect(setData).toHaveBeenCalledWith(
    queryKeys.artifacts.detail(37, "copy"),
    expect.objectContaining({ artifact_id: "copy" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ source: saved.versions[0] }),
  );
});
it("keeps unsaved changes on cancel and restores the selected version on confirmation", async () => {
  vi.spyOn(library, "get").mockResolvedValue(saved);
  render(
    <ModalProvider>
      <Panel {...props} id="key" />
    </ModalProvider>,
    { wrapper: createQueryWrapper() },
  );
  const version = await screen.findByLabelText("genui.version");
  fireEvent.change(version, { target: { value: "0" } });
  fireEvent.change(version, { target: { value: "1" } });
  fireEvent.click(await screen.findByText("genui.cancel"));
  expect(version).toHaveValue("0");
  fireEvent.change(version, { target: { value: "1" } });
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByText("genui.discard"));
  await waitFor(() => expect(version).toHaveValue("1"));
});
it("filters library tabs and only deletes an archived item after confirmation", async () => {
  const archived = {
    ...saved,
    artifact_id: "older",
    title: "Archive entry",
    archived: true,
  };
  vi.spyOn(library, "list").mockResolvedValue([saved, archived]);
  const remove = vi.spyOn(library, "remove").mockResolvedValue(undefined);
  render(
    <MemoryRouter>
      <ModalProvider>
        <ArtifactLibrary />
      </ModalProvider>
    </MemoryRouter>,
    { wrapper: createQueryWrapper() },
  );
  await screen.findByText(saved.title);
  fireEvent.click(screen.getByText("genui.favorites"));
  expect(screen.queryByText(saved.title)).toBeNull();
  fireEvent.click(screen.getByText("genui.archived"));
  expect(screen.getByText(archived.title)).toBeVisible();
  fireEvent.click(screen.getByLabelText("genui.delete"));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByText("genui.delete"));
  await waitFor(() => expect(remove).toHaveBeenCalledWith(archived));
});
it.each([true, false])(
  "keeps the current draft until the expert revision is accepted (accept=%s)",
  (accept) => {
    const draft = {
      title: "Budget",
      kind: "artifact" as const,
      source: "<p>10</p>",
    };
    const view = (
      streaming = false,
      content = "",
      sent = host.review.mock.calls[0]?.[0],
    ) => (
      <GenerativeContext.Provider value={host}>
        <Panel
          {...props}
          draft={draft}
          messages={
            content
              ? [
                  { id: "request", role: "user", content: sent },
                  { id: "new", role: "assistant", content },
                ]
              : []
          }
          streaming={streaming}
        />
      </GenerativeContext.Provider>
    );
    const { rerender } = render(view(), { wrapper: createQueryWrapper() });
    fireEvent.change(screen.getByLabelText("genui.modify"), {
      target: { value: "Double it" },
    });
    fireEvent.click(screen.getByText("genui.reviewEdit"));
    expect(screen.getByText("genui.sendHtmlHint")).toBeVisible();
    expect(screen.getByText(/<p>10<\/p>/)).not.toBeVisible();
    fireEvent.click(screen.getByText("genui.requestDetails"));
    expect(screen.getByText(/<p>10<\/p>/)).toBeVisible();
    expect(host.review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("genui.send"));
    expect(host.review).toHaveBeenCalledWith(
      expect.stringContaining(draft.source),
    );
    const response = "```octop-artifact Budget\n<p>20</p>\n```";
    rerender(view(false, response, "Show another report"));
    expect(screen.queryByText("genui.proposal")).toBeNull();
    rerender(view(true, response));
    expect(screen.queryByText("genui.proposal")).toBeNull();
    fireEvent.click(screen.getByText("genui.source"));
    fireEvent.change(screen.getByLabelText("genui.source"), {
      target: { value: "<p>12</p>" },
    });
    rerender(view(false, response));
    fireEvent.click(screen.getByText("genui.proposal"));
    expect(screen.getByTitle("genui.draft").getAttribute("srcdoc")).toContain(
      "<p>12</p>",
    );
    expect(
      screen.getByTitle("genui.suggestion").getAttribute("srcdoc"),
    ).toContain("<p>20</p>");
    expect(screen.getByTitle("genui.suggestion")).toHaveAttribute(
      "sandbox",
      "",
    );
    expect(screen.queryByText("genui.saveLibrary")).toBeNull();
    fireEvent.click(
      screen.getByText(accept ? "genui.applyRevision" : "genui.keepDraft"),
    );
    fireEvent.click(screen.getByText("genui.source"));
    expect(screen.getByLabelText("genui.source")).toHaveValue(
      accept ? "<p>20</p>" : "<p>12</p>",
    );
    expect(host.review).toHaveBeenCalledTimes(1);
  },
);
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
  fireEvent.click(screen.getByText("genui.compare"));
  const fields = screen.getAllByLabelText("Lot");
  expect(fields).toHaveLength(2);
  expect(fields[0]).not.toHaveValue("AA-12");
  expect(fields[1]).toHaveValue("AA-12");
  expect(fields[1]).toBeDisabled();
  fireEvent.click(screen.getByText("genui.preview"));
  expect(screen.getByLabelText("Lot")).toHaveValue("AA-12");
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("genui.saveLibrary"));
  await screen.findByText("genui.saved");
  expect(
    JSON.parse(save.mock.calls[0][0].source).createSurface.dataModel.code,
  ).toBe("AA-12");
  expect(host.review).not.toHaveBeenCalled();
});
