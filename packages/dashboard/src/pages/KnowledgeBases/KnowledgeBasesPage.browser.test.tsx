import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { knowledgeQueryKeys } from "@/lib/queryClient";
import { App as AntdApp } from "@octop/ui";
import { MemoryRouter } from "react-router-dom";
import { VirtuosoGridMockContext } from "react-virtuoso";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import en from "../../locales/en.json";
import zh from "../../locales/zh.json";
import { ApiResponseError } from "../../api/responseError";
import type {
  KnowledgeBase,
  KnowledgeCapability,
  KnowledgeDocument,
} from "../../api/modules/knowledgeBases";

const mocks = vi.hoisted(() => ({
  isMobile: false,
  currentUser: {
    id: 1,
    username: "owner",
    display_name: "Owner",
    role: "admin",
    permissions: ["knowledge_bases", "knowledge_settings"],
  } as {
    id: number;
    username: string;
    display_name: string;
    role: string;
    permissions: string[];
  } | null,
  api: {
    getCapability: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    listDocuments: vi.fn(),
    batchDocuments: vi.fn(),
    listDocumentNavigation: vi.fn(),
    uploadDocument: vi.fn(),
    moveDocument: vi.fn(),
    reindex: vi.fn(),
    hitTest: vi.fn(),
    reindexDocument: vi.fn(),
    refetchWebPage: vi.fn(),
    updateTextDocument: vi.fn(),
    getTextDocument: vi.fn(),
    previewDocument: vi.fn(),
    getGraph: vi.fn(),
    getGraphOptions: vi.fn(),
    getEmbeddingOptions: vi.fn(),
    getOcrOptions: vi.fn(),
    getRerankOptions: vi.fn(),
    getOnnxDownloadStatus: vi.fn(),
    installOnnxDeps: vi.fn(),
    getOnnxDepsInstallStatus: vi.fn(),
    deleteDocument: vi.fn(),
    renameDocument: vi.fn(),
    createFolder: vi.fn(),
    createTextDocument: vi.fn(),
    addWebPage: vi.fn(),
    previewWebPage: vi.fn(),
    listDocumentChunks: vi.fn(),
    fetchDocumentFile: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    uploadAvatar: vi.fn(),
    deleteAvatar: vi.fn(),
    setFeature: vi.fn(),
    setAdvancedSettings: vi.fn(),
    downloadOnnx: vi.fn(),
    testOnnx: vi.fn(),
    activateOnnx: vi.fn(),
    buildGraph: vi.fn(),
    deleteGraph: vi.fn(),
    getGraphEntity: vi.fn(),
  },
}));

const stableT = (key: string, opts?: Record<string, unknown>) => {
  if (!opts) return key;
  const suffix = Object.entries(opts)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(",");
  return `${key}(${suffix})`;
};
const stableTranslation = { t: stableT, i18n: { language: "en" } };

vi.mock("react-i18next", () => ({
  useTranslation: () => stableTranslation,
}));

vi.mock("../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => mocks.currentUser,
}));

vi.mock("../../hooks/useIsMobile", () => ({
  useIsMobile: () => mocks.isMobile,
}));

vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

const stableAgentContext = {
  activeAgentId: "a1",
  agents: [{ agent_id: "a1" }],
};

vi.mock("../../components/AgentSelector", () => ({ default: () => null }));

vi.mock("../../context/AgentContext", () => ({
  useAgent: () => stableAgentContext,
}));

vi.mock("../../api/modules/knowledgeBases", async () => {
  const actual = await vi.importActual<
    typeof import("../../api/modules/knowledgeBases")
  >("../../api/modules/knowledgeBases");
  return {
    ...actual,
    knowledgeBasesApi: mocks.api,
  };
});

vi.mock("./KnowledgeGraphModal", () => ({
  default: ({ kbId }: { kbId: string }) => (
    <div data-testid="mock-graph-modal">Graph:{kbId}</div>
  ),
}));

vi.mock("../Agent/Memory/MemoryAtlas", () => ({
  default: ({ onOpen }: { onOpen: (atom: { id: string }) => void }) => (
    <button
      data-testid="mock-memory-atlas"
      onClick={() => onOpen({ id: "atom1" })}
    />
  ),
}));

vi.mock("../Agent/Memory/MemoryTree", () => ({
  AtomDetailDrawer: () => <div data-testid="mock-atom-drawer" />,
}));

vi.mock("../../components/DocumentPreviewCore", () => ({
  default: ({ filename }: { filename: string }) => (
    <div data-testid="mock-rich-preview">{filename}</div>
  ),
}));

vi.mock("../../components/Markdown", () => ({
  default: ({ content }: { content: string }) => (
    <div data-testid="mock-markdown">{content}</div>
  ),
}));

import KnowledgeBasesPage from "./index";

function makeCapability(
  overrides: Partial<KnowledgeCapability> = {},
): KnowledgeCapability {
  return {
    feature_enabled: true,
    backend: "onnx",
    selected_model: "bge-small",
    provider_id: "",
    prerequisites_ok: true,
    usable: true,
    checks: {
      model_selected: true,
      model_downloaded: true,
      deps_available: true,
      provider_ready: true,
    },
    ocr: {
      enabled: false,
      backend: "onnx",
      model: "rapidocr",
      provider_id: "",
      prerequisites_ok: true,
      usable: false,
      checks: { deps_available: true, provider_ready: true },
    },
    graph: {
      enabled: true,
      provider_id: "p1",
      model: "m1",
      ready: true,
      usable: true,
    },
    document_browsing_v2: true,
    chunk_size: 1000,
    chunk_overlap: 0,
    retrieval_k: 5,
    context_char_budget: 4000,
    limits: {
      max_bases_per_owner: 20,
      max_docs_per_kb: 500,
      max_document_bytes: 100 * 1024 * 1024,
    },
    ...overrides,
  };
}

function makeBase(
  overrides: Partial<KnowledgeBase> & { id: string; name: string },
): KnowledgeBase {
  return {
    owner_user_id: 1,
    owner_username: "owner",
    owner_display_name: "Owner",
    description: "Test base",
    default_open: false,
    shared: false,
    icon_name: "book-open",
    embedding_model: "bge-small",
    embedding_dim: 384,
    doc_count: 262,
    max_documents: 500,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

function makeDoc(
  overrides: Partial<KnowledgeDocument> & { id: string },
): KnowledgeDocument {
  const filename = overrides.filename ?? `${overrides.id}.md`;
  return {
    kb_id: "kb-1",
    filename,
    path: overrides.path ?? filename,
    is_dir: false,
    content_type: "text/markdown",
    byte_size: 1024,
    content_hash: "hash",
    status: "ready",
    error_message: "",
    chunk_count: 5,
    chunk_excerpt: "",
    created_at: 1000,
    updated_at: 1000,
    has_original: true,
    ...overrides,
  };
}

function renderPage(initialEntry = "/knowledge-bases", client?: QueryClient) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AntdApp>
        <VirtuosoGridMockContext.Provider
          value={{
            viewportHeight: 800,
            viewportWidth: 1200,
            itemHeight: 200,
            itemWidth: 360,
          }}
        >
          {client ? (
            <QueryClientProvider client={client}>
              <KnowledgeBasesPage />
            </QueryClientProvider>
          ) : (
            <KnowledgeBasesPage />
          )}
        </VirtuosoGridMockContext.Provider>
      </AntdApp>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.isMobile = false;
  mocks.currentUser = {
    id: 1,
    username: "owner",
    display_name: "Owner",
    role: "admin",
    permissions: ["knowledge_bases", "knowledge_settings"],
  };
  mocks.api.getCapability.mockResolvedValue(makeCapability());
  mocks.api.list.mockResolvedValue([
    makeBase({ id: "kb-1", name: "Engineering Docs", doc_count: 262 }),
    makeBase({ id: "kb-2", name: "Archive", doc_count: 10 }),
  ]);
  mocks.api.get.mockImplementation((id: string) =>
    Promise.resolve(
      makeBase({
        id,
        name: id === "kb-1" ? "Engineering Docs" : "Archive",
        doc_count: id === "kb-1" ? 262 : 10,
      }),
    ),
  );
  mocks.api.listDocuments.mockResolvedValue([]);
  mocks.api.batchDocuments.mockResolvedValue([]);
  mocks.api.listDocumentNavigation.mockResolvedValue([]);
  mocks.api.getTextDocument.mockResolvedValue({
    id: "doc-1",
    filename: "doc-1.md",
    content_type: "text/markdown",
    text: "# Hello",
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Knowledge base availability and dependency installation", () => {
  function missingDeps(inContainer = false) {
    return makeCapability({
      intent: { enabled: true },
      prerequisites_ok: false,
      usable: false,
      checks: { ...makeCapability().checks, deps_available: false },
      health: {
        status: "unavailable",
        code: "local_deps_missing",
        detail: "Cannot import fastembed",
        provider_name: "",
        in_container: inContainer,
        full_image_hint: inContainer
          ? " In Docker, use ghcr.io/tencentcloud/octop:1.0.3-full (or :full)."
          : "",
      },
    });
  }

  beforeEach(() => {
    mocks.api.getOnnxDepsInstallStatus.mockResolvedValue({ status: "idle" });
    mocks.api.installOnnxDeps.mockResolvedValue({
      status: "installing",
      stage: "installing",
      detail: "downloading",
      progress: 0.45,
    });
    mocks.api.getEmbeddingOptions.mockResolvedValue({
      onnx: [{ id: "bge-small", downloaded: true }],
      remote: [],
    });
    mocks.api.getOcrOptions.mockResolvedValue({ remote: [] });
    mocks.api.getGraphOptions.mockResolvedValue({ remote: [] });
    mocks.api.getRerankOptions.mockResolvedValue({ providers: [] });
    mocks.api.getOnnxDownloadStatus.mockResolvedValue({ status: "idle" });
  });

  it("shows setup only when the feature is disabled on older servers", async () => {
    mocks.api.getCapability.mockResolvedValue(
      makeCapability({ feature_enabled: false, usable: false }),
    );
    renderPage();
    await screen.findByText("knowledgeBases.enableGuideTitle");
    expect(screen.queryByText("Engineering Docs")).not.toBeInTheDocument();
    expect(
      screen.queryByText("knowledgeBases.health.readOnly"),
    ).not.toBeInTheDocument();
  });

  it("keeps the catalog and documents readable when an upgrade removes fastembed", async () => {
    mocks.api.getCapability.mockResolvedValue(missingDeps(true));
    mocks.api.listDocuments.mockResolvedValue([makeDoc({ id: "manual" })]);
    renderPage();
    const banner = await screen.findByRole("alert");
    expect(
      within(banner).queryByText("knowledgeBases.depsInstall.action"),
    ).not.toBeInTheDocument();
    expect(mocks.api.getOnnxDepsInstallStatus).not.toHaveBeenCalled();
    expect(banner).toHaveTextContent(
      "knowledgeBases.health.docker(image=ghcr.io/tencentcloud/octop:1.0.3-full)",
    );
    expect(
      screen.queryByText("knowledgeBases.enableGuideTitle"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "knowledgeBases.create" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "common.more" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("knowledgeBases.viewTable"));
    for (const name of [
      "common.edit",
      "common.delete",
      "knowledgeBases.addToChat",
    ]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    fireEvent.click(screen.getByText("Engineering Docs"));
    await screen.findByText("manual.md");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "knowledgeBases.health.readOnly",
    );
    for (const key of [
      "upload",
      "createFile",
      "createFolder",
      "editDocument",
      "renameFile",
    ]) {
      expect(
        screen.queryByText(`knowledgeBases.${key}`),
      ).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole("button", { name: "common.more" }),
    ).not.toBeInTheDocument();
  });

  it("names a disabled remote model and provider and offers model settings", async () => {
    mocks.api.getCapability.mockResolvedValue(
      makeCapability({
        backend: "remote",
        selected_model: "Pro/BAAI/bge-m3",
        provider_id: "7",
        prerequisites_ok: false,
        usable: false,
        health: {
          status: "unavailable",
          code: "remote_model_disabled",
          detail: "Model is disabled",
          provider_name: "SiliconFlow",
          in_container: false,
          full_image_hint: "",
        },
      }),
    );
    renderPage();
    await screen.findByText("Engineering Docs");
    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent(
      "knowledgeBases.health.modelDisabled(model=Pro/BAAI/bge-m3,provider=SiliconFlow)",
    );
    expect(
      within(banner).getByRole("button", {
        name: "knowledgeBases.manageModels",
      }),
    ).toBeEnabled();
    expect(
      screen.queryByText("knowledgeBases.enableGuideTitle"),
    ).not.toBeInTheDocument();
  });

  it("refreshes probes when opening settings from a legacy unavailable response", async () => {
    mocks.api.getCapability.mockResolvedValueOnce(
      makeCapability({ prerequisites_ok: false, usable: false }),
    );
    renderPage();
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("knowledgeBases.health.checkSettings");
    fireEvent.click(
      within(banner).getByRole("button", {
        name: "knowledgeBases.settingsTitle",
      }),
    );
    expect(mocks.api.getCapability).toHaveBeenLastCalledWith(undefined, true);
    await screen.findByText("knowledgeBases.checkInstalled");
    expect(
      screen.queryByText("knowledgeBases.health.readOnly"),
    ).not.toBeInTheDocument();
  });

  it("offers an online model as an alternative to downloading weights", async () => {
    mocks.api.getCapability.mockResolvedValue(
      makeCapability({
        usable: false,
        prerequisites_ok: false,
        health: {
          status: "unavailable",
          code: "local_model_not_downloaded",
          detail: "",
          provider_name: "",
          in_container: false,
          full_image_hint: "",
        },
      }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "knowledgeBases.health.download(model=bge-small)",
    );
    expect(en.knowledgeBases.health.download).toContain(
      "or switch to an online embedding model",
    );
    expect(zh.knowledgeBases.health.download).toContain("或切换到在线向量模型");
  });

  it("installs from the banner, keeps polling in the background and restores writes", async () => {
    mocks.api.getCapability.mockResolvedValueOnce(missingDeps());
    renderPage();
    const banner = within(await screen.findByRole("alert"));
    expect(
      banner.getByText("knowledgeBases.settingsTitle"),
    ).toBeInTheDocument();
    mocks.api.getOnnxDepsInstallStatus.mockResolvedValue({
      status: "done",
      progress: 1,
    });
    fireEvent.click(banner.getByText("knowledgeBases.depsInstall.action"));
    await screen.findByText("knowledgeBases.depsInstall.installing");
    expect(
      screen.getByText("knowledgeBases.depsInstall.detail.downloading"),
    ).toBeInTheDocument();
    expect(screen.getByText("45%")).toBeInTheDocument();
    fireEvent.click(screen.getByText("knowledgeBases.depsInstall.background"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(banner.getByText("knowledgeBases.depsInstall.progress"));
    await screen.findByRole("dialog");
    await waitFor(
      () =>
        expect(
          screen.queryByText("knowledgeBases.health.readOnly"),
        ).not.toBeInTheDocument(),
      { timeout: 3000 },
    );
    expect(mocks.api.installOnnxDeps).toHaveBeenCalledTimes(1);
    expect(mocks.api.getCapability).toHaveBeenLastCalledWith(undefined, true);
    expect(mocks.api.getEmbeddingOptions).toHaveBeenCalledWith({
      allOnnx: false,
    });
    expect(
      screen.getByRole("button", { name: "knowledgeBases.create" }),
    ).toBeEnabled();
    expect(
      await screen.findByText("knowledgeBases.depsInstall.success"),
    ).toBeInTheDocument();
  });

  it("starts from the settings runtime row and permits a retry after failure", async () => {
    mocks.api.getCapability.mockResolvedValue(missingDeps());
    mocks.api.installOnnxDeps.mockResolvedValueOnce({
      status: "failed",
      stage: "verifying",
      progress: 0,
      error: "server details",
    });
    renderPage();
    const banner = within(await screen.findByRole("alert"));
    fireEvent.click(banner.getByText("knowledgeBases.settingsTitle"));
    await screen.findByText("knowledgeBases.checkRuntimeMissing");
    fireEvent.click(screen.getByText("knowledgeBases.depsInstall.install"));
    await screen.findByText("knowledgeBases.depsInstall.verifyFailed");
    expect(screen.queryByText("server details")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("knowledgeBases.depsInstall.install"));
    await screen.findByText("knowledgeBases.depsInstall.installing");
    expect(mocks.api.installOnnxDeps).toHaveBeenCalledTimes(2);
  });

  it("reconnects to an existing install without another POST", async () => {
    mocks.api.getCapability.mockResolvedValue(missingDeps());
    mocks.api.getOnnxDepsInstallStatus.mockResolvedValue({
      status: "verifying",
      stage: "verifying",
      progress: 0.9,
    });
    renderPage();
    fireEvent.click(
      await screen.findByText("knowledgeBases.depsInstall.progress"),
    );
    await screen.findByText("knowledgeBases.depsInstall.verifying");
    expect(screen.getByText("90%")).toBeInTheDocument();
    expect(mocks.api.installOnnxDeps).not.toHaveBeenCalled();
  });

  it("does not offer an installation inside container settings", async () => {
    mocks.api.getCapability.mockResolvedValue(missingDeps(true));
    renderPage();
    const banner = within(await screen.findByRole("alert"));
    fireEvent.click(banner.getByText("knowledgeBases.settingsTitle"));
    await screen.findByText("knowledgeBases.checkRuntimeMissing");
    expect(
      screen.queryByText("knowledgeBases.depsInstall.install"),
    ).not.toBeInTheDocument();
    expect(mocks.api.getOnnxDepsInstallStatus).not.toHaveBeenCalled();
  });

  it("resumes an install when settings opens without a missing-dependencies banner", async () => {
    mocks.api.getCapability.mockResolvedValue(
      makeCapability({ checks: missingDeps().checks }),
    );
    mocks.api.getOnnxDepsInstallStatus.mockResolvedValue({
      status: "preparing",
      stage: "preparing",
      progress: 0.1,
    });
    renderPage();
    await screen.findByText("Engineering Docs");
    expect(mocks.api.getOnnxDepsInstallStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("knowledgeBases.settingsTitle"));
    fireEvent.click(
      await screen.findByText("knowledgeBases.depsInstall.progress"),
    );
    await screen.findByText("knowledgeBases.depsInstall.preparing");
    expect(screen.getByText("10%")).toBeInTheDocument();
    expect(mocks.api.installOnnxDeps).not.toHaveBeenCalled();
  });

  it("does not expose installation to users without knowledge settings permission", async () => {
    mocks.currentUser = {
      ...mocks.currentUser!,
      role: "user",
      permissions: ["knowledge_bases"],
    };
    mocks.api.getCapability.mockResolvedValue(missingDeps());
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "knowledgeBases.health.contactAdmin",
    );
    expect(
      screen.queryByText("knowledgeBases.depsInstall.action"),
    ).not.toBeInTheDocument();
    expect(mocks.api.getOnnxDepsInstallStatus).not.toHaveBeenCalled();
  });
});

describe("KnowledgeBasesPage v2 browser regressions", () => {
  it("renders a cached catalog immediately and only revalidates stale queries on return", async () => {
    const client = new QueryClient();
    const first = renderPage(undefined, client);
    await screen.findByText("Engineering Docs");
    first.unmount();
    const second = renderPage(undefined, client);
    expect(screen.getByText("Engineering Docs")).toBeInTheDocument();
    expect(mocks.api.list).toHaveBeenCalledTimes(1);
    expect(mocks.api.getCapability).toHaveBeenCalledTimes(1);
    second.unmount();
    await client.invalidateQueries({ queryKey: knowledgeQueryKeys.bases(1) });
    mocks.api.list.mockResolvedValue([
      makeBase({ id: "kb-1", name: "Updated" }),
    ]);
    renderPage(undefined, client);
    expect(screen.getByText("Engineering Docs")).toBeInTheDocument();
    await screen.findByText("Updated");
    expect(mocks.api.list).toHaveBeenCalledTimes(2);
    expect(mocks.api.getCapability).toHaveBeenCalledTimes(1);
  });

  it("keeps the private-only create form free of sharing and settings controls", async () => {
    mocks.currentUser = {
      ...mocks.currentUser!,
      role: "user",
      permissions: ["knowledge_bases_private"],
    };
    renderPage();
    await screen.findByText("Engineering Docs");
    expect(
      screen.queryByText("knowledgeBases.settingsTitle"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("knowledgeBases.myMemory"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.create" }),
    );
    await screen.findByText("knowledgeBases.privateOnly");
    expect(
      screen.queryByText("resourceVisibility.label"),
    ).not.toBeInTheDocument();
    mocks.api.create.mockResolvedValue(
      makeBase({ id: "new", name: "Personal" }),
    );
    const drawer = within(screen.getByRole("dialog"));
    fireEvent.change(drawer.getByLabelText("knowledgeBases.name"), {
      target: { value: "Personal" },
    });
    fireEvent.click(drawer.getByRole("button", { name: "common.create" }));
    await waitFor(() =>
      expect(mocks.api.create).toHaveBeenCalledWith(
        expect.objectContaining({
          visibility: "owner",
          shared: false,
          group_ids: [],
        }),
      ),
    );
  });

  it("allows private writes and revoking own shares without editing shared bases", async () => {
    mocks.currentUser = {
      ...mocks.currentUser!,
      role: "user",
      permissions: ["knowledge_bases_private"],
    };
    const shared = makeBase({
      id: "shared",
      name: "Shared",
      shared: true,
      visibility: "groups",
    });
    mocks.api.list.mockResolvedValue([
      makeBase({ id: "mine", name: "Mine" }),
      shared,
      makeBase({ id: "other", name: "Other", owner_user_id: 2, shared: true }),
    ]);
    mocks.api.update.mockResolvedValue({
      ...shared,
      shared: false,
      visibility: "owner",
    });
    const client = new QueryClient();
    renderPage(undefined, client);
    fireEvent.click(await screen.findByText("knowledgeBases.viewTable"));
    expect(
      await screen.findAllByRole("button", { name: "common.edit" }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: "common.delete" }),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.makePrivate" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByText("knowledgeBases.makePrivate"));
    await waitFor(() =>
      expect(mocks.api.update).toHaveBeenCalledWith("shared", {
        visibility: "owner",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "common.edit" }),
      ).toHaveLength(2),
    );
    expect(client.getQueryData(knowledgeQueryKeys.bases(1))).toContainEqual(
      expect.objectContaining({
        id: "shared",
        shared: false,
        visibility: "owner",
      }),
    );
  });

  it("retains shared-base management for users with both grants", async () => {
    mocks.currentUser = {
      ...mocks.currentUser!,
      role: "user",
      permissions: ["knowledge_bases_private", "knowledge_bases"],
    };
    mocks.api.list.mockResolvedValue([
      makeBase({ id: "shared", name: "Shared", shared: true }),
    ]);
    renderPage();
    fireEvent.click(await screen.findByText("knowledgeBases.viewTable"));
    await screen.findByRole("button", { name: "common.edit" });
    expect(
      screen.queryByText("knowledgeBases.makePrivate"),
    ).not.toBeInTheDocument();
  });

  it("loads memory and atom detail only on demand", async () => {
    renderPage();
    await screen.findByText("Engineering Docs");
    expect(screen.queryByTestId("mock-memory-atlas")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("knowledgeBases.myMemory"));
    const atlas = await screen.findByTestId("mock-memory-atlas");
    expect(screen.queryByTestId("mock-atom-drawer")).not.toBeInTheDocument();
    fireEvent.click(atlas);
    await screen.findByTestId("mock-atom-drawer");
    fireEvent.click(screen.getByText("knowledgeBases.myBases"));
    await waitFor(() =>
      expect(screen.queryByTestId("mock-memory-atlas")).not.toBeInTheDocument(),
    );
  });

  it("debounces subtree search, pages with both filters and restores the original folder", async () => {
    const root = makeDoc({ id: "root" });
    const matches = Array.from({ length: 40 }, (_, i) =>
      makeDoc({
        id: `match-${i}`,
        path: `notes/match-${i}.md`,
        status: "failed",
      }),
    );
    mocks.api.listDocuments.mockImplementation((_kb, _prefix, options) =>
      Promise.resolve(
        options.q || options.status ? (options.afterId ? [] : matches) : [root],
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByText("Engineering Docs"));
    await screen.findByText("root.md");
    const query = screen.getByLabelText("knowledgeBases.searchDocuments");
    fireEvent.change(query, { target: { value: "n" } });
    fireEvent.change(query, { target: { value: "notes" } });
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(1);
    await screen.findByText("notes/match-0.md");
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("root.md")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("combobox", { name: "knowledgeBases.status" }),
    );
    fireEvent.click(
      await screen.findByRole("option", {
        name: "knowledgeBases.statuses.failed",
      }),
    );
    await screen.findByText("notes/match-0.md");
    fireEvent.click(
      await screen.findByRole("button", { name: "knowledgeBases.loadMore" }),
    );
    await waitFor(() =>
      expect(mocks.api.listDocuments).toHaveBeenLastCalledWith(
        "kb-1",
        "",
        expect.objectContaining({
          q: "notes",
          status: "failed",
          afterId: "match-39",
          limit: 40,
          includeExcerpt: false,
        }),
      ),
    );
    fireEvent.change(query, { target: { value: "" } });
    await waitFor(() =>
      expect(mocks.api.listDocuments).toHaveBeenLastCalledWith(
        "kb-1",
        "",
        expect.objectContaining({
          q: undefined,
          status: "failed",
          afterId: undefined,
        }),
      ),
    );
    fireEvent.click(
      screen.getByRole("combobox", { name: "knowledgeBases.status" }),
    );
    fireEvent.click(
      await screen.findByRole("option", { name: "knowledgeBases.allStatuses" }),
    );
    await screen.findByText("root.md");
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(5);
  });

  it("discards a late filtered page after clearing the query", async () => {
    let resolve!: (docs: KnowledgeDocument[]) => void;
    const pending = new Promise<KnowledgeDocument[]>((done) => {
      resolve = done;
    });
    mocks.api.listDocuments
      .mockResolvedValueOnce([makeDoc({ id: "root" })])
      .mockReturnValueOnce(pending);
    renderPage();
    fireEvent.click(await screen.findByText("Engineering Docs"));
    await screen.findByText("root.md");
    const input = screen.getByLabelText("knowledgeBases.searchDocuments");
    fireEvent.change(input, { target: { value: "late" } });
    await waitFor(() =>
      expect(mocks.api.listDocuments).toHaveBeenCalledTimes(2),
    );
    const signal = mocks.api.listDocuments.mock.calls[1][2].signal;
    fireEvent.change(input, { target: { value: "" } });
    await screen.findByText("root.md");
    expect(signal.aborted).toBe(true);
    await act(async () => resolve([makeDoc({ id: "late" })]));
    expect(screen.queryByText("late.md")).not.toBeInTheDocument();
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(2);
  });

  it("recalibrates a status filter and cached directory when a file finishes indexing", async () => {
    const indexing = makeDoc({ id: "processing", status: "processing" });
    mocks.api.listDocuments
      .mockResolvedValueOnce([indexing])
      .mockResolvedValueOnce([indexing])
      .mockResolvedValue([]);
    mocks.api.batchDocuments.mockImplementation((_, body) =>
      Promise.resolve(
        body.view === "status"
          ? [{ ...indexing, status: "ready", updated_at: 1001 }]
          : [],
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByText("Engineering Docs"));
    await screen.findByText("processing.md");
    fireEvent.click(
      screen.getByRole("combobox", { name: "knowledgeBases.status" }),
    );
    const option = await screen.findByRole("option", {
      name: "knowledgeBases.statuses.processing",
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      fireEvent.click(option);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });
    expect(
      screen.getByText("knowledgeBases.noMatchingDocuments"),
    ).toBeInTheDocument();
    expect(mocks.api.listDocuments).toHaveBeenLastCalledWith(
      "kb-1",
      "",
      expect.objectContaining({ status: "processing", afterId: undefined }),
    );
    vi.useRealTimers();
    fireEvent.click(
      screen.getByRole("combobox", { name: "knowledgeBases.status" }),
    );
    fireEvent.click(
      await screen.findByRole("option", { name: "knowledgeBases.allStatuses" }),
    );
    await screen.findByText("knowledgeBases.statusesShort.ready");
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(3);
  });

  it("filters legacy documents in the selected subtree and resets both filters on leaving", async () => {
    mocks.isMobile = true;
    mocks.api.getCapability.mockResolvedValue(
      makeCapability({ document_browsing_v2: false }),
    );
    mocks.api.listDocuments.mockResolvedValue([
      makeDoc({ id: "dir", filename: "notes", is_dir: true }),
      makeDoc({ id: "ready", path: "notes/sub/ready.md" }),
      makeDoc({ id: "failed", path: "notes/sub/failed.md", status: "failed" }),
      makeDoc({ id: "other", path: "notes2/sub/other.md", status: "failed" }),
    ]);
    renderPage();
    fireEvent.click(await screen.findByText("Engineering Docs"));
    fireEvent.click(await screen.findByRole("button", { name: "notes" }));
    fireEvent.change(screen.getByLabelText("knowledgeBases.searchDocuments"), {
      target: { value: "SUB/" },
    });
    await screen.findByText("notes/sub/ready.md");
    fireEvent.click(
      screen.getByRole("combobox", { name: "knowledgeBases.status" }),
    );
    fireEvent.click(
      await screen.findByRole("option", {
        name: "knowledgeBases.statuses.failed",
      }),
    );
    await screen.findByText("notes/sub/failed.md");
    expect(screen.queryByText("notes/sub/ready.md")).not.toBeInTheDocument();
    expect(screen.queryByText("notes2/sub/other.md")).not.toBeInTheDocument();
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.backToList" }),
    );
    fireEvent.click(await screen.findByText("Engineering Docs"));
    expect(screen.getByLabelText("knowledgeBases.searchDocuments")).toHaveValue(
      "",
    );
    expect(screen.getByText("knowledgeBases.allStatuses")).toBeInTheDocument();
  });

  it("opens detail and root page 1 in parallel, renders before get() finishes, uses doc_count, and skips list on graph view", async () => {
    let resolveDetail!: (base: KnowledgeBase) => void;
    mocks.api.get.mockImplementation(
      () =>
        new Promise<KnowledgeBase>((resolve) => {
          resolveDetail = resolve;
        }),
    );
    const firstPage = Array.from({ length: 40 }, (_, i) =>
      makeDoc({
        id: `doc-${String(i + 1).padStart(3, "0")}`,
        filename: `doc-${String(i + 1).padStart(3, "0")}.md`,
        path: `doc-${String(i + 1).padStart(3, "0")}.md`,
      }),
    );
    mocks.api.listDocuments.mockResolvedValue(firstPage);
    mocks.api.batchDocuments.mockResolvedValue(
      firstPage.slice(0, 20).map((d) => ({
        id: d.id,
        updated_at: d.updated_at,
        chunk_excerpt: `Excerpt for ${d.id}`,
      })),
    );

    renderPage();
    await screen.findByText("Engineering Docs");

    // Click Graph button on card -> must NOT call listDocuments!
    const graphButtons = screen.getAllByRole("button", {
      name: "knowledgeBases.graphView",
    });
    fireEvent.click(graphButtons[0]);
    await screen.findByTestId("mock-graph-modal");
    expect(mocks.api.listDocuments).not.toHaveBeenCalled();

    // Go back and open kb-1 in docs mode
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.backToList" }),
    );
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));

    // Page 1 renders immediately even while get() is still pending!
    await screen.findByText("doc-001.md");
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(1);
    expect(mocks.api.listDocuments).toHaveBeenCalledWith(
      "kb-1",
      "",
      expect.objectContaining({
        limit: 40,
        kind: "all",
        includeExcerpt: false,
      }),
    );
    // Uses doc_count=262 (NOT 40!)
    expect(
      screen.getByText("knowledgeBases.documentLimit(count=262,max=500)"),
    ).toBeInTheDocument();

    // Visible cards receive batched excerpts (<= 20 per call)
    await waitFor(() => {
      expect(mocks.api.batchDocuments).toHaveBeenCalledWith(
        "kb-1",
        expect.objectContaining({ view: "excerpt" }),
        expect.anything(),
      );
    });
    for (const call of mocks.api.batchDocuments.mock.calls) {
      expect(call[1].ids.length).toBeLessThanOrEqual(20);
    }

    // Complete get() cleanly
    await act(async () => {
      resolveDetail(
        makeBase({ id: "kb-1", name: "Engineering Docs", doc_count: 262 }),
      );
    });
  });

  it("lets mobile / collapsed-sidebar users enter a pure-folder root via folder cards and never requests excerpts for folders or table view", async () => {
    mocks.isMobile = true;
    const rootFolders = [
      makeDoc({
        id: "dir-1",
        filename: "Handbook",
        path: "Handbook",
        is_dir: true,
      }),
    ];
    const subFiles = [
      makeDoc({
        id: "f-1",
        filename: "intro.md",
        path: "Handbook/intro.md",
        is_dir: false,
      }),
    ];
    mocks.api.listDocuments.mockImplementation((_kb: string, prefix?: string) =>
      Promise.resolve(prefix === "" ? rootFolders : subFiles),
    );
    mocks.api.batchDocuments.mockResolvedValue([
      { id: "f-1", updated_at: 1000, chunk_excerpt: "Welcome text" },
    ]);

    const firstRender = renderPage();
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));

    await screen.findByText("Handbook");
    // v2 folder card uses aligned four-section layout without fabricating 0-file summaries
    expect(
      screen.getByText("knowledgeBases.folderCardHint"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.clickToOpenFolder"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("knowledgeBases.folderEmptyExcerpt"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("knowledgeBases.folderFileCount(count=0)"),
    ).not.toBeInTheDocument();
    // Pure folder root must NOT call batchDocuments(excerpt)
    await new Promise((r) => setTimeout(r, 60));
    expect(mocks.api.batchDocuments).not.toHaveBeenCalled();

    // Clicking the folder card's action menu button must NOT open the folder
    const moreBtn = screen.getByRole("button", { name: "common.more" });
    fireEvent.click(moreBtn);
    expect(mocks.api.listDocuments).not.toHaveBeenCalledWith(
      "kb-1",
      "Handbook",
      expect.anything(),
    );

    // Clicking the folder card enters Handbook
    const folderCard = screen.getByRole("button", { name: "Handbook" });
    fireEvent.click(folderCard);
    await screen.findByText("intro.md");
    expect(mocks.api.listDocuments).toHaveBeenCalledWith(
      "kb-1",
      "Handbook",
      expect.objectContaining({
        limit: 40,
        kind: "all",
        includeExcerpt: false,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Welcome text")).toBeInTheDocument();
    });
    firstRender.unmount();

    // Table view never requests excerpts (even for ready files!)
    mocks.api.batchDocuments.mockClear();
    mocks.api.listDocuments.mockResolvedValue(subFiles);
    localStorage.setItem("octop:knowledge-bases-docs-view", "table");
    mocks.isMobile = false;
    const tableRender = renderPage();
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));
    await screen.findByText("intro.md");
    await new Promise((r) => setTimeout(r, 60));
    expect(
      mocks.api.batchDocuments.mock.calls.filter(
        ([, body]) => body.view === "excerpt",
      ),
    ).toHaveLength(0);
    tableRender.unmount();
  });

  it("loads the next document page when the table scrolls near the bottom", async () => {
    localStorage.setItem("octop:knowledge-bases-docs-view", "table");
    mocks.api.listDocuments
      .mockResolvedValueOnce(
        Array.from({ length: 40 }, (_, i) => makeDoc({ id: `doc-${i}` })),
      )
      .mockResolvedValueOnce([makeDoc({ id: "last" })]);

    renderPage();
    fireEvent.click(await screen.findByText("Engineering Docs"));
    await screen.findByText("doc-0.md");
    const viewport = screen.getByRole("table").parentElement!;
    Object.defineProperties(viewport, {
      clientHeight: { value: 400 },
      scrollHeight: { value: 1640 },
    });
    fireEvent.scroll(viewport, { target: { scrollTop: 500 } });
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(1);
    fireEvent.scroll(viewport, { target: { scrollTop: 1200 } });
    await screen.findByText("last.md");
    expect(mocks.api.listDocuments).toHaveBeenLastCalledWith(
      "kb-1",
      "",
      expect.objectContaining({ afterId: "doc-39", limit: 40 }),
    );
  });

  it("recovers once on 409 cursor invalidation and never falls back to full list on 403 or capability failure", async () => {
    const page1 = Array.from({ length: 40 }, (_, i) =>
      makeDoc({
        id: `doc-${i + 1}`,
        filename: `doc-${i + 1}.md`,
        path: `doc-${i + 1}.md`,
      }),
    );
    let pageCalls = 0;
    mocks.api.listDocuments.mockImplementation(
      (_kb: string, _prefix?: string, opts?: { afterId?: string }) => {
        pageCalls += 1;
        if (opts?.afterId) {
          return Promise.reject(
            new ApiResponseError(
              409,
              { code: "INVALID_CURSOR", message: "cursor expired" },
              null,
            ),
          );
        }
        return Promise.resolve(page1);
      },
    );

    renderPage();
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));
    await screen.findByText("doc-1.md");
    expect(pageCalls).toBe(1);

    // Trigger Load more -> 409 -> refreshes page 1 exactly once (no loop!)
    const loadMoreBtn = await screen.findByRole("button", {
      name: "knowledgeBases.loadMore",
    });
    fireEvent.click(loadMoreBtn);
    await waitFor(() => {
      expect(pageCalls).toBe(3); // initial + failed cursor + single page-1 retry
    });
    // Never called unprefixed full list
    for (const call of mocks.api.listDocuments.mock.calls) {
      expect(call[1]).toBe("");
    }
  });

  it("never falls back to full-base listing when capability fails (5xx)", async () => {
    mocks.api.getCapability.mockRejectedValue(
      new ApiResponseError(503, { message: "unavailable" }, null),
    );
    renderPage();
    await waitFor(() => {
      expect(mocks.api.getCapability).toHaveBeenCalledTimes(1);
    });
    expect(mocks.api.listDocuments).not.toHaveBeenCalled();
  });

  it("polls visible processing documents every 2.5s via status view without overlap, stops on terminal state, and calibrates on visibility resume", async () => {
    const processingDoc = makeDoc({
      id: "doc-proc",
      filename: "processing.md",
      path: "processing.md",
      status: "processing",
      chunk_count: 0,
      updated_at: 1000,
    });
    mocks.api.listDocuments.mockResolvedValue([processingDoc]);

    let statusCalls = 0;
    mocks.api.batchDocuments.mockImplementation(
      (_kb: string, body: { ids: string[]; view: string }) => {
        if (body.view === "status") {
          statusCalls += 1;
          if (statusCalls === 1) {
            return Promise.resolve([
              {
                id: "doc-proc",
                status: "processing",
                chunk_count: 0,
                error_message: "",
                updated_at: 1001,
              },
            ]);
          }
          return Promise.resolve([
            {
              id: "doc-proc",
              status: "ready",
              chunk_count: 8,
              error_message: "",
              updated_at: 1002,
            },
          ]);
        }
        if (body.view === "excerpt") {
          return Promise.resolve([
            {
              id: "doc-proc",
              updated_at: 1002,
              chunk_excerpt: "Newly ready excerpt",
            },
          ]);
        }
        return Promise.resolve([]);
      },
    );

    renderPage();
    await screen.findByText("Engineering Docs");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      fireEvent.click(screen.getByText("Engineering Docs"));
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText("processing.md")).toBeInTheDocument();

    const initialListCalls = mocks.api.listDocuments.mock.calls.length;
    const initialGetCalls = mocks.api.get.mock.calls.length;

    // First status poll fires after 2.5s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(statusCalls).toBe(1);

    // Second status poll fires 2.5s after completion -> transitions to ready
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(statusCalls).toBe(2);

    // No extra listDocuments or get() during polling!
    expect(mocks.api.listDocuments).toHaveBeenCalledTimes(initialListCalls);
    expect(mocks.api.get).toHaveBeenCalledTimes(initialGetCalls);

    // Once ready, polling stops (advance 6s -> still 2 status calls) and excerpt is fetched
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(statusCalls).toBe(2);
    expect(screen.getByText("Newly ready excerpt")).toBeInTheDocument();
  });

  it("applies 5/10/20s status poll backoff on failure and stops immediately on 403", async () => {
    const processingDoc = makeDoc({
      id: "doc-backoff",
      filename: "backoff.md",
      path: "backoff.md",
      status: "processing",
      chunk_count: 0,
      updated_at: 1000,
    });
    mocks.api.listDocuments.mockResolvedValue([processingDoc]);

    let statusCalls = 0;
    mocks.api.batchDocuments.mockImplementation(
      (_kb: string, body: { ids: string[]; view: string }) => {
        if (body.view === "status") {
          statusCalls += 1;
          if (statusCalls <= 2) {
            return Promise.reject(
              new ApiResponseError(500, { message: "temp error" }, null),
            );
          }
          return Promise.reject(
            new ApiResponseError(
              403,
              { code: "FORBIDDEN", message: "denied" },
              null,
            ),
          );
        }
        return Promise.resolve([]);
      },
    );

    renderPage();
    await screen.findByText("Engineering Docs");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      fireEvent.click(screen.getByText("Engineering Docs"));
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText("backoff.md")).toBeInTheDocument();

    // Tick 1 at 2.5s -> fails (500) -> next retry backed off to 5s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(statusCalls).toBe(1);

    // At +3s (still inside 5s backoff) -> no retry yet
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(statusCalls).toBe(1);

    // At +2.1s (5.1s total) -> Tick 2 fires -> fails (500) -> backed off to 10s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(statusCalls).toBe(2);

    // At +10.1s -> Tick 3 fires -> 403 -> clears cache and stops permanently!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10100);
    });
    expect(statusCalls).toBe(3);

    // Advance 30s -> still 3 calls (stopped on 403)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(statusCalls).toBe(3);
  });

  it("pauses polling when document is hidden and calibrates immediately when visible again", async () => {
    const processingDoc = makeDoc({
      id: "doc-vis",
      filename: "vis.md",
      path: "vis.md",
      status: "processing",
      chunk_count: 0,
      updated_at: 1000,
    });
    mocks.api.listDocuments.mockResolvedValue([processingDoc]);

    let statusCalls = 0;
    mocks.api.batchDocuments.mockImplementation(
      (_kb: string, body: { ids: string[]; view: string }) => {
        if (body.view === "status") {
          statusCalls += 1;
          return Promise.resolve([
            {
              id: "doc-vis",
              status: "processing",
              chunk_count: 0,
              error_message: "",
              updated_at: 1000 + statusCalls,
            },
          ]);
        }
        return Promise.resolve([]);
      },
    );

    renderPage();
    await screen.findByText("Engineering Docs");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      fireEvent.click(screen.getByText("Engineering Docs"));
      await vi.advanceTimersByTimeAsync(100);
    });

    // Hide tab -> no polling should happen even after 10s
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(statusCalls).toBe(0);

    // Show tab -> immediate calibration poll fires!
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(statusCalls).toBe(1);
  });

  it("uploads 20 files using returned rows directly and calibrates folder & count only once at batch end", async () => {
    mocks.api.listDocuments.mockResolvedValue([]);
    let uploadedSeq = 0;
    mocks.api.uploadDocument.mockImplementation(
      (kbId: string, file: File, relPath?: string) => {
        uploadedSeq += 1;
        return Promise.resolve(
          makeDoc({
            id: `up-${uploadedSeq}`,
            kb_id: kbId,
            filename: file.name,
            path: relPath ?? file.name,
            status: "pending",
            chunk_count: 0,
            updated_at: 2000 + uploadedSeq,
          }),
        );
      },
    );

    renderPage();
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));
    await waitFor(() => {
      expect(mocks.api.listDocuments).toHaveBeenCalledTimes(1);
    });

    mocks.api.listDocuments.mockClear();
    mocks.api.get.mockClear();
    mocks.api.list.mockClear();

    const files = Array.from(
      { length: 20 },
      (_, i) =>
        new File([`content ${i}`], `batch-${i + 1}.md`, {
          type: "text/markdown",
        }),
    );
    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    fireEvent.change(fileInput!, { target: { files } });

    await waitFor(
      () => {
        expect(mocks.api.uploadDocument).toHaveBeenCalledTimes(20);
      },
      { timeout: 5000 },
    );

    // Single calibration at batch end: 1 listDocuments + 1 get + 1 list!
    await waitFor(() => {
      expect(mocks.api.listDocuments).toHaveBeenCalledTimes(1);
      expect(mocks.api.get).toHaveBeenCalledTimes(1);
      expect(mocks.api.list).toHaveBeenCalledTimes(1);
    });
  });

  it("resolves deep links via metadata batch for off-first-page docs and loads post-preview navigation non-blockingly", async () => {
    const deepDoc = makeDoc({
      id: "doc-200",
      filename: "deep-target.md",
      path: "guides/deep-target.md",
    });
    const nextDoc = makeDoc({
      id: "doc-201",
      filename: "next-target.md",
      path: "guides/next-target.md",
    });
    mocks.api.listDocuments.mockResolvedValue([]);
    mocks.api.batchDocuments.mockImplementation(
      (_kb: string, body: { ids: string[]; view: string }) => {
        if (body.view === "metadata" && body.ids.includes("doc-200")) {
          return Promise.resolve([deepDoc]);
        }
        if (body.view === "metadata" && body.ids.includes("doc-201")) {
          return Promise.resolve([nextDoc]);
        }
        return Promise.resolve([]);
      },
    );
    mocks.api.listDocumentNavigation.mockResolvedValue([
      {
        id: "doc-199",
        path: "guides/a.md",
        filename: "a.md",
        content_type: "text/markdown",
      },
      {
        id: "doc-200",
        path: "guides/deep-target.md",
        filename: "deep-target.md",
        content_type: "text/markdown",
      },
      {
        id: "doc-201",
        path: "guides/next-target.md",
        filename: "next-target.md",
        content_type: "text/markdown",
      },
    ]);
    mocks.api.getTextDocument.mockImplementation((_kb: string, docId: string) =>
      Promise.resolve({
        id: docId,
        filename: docId === "doc-200" ? "deep-target.md" : "next-target.md",
        content_type: "text/markdown",
        text: `# Body of ${docId}`,
      }),
    );

    renderPage("/knowledge-bases?kb=kb-1&doc=doc-200");

    // Preview opens via metadata batch without ever calling full-base listDocuments
    await screen.findByText("# Body of doc-200");
    expect(mocks.api.batchDocuments).toHaveBeenCalledWith("kb-1", {
      ids: ["doc-200"],
      view: "metadata",
    });
    for (const call of mocks.api.listDocuments.mock.calls) {
      expect(call[1]).not.toBeUndefined();
    }

    // Navigation shows full-base order & total: 2 / 3
    await screen.findByText("2 / 3");
    expect(mocks.api.listDocumentNavigation).toHaveBeenCalledTimes(1);

    // Clicking Next fetches doc-201 via metadata batch and previews it
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.previewNext" }),
    );
    await screen.findByText("# Body of doc-201");
    await screen.findByText("3 / 3");
  });

  it("keeps preview open when post-preview navigation fails", async () => {
    const deepDoc = makeDoc({
      id: "doc-200",
      filename: "deep-target.md",
      path: "deep-target.md",
    });
    mocks.api.batchDocuments.mockResolvedValue([deepDoc]);
    mocks.api.listDocumentNavigation.mockRejectedValue(
      new ApiResponseError(500, { message: "nav failed" }, null),
    );
    mocks.api.getTextDocument.mockResolvedValue({
      id: "doc-200",
      filename: "deep-target.md",
      content_type: "text/markdown",
      text: "# Still readable",
    });

    renderPage("/knowledge-bases?kb=kb-1&doc=doc-200");
    await screen.findByText("# Still readable");
    await waitFor(() => {
      expect(mocks.api.listDocumentNavigation).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText("# Still readable")).toBeInTheDocument();
  });

  it("stays compatible with legacy servers that omit document_browsing_v2", async () => {
    mocks.api.getCapability.mockResolvedValue(
      makeCapability({ document_browsing_v2: undefined }),
    );
    const legacyDocs = [
      makeDoc({ id: "d1", filename: "notes", path: "notes", is_dir: true }),
      makeDoc({
        id: "d1-sub",
        filename: "sub",
        path: "notes/sub",
        is_dir: true,
      }),
      makeDoc({
        id: "d1-f1",
        filename: "a.md",
        path: "notes/a.md",
        chunk_excerpt: "Note A",
      }),
      makeDoc({
        id: "d1-f2",
        filename: "b.md",
        path: "notes/sub/b.md",
        chunk_excerpt: "Note B",
      }),
      makeDoc({
        id: "f1",
        filename: "readme.md",
        path: "readme.md",
        chunk_excerpt: "Legacy excerpt",
      }),
    ];
    mocks.api.listDocuments.mockResolvedValue(legacyDocs);

    renderPage();
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));

    await screen.findByText("readme.md");
    expect(screen.getByText("Legacy excerpt")).toBeInTheDocument();
    // Legacy mode preserves #3669 recursive folder summary stats & filename preview
    expect(
      screen.getByText("knowledgeBases.folderFileCount(count=2)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.folderSubfolderCount(count=1)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.folderPreviewItems(items=a.md, b.md)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("knowledgeBases.clickToOpenFolder"),
    ).toBeInTheDocument();
    // Legacy mode calls unprefixed listDocuments and never calls batch/navigation
    expect(mocks.api.listDocuments).toHaveBeenCalledWith(
      "kb-1",
      undefined,
      expect.anything(),
    );
    expect(mocks.api.batchDocuments).not.toHaveBeenCalled();
    expect(mocks.api.listDocumentNavigation).not.toHaveBeenCalled();
  });

  it("switches into the Hit test view and runs diagnostic queries", async () => {
    mocks.api.listDocuments.mockResolvedValue([]);
    mocks.api.hitTest.mockResolvedValue({
      kb_id: "kb-1",
      query: "ERR-42",
      effective_config: {
        retrieval_mode: "hybrid",
        retrieval_k: 8,
        context_char_budget: 6000,
        score_threshold: 0,
        rerank_enabled: false,
        rerank_score_threshold: 0,
        rerank_candidate_k: null,
        graph_enabled: false,
        graph_max_facts: 8,
      },
      timings_ms: {
        embed_ms: 4,
        search_ms: 3,
        graph_ms: 0,
        rerank_ms: 0,
        total_ms: 7,
      },
      hits: [
        {
          kb_id: "kb-1",
          kb_name: "Engineering Docs",
          doc_id: "doc-9",
          filename: "guide.md",
          chunk_id: "c-9",
          ordinal: 0,
          text: "ERR-42 recovery guide",
          source: "keyword",
          vector_score: null,
          keyword_score: 0.95,
          rerank_score: null,
          status: "kept",
        },
      ],
      facts: [],
      formatted_context_chars: 21,
    });

    renderPage();
    await screen.findByText("Engineering Docs");
    fireEvent.click(screen.getByText("Engineering Docs"));

    const hitTestTab = await screen.findByRole("radio", {
      name: "knowledgeBases.hitTestView",
    });
    fireEvent.click(hitTestTab);

    const queryBox = await screen.findByLabelText(
      "knowledgeBases.hitTestQueryLabel",
    );
    fireEvent.change(queryBox, { target: { value: "ERR-42" } });
    fireEvent.click(
      screen.getByRole("button", { name: "knowledgeBases.hitTestRun" }),
    );

    expect(await screen.findByText("guide.md")).toBeInTheDocument();
    expect(screen.getByText("ERR-42 recovery guide")).toBeInTheDocument();
  });
});
