import { App } from "@octop/ui";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeCapability,
  type KnowledgeDocument,
} from "../../api/modules/knowledgeBases";
import KnowledgeBasesPage from "./index";

const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  i18n: { language: "en" },
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => translation,
}));

vi.mock("../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => null,
}));
vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

const base: KnowledgeBase = {
  id: "kb-1",
  owner_user_id: 1,
  name: "Reference Library",
  description: "",
  default_open: false,
  shared: true,
  icon_name: "",
  embedding_model: "",
  embedding_dim: 0,
  doc_count: 2,
  max_documents: 100,
  created_at: 0,
  updated_at: 0,
};

function entry(path: string, is_dir = false): KnowledgeDocument {
  return {
    id: path,
    kb_id: base.id,
    path,
    filename: path.split("/").at(-1) ?? path,
    is_dir,
    content_type: "text/plain",
    byte_size: is_dir ? 0 : 50,
    content_hash: "",
    status: "ready",
    error_message: "",
    chunk_count: is_dir ? 0 : 2,
    created_at: 0,
    updated_at: 0,
  };
}

async function openCards(documents: KnowledgeDocument[]) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  localStorage.setItem("octop:knowledge-bases-docs-view", "card");
  vi.spyOn(knowledgeBasesApi, "list").mockResolvedValue([base]);
  vi.spyOn(knowledgeBasesApi, "get").mockResolvedValue(base);
  vi.spyOn(knowledgeBasesApi, "getCapability").mockResolvedValue({
    feature_enabled: true,
    usable: true,
  } as KnowledgeCapability);
  vi.spyOn(knowledgeBasesApi, "listDocuments").mockResolvedValue(documents);
  render(
    <MemoryRouter>
      <App>
        <KnowledgeBasesPage />
      </App>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByText(base.name));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("octop:knowledge-bases-docs-view");
});

describe("knowledge base folder cards", () => {
  it("opens a folder from a root with no files", async () => {
    await openCards([entry("Guides", true), entry("Guides/inside.txt")]);

    const folder = await screen.findByRole("button", { name: "Guides" });
    expect(
      screen.queryByText("knowledgeBases.emptyFolderFiles"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("inside.txt")).not.toBeInTheDocument();

    folder.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("inside.txt")).toBeVisible();
  });

  it("shows folders and existing file cards together", async () => {
    await openCards([entry("Guides", true), entry("root.txt")]);

    expect(await screen.findByText("root.txt")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "knowledgeBases.previewDocument" }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Guides" }));
    expect(
      await screen.findByText("knowledgeBases.emptyDocuments"),
    ).toBeVisible();
    expect(screen.queryByText("root.txt")).not.toBeInTheDocument();
  });
});
