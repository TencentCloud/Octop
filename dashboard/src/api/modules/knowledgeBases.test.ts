import { beforeEach, describe, expect, it, vi } from "vitest";

const { request, requestUpload } = vi.hoisted(() => ({
  request: vi.fn(),
  requestUpload: vi.fn(),
}));

vi.mock("../request", () => ({
  request,
  requestUpload,
  bridgeAgentHeaders: () => undefined,
}));

import { knowledgeBasesApi } from "./knowledgeBases";

beforeEach(() => {
  request.mockClear();
  requestUpload.mockClear();
});

describe("knowledgeBasesApi", () => {
  it("uses the knowledge-base capability and feature endpoints", () => {
    knowledgeBasesApi.getCapability();
    knowledgeBasesApi.setFeature({ enabled: true, model: "BAAI/bge-small" });
    knowledgeBasesApi.downloadOnnx("BAAI/bge-small-zh-v1.5");
    knowledgeBasesApi.getOnnxDownloadStatus();
    knowledgeBasesApi.activateOnnx("BAAI/bge-small-zh-v1.5");

    expect(request).toHaveBeenNthCalledWith(1, "/knowledge-bases/capability", {
      headers: undefined,
    });
    expect(request).toHaveBeenNthCalledWith(2, "/knowledge-bases/feature", {
      method: "PUT",
      body: JSON.stringify({ enabled: true, model: "BAAI/bge-small" }),
    });
    expect(request).toHaveBeenNthCalledWith(
      3,
      "/knowledge-bases/onnx-download",
      {
        method: "POST",
        body: JSON.stringify({ model: "BAAI/bge-small-zh-v1.5" }),
      },
    );
    expect(request).toHaveBeenNthCalledWith(
      4,
      "/knowledge-bases/onnx-download-status",
    );
    expect(request).toHaveBeenNthCalledWith(
      5,
      "/knowledge-bases/onnx-activate",
      {
        method: "POST",
        body: JSON.stringify({ model: "BAAI/bge-small-zh-v1.5" }),
      },
    );
  });

  it("saves chunking and retrieval settings without changing the feature toggle", () => {
    const settings = {
      chunk_size: 1000,
      chunk_overlap: 0,
      retrieval_k: 5,
      context_char_budget: 4000,
    };

    knowledgeBasesApi.setAdvancedSettings(settings);

    expect(request).toHaveBeenCalledWith("/knowledge-bases/advanced-settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    });
  });

  it("requests the full ONNX catalog when expanding embedding options", () => {
    knowledgeBasesApi.getEmbeddingOptions();
    knowledgeBasesApi.getEmbeddingOptions({ allOnnx: true });

    expect(request).toHaveBeenNthCalledWith(
      1,
      "/knowledge-bases/embedding-options",
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/knowledge-bases/embedding-options?all_onnx=true",
    );
  });

  it("keeps web previews separate from saving and refreshes by document id", () => {
    const url = "https://example.com/guide";
    const body = { url, path: "docs", preview_hash: "a".repeat(64) };
    knowledgeBasesApi.previewWebPage("kb-1", url);
    knowledgeBasesApi.addWebPage("kb-1", body);
    knowledgeBasesApi.refetchWebPage("kb-1", "doc-1");
    expect(request.mock.calls).toEqual([
      [
        "/knowledge-bases/kb-1/documents/web/preview",
        { method: "POST", body: JSON.stringify({ url }) },
      ],
      [
        "/knowledge-bases/kb-1/documents/web",
        { method: "POST", body: JSON.stringify(body) },
      ],
      ["/knowledge-bases/kb-1/documents/doc-1/refetch", { method: "POST" }],
    ]);
  });

  it("uses nested document endpoints", () => {
    const file = new File(["document"], "notes.md", { type: "text/markdown" });
    knowledgeBasesApi.uploadDocument("kb-1", file);
    knowledgeBasesApi.deleteDocument("kb-1", "doc-1");
    knowledgeBasesApi.previewDocument("kb-1", "doc-1");

    expect(requestUpload).toHaveBeenCalledWith(
      "/knowledge-bases/kb-1/documents",
      expect.any(FormData),
      { method: "POST" },
      undefined,
    );
    expect(request).toHaveBeenNthCalledWith(
      1,
      "/knowledge-bases/kb-1/documents/doc-1",
      { method: "DELETE" },
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/knowledge-bases/kb-1/documents/doc-1/preview",
    );
  });

  it("lists the base root when the folder path is empty", () => {
    knowledgeBasesApi.listDocuments("kb-1");
    knowledgeBasesApi.listDocuments("kb-1", "");
    knowledgeBasesApi.listDocuments("kb-1", "docs/a b");

    expect(request).toHaveBeenNthCalledWith(
      1,
      "/knowledge-bases/kb-1/documents",
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/knowledge-bases/kb-1/documents?prefix=",
    );
    expect(request).toHaveBeenNthCalledWith(
      3,
      "/knowledge-bases/kb-1/documents?prefix=docs%2Fa%20b",
    );
  });

  it("forwards the upload progress handler", () => {
    const file = new File(["document"], "notes.md", { type: "text/markdown" });
    const onProgress = vi.fn();

    knowledgeBasesApi.uploadDocument("kb-1", file, "docs/notes.md", onProgress);

    expect(requestUpload).toHaveBeenCalledWith(
      "/knowledge-bases/kb-1/documents",
      expect.any(FormData),
      { method: "POST" },
      onProgress,
    );
  });

  it("sends the target base only when the move leaves the current one", () => {
    knowledgeBasesApi.moveDocument("kb-1", "doc-1", "archive");
    knowledgeBasesApi.moveDocument("kb-1", "doc-1", "archive", "kb-1");
    knowledgeBasesApi.moveDocument("kb-1", "doc-1", "售后", "kb-2");

    const bodies = request.mock.calls.map(([, init]) =>
      JSON.parse((init as { body: string }).body),
    );
    expect(request).toHaveBeenCalledWith(
      "/knowledge-bases/kb-1/documents/doc-1/move",
      expect.objectContaining({ method: "POST" }),
    );
    expect(bodies).toEqual([
      { target_folder: "archive" },
      { target_folder: "archive" },
      { target_folder: "售后", target_kb_id: "kb-2" },
    ]);
  });
});
