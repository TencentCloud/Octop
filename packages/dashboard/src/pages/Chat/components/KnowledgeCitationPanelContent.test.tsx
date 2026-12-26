import { useState, type ReactNode } from "react";
import { App } from "@octop/ui";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OctopUser } from "../../../api/modules/auth";
import type { KnowledgeDocument } from "../../../api/modules/knowledgeBases";
import { ApiResponseError } from "../../../api/responseError";
import { CurrentUserProvider } from "../../../hooks/useCurrentUser";
import type { KnowledgeCitation } from "../../../utils/parseKnowledgeCitations";

const {
  navigateMock,
  saveBlobAsFileMock,
  knowledgeCitationHrefSpy,
  requestMock,
  getAuthTokenMock,
  getCapabilityMock,
  listDocumentsMock,
  getTextDocumentMock,
  previewDocumentMock,
  fetchDocumentFileMock,
  messageErrorMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  saveBlobAsFileMock: vi.fn().mockResolvedValue(undefined),
  knowledgeCitationHrefSpy: vi.fn((citation: KnowledgeCitation) => {
    const params = new URLSearchParams();
    if (citation.kbId) params.set("kb", citation.kbId);
    if (citation.docId) params.set("doc", citation.docId);
    const qs = params.toString();
    return qs ? `/knowledge-bases?${qs}` : "/knowledge-bases";
  }),
  requestMock: vi.fn(),
  getAuthTokenMock: vi.fn(() => "token-user-1"),
  getCapabilityMock: vi.fn(),
  listDocumentsMock: vi.fn(),
  getTextDocumentMock: vi.fn(),
  previewDocumentMock: vi.fn(),
  fetchDocumentFileMock: vi.fn(),
  messageErrorMock: vi.fn(),
}));

const tMock = (key: string, fallback?: string) =>
  typeof fallback === "string" ? fallback : key;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: tMock,
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("../../../utils/saveBlobAsFile", () => ({
  saveBlobAsFile: (...args: unknown[]) => saveBlobAsFileMock(...args),
}));

vi.mock("../../../utils/knowledgeCitationDisplay", () => ({
  knowledgeCitationHref: (citation: KnowledgeCitation) =>
    knowledgeCitationHrefSpy(citation),
}));

vi.mock("../../../api/config", () => ({
  getApiUrl: (path: string) => `https://octop.local/api${path}`,
}));

vi.mock("../../../api/request", () => ({
  request: (...args: unknown[]) => requestMock(...args),
  getAuthToken: () => getAuthTokenMock(),
  bridgeAgentHeaders: (agentId?: string | null) => {
    const id = (agentId ?? "").trim();
    return id ? { "X-Octop-Agent-Id": id } : undefined;
  },
}));

vi.mock("../../../api/modules/knowledgeBases", () => ({
  knowledgeBasesApi: {
    getCapability: (...args: unknown[]) => getCapabilityMock(...args),
    listDocuments: (...args: unknown[]) => listDocumentsMock(...args),
    getTextDocument: (...args: unknown[]) => getTextDocumentMock(...args),
    previewDocument: (...args: unknown[]) => previewDocumentMock(...args),
    fetchDocumentFile: (...args: unknown[]) => fetchDocumentFileMock(...args),
  },
}));

vi.mock("../../../components/Markdown", () => ({
  default: ({ content }: { content: string }) => (
    <div data-testid="markdown-preview">{content}</div>
  ),
}));

vi.mock("../../../components/DocumentPreviewLoading", () => ({
  default: ({ phase }: { phase: string }) => (
    <div data-testid="preview-loading">{phase}</div>
  ),
}));

vi.mock("../../../components/DocumentPreviewCore", async () => {
  const React = await import("react");
  function MockDocumentPreviewCore({
    kind,
    filename,
    fetchBlob,
    onDownload,
  }: {
    kind: string;
    filename: string;
    fetchBlob: (
      onProgress?: (loaded: number, total: number) => void,
      signal?: AbortSignal,
    ) => Promise<Blob>;
    onDownload?: () => void;
  }) {
    const [status, setStatus] = React.useState("loading");
    React.useEffect(() => {
      const controller = new AbortController();
      setStatus("loading");
      void fetchBlob(undefined, controller.signal)
        .then(() => {
          if (!controller.signal.aborted) setStatus("ready");
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) {
            setStatus(
              `error:${err instanceof Error ? err.message : String(err)}`,
            );
          }
        });
      return () => controller.abort();
    }, [fetchBlob]);
    return (
      <div
        data-testid="rich-preview"
        data-kind={kind}
        data-filename={filename}
        data-status={status}
        data-has-download={String(Boolean(onDownload))}
      >
        {filename}
      </div>
    );
  }
  return { default: MockDocumentPreviewCore };
});

import KnowledgeCitationPanelContent from "./KnowledgeCitationPanelContent";
import { resetCitationDocumentResolverCache } from "../utils/resolveKnowledgeCitationDocument";

function makeDoc(
  overrides: Partial<KnowledgeDocument> = {},
): KnowledgeDocument {
  return {
    id: "doc-1",
    kb_id: "kb-1",
    path: "guides/doc-1.md",
    filename: "doc-1.md",
    is_dir: false,
    content_type: "text/markdown",
    byte_size: 256,
    content_hash: "h1",
    status: "ready",
    error_message: "",
    chunk_count: 2,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_100,
    has_original: true,
    ...overrides,
  };
}

function makeUser(id: number, username: string): OctopUser {
  return {
    id,
    username,
    display_name: username,
    role: "user",
    permissions: [],
    created_at: 1_700_000_000,
  } as unknown as OctopUser;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const DEFAULT_USER = makeUser(1, "alice");
const NOOP_SET_USER = vi.fn();

function Harness({
  citation,
  user = DEFAULT_USER,
}: {
  citation: KnowledgeCitation;
  user?: OctopUser | null;
}) {
  const [actions, setActions] = useState<ReactNode>(null);
  return (
    <CurrentUserProvider user={user} setUser={NOOP_SET_USER}>
      <div data-testid="dock-actions">{actions}</div>
      <KnowledgeCitationPanelContent
        citation={citation}
        onActionsChange={setActions}
      />
    </CurrentUserProvider>
  );
}

describe("KnowledgeCitationPanelContent", () => {
  beforeEach(() => {
    resetCitationDocumentResolverCache();
    navigateMock.mockReset();
    saveBlobAsFileMock.mockClear();
    knowledgeCitationHrefSpy.mockClear();
    requestMock.mockReset();
    getAuthTokenMock.mockReset();
    getAuthTokenMock.mockReturnValue("token-user-1");
    getCapabilityMock.mockReset();
    listDocumentsMock.mockReset();
    getTextDocumentMock.mockReset();
    previewDocumentMock.mockReset();
    fetchDocumentFileMock.mockReset();
    messageErrorMock.mockReset();
    vi.spyOn(App, "useApp").mockReturnValue({
      message: { error: messageErrorMock } as unknown as ReturnType<
        typeof App.useApp
      >["message"],
      notification: {} as ReturnType<typeof App.useApp>["notification"],
      modal: {} as ReturnType<typeof App.useApp>["modal"],
    });
  });

  it("renders markdown for a deep non-first-page target in a 262-doc mock KB with zero full-list requests, downloads, and navigates with resolved path", async () => {
    const deepDoc = makeDoc({
      id: "doc-247",
      kb_id: "kb-262",
      path: "dept-09/sub-19/deep-note.md",
      filename: "deep-note.md",
      has_original: true,
    });
    const dataset: KnowledgeDocument[] = Array.from({ length: 262 }, (_, i) =>
      i === 247
        ? deepDoc
        : makeDoc({
            id: `doc-${String(i).padStart(3, "0")}`,
            kb_id: "kb-262",
            path: `dept-00/file-${i}.md`,
            filename: `file-${i}.md`,
          }),
    );

    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/knowledge-bases/kb-262/documents/batch") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          ids: string[];
          view: string;
        };
        expect(parsed).toEqual({ ids: ["doc-247"], view: "metadata" });
        const wanted = new Set(parsed.ids);
        return Promise.resolve(dataset.filter((d) => wanted.has(d.id)));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    getTextDocumentMock.mockResolvedValue({
      id: "doc-247",
      filename: "deep-note.md",
      content_type: "text/markdown",
      text: "---\ntitle: Deep\n---\n# Deep Guide\nBody content",
    });
    const blob = new Blob(["# Deep Guide"], { type: "text/markdown" });
    fetchDocumentFileMock.mockResolvedValue(blob);

    render(
      <Harness
        citation={{
          kbId: "kb-262",
          kbName: "Large KB",
          docId: "doc-247",
          filename: "deep-note.md",
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("markdown-preview").textContent).toContain(
        "# Deep Guide",
      );
    });
    expect(screen.getByTestId("markdown-preview").textContent).not.toContain(
      "title: Deep",
    );

    expect(listDocumentsMock).not.toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledTimes(1);

    const downloadBtn = await screen.findByRole("button", {
      name: "knowledgeBases.downloadOriginal",
    });
    fireEvent.click(downloadBtn);
    await waitFor(() => {
      expect(fetchDocumentFileMock).toHaveBeenCalledWith(
        "kb-262",
        "doc-247",
        "attachment",
      );
      expect(saveBlobAsFileMock).toHaveBeenCalledWith(blob, "deep-note.md");
    });

    fireEvent.click(
      screen.getByRole("button", { name: "chat.citationViewInKnowledgeBase" }),
    );
    expect(knowledgeCitationHrefSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kbId: "kb-262",
        docId: "doc-247",
        path: "dept-09/sub-19/deep-note.md",
      }),
    );
    expect(navigateMock).toHaveBeenCalledWith(
      "/knowledge-bases?kb=kb-262&doc=doc-247",
    );
  });

  it("renders plain text (.txt via getTextDocument) and non-editable text (.csv via previewDocument)", async () => {
    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockResolvedValueOnce([
      makeDoc({
        id: "txt-1",
        kb_id: "kb-1",
        filename: "notes.txt",
        content_type: "text/plain",
        has_original: true,
      }),
    ]);
    getTextDocumentMock.mockResolvedValueOnce({
      id: "txt-1",
      filename: "notes.txt",
      content_type: "text/plain",
      text: "plain text line",
    });

    const { rerender } = render(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "txt-1",
          filename: "notes.txt",
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("plain text line")).toBeInTheDocument();
    });
    expect(getTextDocumentMock).toHaveBeenCalledWith("kb-1", "txt-1");

    requestMock.mockResolvedValueOnce([
      makeDoc({
        id: "csv-1",
        kb_id: "kb-1",
        filename: "table.csv",
        content_type: "text/csv",
        has_original: false,
      }),
    ]);
    previewDocumentMock.mockResolvedValueOnce({
      id: "csv-1",
      filename: "table.csv",
      text: "col1,col2\n1,2",
    });

    rerender(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "csv-1",
          filename: "table.csv",
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/col1,col2/)).toBeInTheDocument();
    });
    expect(previewDocumentMock).toHaveBeenCalledWith("kb-1", "csv-1");
    expect(
      screen.queryByRole("button", { name: "knowledgeBases.downloadOriginal" }),
    ).toBeNull();
  });

  it("renders rich documents and degrades cleanly when original is missing via metadata or 404", async () => {
    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });

    // 1. Rich document with original available
    requestMock.mockResolvedValueOnce([
      makeDoc({
        id: "pdf-ok",
        kb_id: "kb-1",
        path: "reports/q4.pdf",
        filename: "q4-final.pdf",
        content_type: "application/pdf",
        has_original: true,
      }),
    ]);
    fetchDocumentFileMock.mockResolvedValueOnce(
      new Blob(["%PDF"], { type: "application/pdf" }),
    );

    const { rerender } = render(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "pdf-ok",
          filename: "q4.pdf",
        }}
      />,
    );

    await waitFor(() => {
      const rich = screen.getByTestId("rich-preview");
      expect(rich).toHaveAttribute("data-kind", "pdf");
      expect(rich).toHaveAttribute("data-status", "ready");
      expect(rich).toHaveAttribute("data-filename", "q4-final.pdf");
    });

    // 2. Metadata reports has_original: false -> degrades to extracted text, hides download
    requestMock.mockResolvedValueOnce([
      makeDoc({
        id: "pdf-no-orig",
        kb_id: "kb-1",
        filename: "archive.pdf",
        content_type: "application/pdf",
        has_original: false,
      }),
    ]);
    fetchDocumentFileMock.mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    previewDocumentMock.mockResolvedValueOnce({
      id: "pdf-no-orig",
      filename: "archive.pdf",
      text: "Extracted PDF text fallback",
    });

    rerender(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "pdf-no-orig",
          filename: "archive.pdf",
        }}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Extracted PDF text fallback"),
      ).toBeInTheDocument();
    });
    expect(screen.queryByTestId("rich-preview")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "knowledgeBases.downloadOriginal" }),
    ).toBeNull();

    // 3. Switching back to a valid rich PDF must NOT inherit richMissing from the previous doc
    requestMock.mockResolvedValueOnce([
      makeDoc({
        id: "pdf-valid-2",
        kb_id: "kb-1",
        filename: "fresh.pdf",
        content_type: "application/pdf",
        has_original: true,
      }),
    ]);
    fetchDocumentFileMock.mockResolvedValueOnce(
      new Blob(["%PDF2"], { type: "application/pdf" }),
    );

    rerender(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "pdf-valid-2",
          filename: "fresh.pdf",
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("rich-preview")).toHaveAttribute(
        "data-status",
        "ready",
      );
    });
    expect(previewDocumentMock).toHaveBeenCalledTimes(1);

    // 4. Metadata fails (500) AND inline file returns 404 -> degrades via 404 fallback without falling back to listDocuments
    requestMock.mockRejectedValueOnce(
      new ApiResponseError(500, { message: "Meta failed" }, null),
    );
    fetchDocumentFileMock.mockRejectedValueOnce(
      new ApiResponseError(
        404,
        { code: "NOT_FOUND", message: "Missing" },
        null,
      ),
    );
    previewDocumentMock.mockResolvedValueOnce({
      id: "pdf-404",
      filename: "gone.pdf",
      text: "404 fallback extracted text",
    });

    rerender(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "pdf-404",
          filename: "gone.pdf",
        }}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("404 fallback extracted text"),
      ).toBeInTheDocument();
    });
    expect(listDocumentsMock).not.toHaveBeenCalled();
    expect(messageErrorMock).not.toHaveBeenCalled();
  });

  it("isolates metadata errors from content preview and content errors from metadata success", async () => {
    // Metadata 403 on capability: text preview still succeeds independently, no toast, no download button, no listDocuments.
    getCapabilityMock.mockRejectedValueOnce(
      new ApiResponseError(403, { code: "FORBIDDEN", message: "No cap" }, null),
    );
    getTextDocumentMock.mockResolvedValueOnce({
      id: "doc-meta-fail",
      filename: "ok.md",
      content_type: "text/markdown",
      text: "Authorized body content",
    });

    const { rerender } = render(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "doc-meta-fail",
          filename: "ok.md",
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("markdown-preview").textContent).toBe(
        "Authorized body content",
      );
    });
    expect(listDocumentsMock).not.toHaveBeenCalled();
    expect(messageErrorMock).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "knowledgeBases.downloadOriginal" }),
    ).toBeNull();

    // Content preview fails (403) while metadata succeeds -> error UI stays shown, metadata does not mask failure.
    const metaDeferred = deferred<KnowledgeDocument[]>();
    getCapabilityMock.mockResolvedValueOnce({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockReturnValueOnce(metaDeferred.promise);
    getTextDocumentMock.mockRejectedValueOnce(
      new ApiResponseError(
        403,
        { code: "FORBIDDEN", message: "Body denied" },
        null,
      ),
    );

    rerender(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "doc-body-fail",
          filename: "secret.md",
        }}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("chat.citationPreviewFailed"),
      ).toBeInTheDocument();
    });
    expect(messageErrorMock).toHaveBeenCalledTimes(1);

    metaDeferred.resolve([
      makeDoc({ id: "doc-body-fail", kb_id: "kb-1", filename: "secret.md" }),
    ]);
    await waitFor(() => {
      expect(
        screen.getByText("chat.citationPreviewFailed"),
      ).toBeInTheDocument();
    });
  });

  it("prevents stale metadata or content responses from contaminating current preview on rapid clicks", async () => {
    getCapabilityMock.mockResolvedValue({
      usable: true,
      document_browsing_v2: true,
    });

    const metaA = deferred<KnowledgeDocument[]>();
    const textA = deferred<{
      id: string;
      filename: string;
      content_type: string;
      text: string;
    }>();
    const metaB = deferred<KnowledgeDocument[]>();
    const textB = deferred<{
      id: string;
      filename: string;
      content_type: string;
      text: string;
    }>();

    requestMock
      .mockReturnValueOnce(metaA.promise)
      .mockReturnValueOnce(metaB.promise);
    getTextDocumentMock
      .mockReturnValueOnce(textA.promise)
      .mockReturnValueOnce(textB.promise);

    const citationA: KnowledgeCitation = {
      kbId: "kb-1",
      kbName: "KB",
      docId: "doc-a",
      filename: "a.txt",
    };
    const citationB: KnowledgeCitation = {
      kbId: "kb-1",
      kbName: "KB",
      docId: "doc-b",
      filename: "b.md",
    };

    const { rerender } = render(<Harness citation={citationA} />);
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledTimes(1);
    });
    rerender(<Harness citation={citationB} />);
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledTimes(2);
    });

    // Citation B settles first.
    metaB.resolve([
      makeDoc({
        id: "doc-b",
        kb_id: "kb-1",
        path: "folder-b/b.md",
        filename: "b.md",
        has_original: true,
      }),
    ]);
    textB.resolve({
      id: "doc-b",
      filename: "b.md",
      content_type: "text/markdown",
      text: "# Fresh B",
    });

    await waitFor(() => {
      expect(screen.getByTestId("markdown-preview").textContent).toBe(
        "# Fresh B",
      );
    });
    expect(
      await screen.findByRole("button", {
        name: "knowledgeBases.downloadOriginal",
      }),
    ).toBeInTheDocument();

    // Citation A's slow metadata resolves with has_original: false & different path, and A's content rejects!
    metaA.resolve([
      makeDoc({
        id: "doc-a",
        kb_id: "kb-1",
        path: "folder-a/a.txt",
        filename: "a.txt",
        has_original: false,
      }),
    ]);
    textA.reject(new Error("Stale A failed"));

    await waitFor(() => {
      expect(screen.getByTestId("markdown-preview").textContent).toBe(
        "# Fresh B",
      );
    });
    expect(messageErrorMock).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "knowledgeBases.downloadOriginal" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "chat.citationViewInKnowledgeBase" }),
    );
    expect(knowledgeCitationHrefSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kbId: "kb-1",
        docId: "doc-b",
        path: "folder-b/b.md",
      }),
    );
  });

  it("clears prior user's preview and metadata when switching users without leaking or falling back", async () => {
    const citation: KnowledgeCitation = {
      kbId: "kb-1",
      kbName: "KB",
      docId: "doc-1",
      filename: "private.md",
    };

    // User 1 succeeds
    getCapabilityMock.mockResolvedValueOnce({
      usable: true,
      document_browsing_v2: true,
    });
    requestMock.mockResolvedValueOnce([
      makeDoc({
        id: "doc-1",
        kb_id: "kb-1",
        path: "private/user1.md",
        filename: "private.md",
        has_original: true,
      }),
    ]);
    getTextDocumentMock.mockResolvedValueOnce({
      id: "doc-1",
      filename: "private.md",
      content_type: "text/markdown",
      text: "User 1 confidential",
    });

    const { rerender } = render(
      <Harness citation={citation} user={makeUser(1, "alice")} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("markdown-preview").textContent).toBe(
        "User 1 confidential",
      );
    });
    expect(
      await screen.findByRole("button", {
        name: "knowledgeBases.downloadOriginal",
      }),
    ).toBeInTheDocument();

    // Switch to User 2: capability returns 403 and content returns 403
    getAuthTokenMock.mockReturnValue("token-user-2");
    getCapabilityMock.mockRejectedValueOnce(
      new ApiResponseError(
        403,
        { code: "FORBIDDEN", message: "Forbidden" },
        null,
      ),
    );
    getTextDocumentMock.mockRejectedValueOnce(
      new ApiResponseError(
        403,
        { code: "FORBIDDEN", message: "Forbidden" },
        null,
      ),
    );

    rerender(<Harness citation={citation} user={makeUser(2, "bob")} />);

    await waitFor(() => {
      expect(
        screen.getByText("chat.citationPreviewFailed"),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText("User 1 confidential")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "knowledgeBases.downloadOriginal" }),
    ).toBeNull();
    expect(getCapabilityMock).toHaveBeenCalledTimes(2);
    expect(listDocumentsMock).not.toHaveBeenCalled();

    // Even clicking "View in Knowledge Base" must not carry User 1's resolved path.
    fireEvent.click(
      screen.getByRole("button", { name: "chat.citationViewInKnowledgeBase" }),
    );
    expect(knowledgeCitationHrefSpy).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ path: "private/user1.md" }),
    );
  });

  it("uses legacy listDocuments when server lacks document_browsing_v2 and ignores directories/cross-KB rows", async () => {
    getCapabilityMock.mockResolvedValueOnce({ usable: true });
    listDocumentsMock.mockResolvedValueOnce([
      makeDoc({ id: "doc-1", kb_id: "kb-other", path: "wrong-kb/doc-1.md" }),
      makeDoc({ id: "doc-1", kb_id: "kb-1", path: "dir", is_dir: true }),
      makeDoc({
        id: "doc-1",
        kb_id: "kb-1",
        path: "legacy/correct.md",
        filename: "correct.md",
        has_original: true,
      }),
    ]);
    getTextDocumentMock.mockResolvedValueOnce({
      id: "doc-1",
      filename: "correct.md",
      content_type: "text/markdown",
      text: "Legacy content",
    });

    render(
      <Harness
        citation={{
          kbId: "kb-1",
          kbName: "KB",
          docId: "doc-1",
          filename: "correct.md",
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("markdown-preview").textContent).toBe(
        "Legacy content",
      );
    });
    expect(listDocumentsMock).toHaveBeenCalledTimes(1);
    expect(requestMock).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "chat.citationViewInKnowledgeBase" }),
    );
    expect(knowledgeCitationHrefSpy).toHaveBeenCalledWith(
      expect.objectContaining({ path: "legacy/correct.md" }),
    );
  });
});
