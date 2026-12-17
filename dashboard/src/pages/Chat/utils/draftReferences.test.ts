import { describe, expect, it } from "vitest";
import {
  draftReferenceKey,
  getDraftHistoryReferences,
  getRememberedWorkspaceReferences,
  rememberWorkspaceReference,
  setDraftHistoryReferences,
} from "./draftReferences";

describe("chat reference drafts", () => {
  it("restores each thread's history references without borrowing from another thread or account", () => {
    const first = draftReferenceKey(1, "main", "one");
    const second = draftReferenceKey(1, "main", "two");
    setDraftHistoryReferences(first, [
      {
        id: "past",
        title: "Original",
        excerpts: [{ role: "user", text: "context" }],
      },
    ]);
    setDraftHistoryReferences(second, [
      { id: "other", title: "Other", excerpts: [] },
    ]);
    expect(getDraftHistoryReferences(first).map(({ title }) => title)).toEqual([
      "Original",
    ]);
    expect(getDraftHistoryReferences(second).map(({ title }) => title)).toEqual(
      ["Other"],
    );
    expect(
      getDraftHistoryReferences(draftReferenceKey(2, "main", "one")),
    ).toEqual([]);
    setDraftHistoryReferences(first, []);
    expect(getDraftHistoryReferences(first)).toEqual([]);
    expect(getDraftHistoryReferences(second)).toHaveLength(1);
  });

  it("keeps selected file paths scoped to their workspace independently of the search index", () => {
    const first = draftReferenceKey(2, "first");
    rememberWorkspaceReference(first, "generated/notes with spaces.txt");
    expect(
      getRememberedWorkspaceReferences(draftReferenceKey(2, "second")),
    ).toEqual([]);
    expect(getRememberedWorkspaceReferences(first)).toEqual([
      "generated/notes with spaces.txt",
    ]);
    expect(
      getRememberedWorkspaceReferences(draftReferenceKey(1, "first")),
    ).toEqual([]);
  });
});
