import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App as AntdApp } from "antd";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  KnowledgeBase,
  KnowledgeDocument,
} from "../../api/modules/knowledgeBases";

const mocks = vi.hoisted(() => ({
  listDocuments: vi.fn(),
}));

const stableT = (key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}(${JSON.stringify(opts)})` : key;
const stableTranslation = { t: stableT };

vi.mock("react-i18next", () => ({
  useTranslation: () => stableTranslation,
}));

vi.mock("../../api/modules/knowledgeBases", async () => {
  const actual = await vi.importActual<
    typeof import("../../api/modules/knowledgeBases")
  >("../../api/modules/knowledgeBases");
  return {
    ...actual,
    knowledgeBasesApi: {
      ...actual.knowledgeBasesApi,
      listDocuments: mocks.listDocuments,
    },
  };
});

import { KnowledgeMoveModal } from "./KnowledgeMoveModal";

function makeBase(id: string, name: string): KnowledgeBase {
  return {
    id,
    owner_user_id: 1,
    name,
    description: "",
    default_open: false,
    shared: false,
    icon_name: "book-open",
    embedding_model: "bge-small",
    embedding_dim: 384,
    doc_count: 5,
    max_documents: 100,
    created_at: 1000,
    updated_at: 1000,
  };
}

function makeFolder(kbId: string, id: string, path: string): KnowledgeDocument {
  const filename = path.split("/").pop() || path;
  return {
    id,
    kb_id: kbId,
    filename,
    path,
    is_dir: true,
    content_type: "",
    byte_size: 0,
    content_hash: "",
    status: "ready",
    error_message: "",
    chunk_count: 0,
    created_at: 1000,
    updated_at: 1000,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("KnowledgeMoveModal", () => {
  it("lazily loads target bases only on expand, reuses current base cache, paginates folders, and blocks moving a folder into itself", async () => {
    const kb1 = makeBase("kb-1", "Source KB");
    const kb2 = makeBase("kb-2", "Target KB");
    const targetFolder = makeFolder("kb-1", "dir-docs", "docs");
    const onConfirm = vi.fn();

    const kb2Page1 = Array.from({ length: 40 }, (_, i) =>
      makeFolder(
        "kb-2",
        `kb2-dir-${i + 1}`,
        `folder-${String(i + 1).padStart(2, "0")}`,
      ),
    );
    const kb2Page2 = [makeFolder("kb-2", "kb2-dir-41", "folder-41")];

    mocks.listDocuments.mockImplementation(
      (kbId: string, prefix: string, opts?: { afterId?: string }) => {
        if (kbId === "kb-2" && prefix === "" && !opts?.afterId) {
          return Promise.resolve(kb2Page1);
        }
        if (
          kbId === "kb-2" &&
          prefix === "" &&
          opts?.afterId === "kb2-dir-40"
        ) {
          return Promise.resolve(kb2Page2);
        }
        return Promise.resolve([]);
      },
    );

    render(
      <AntdApp>
        <KnowledgeMoveModal
          open
          target={targetFolder}
          currentBase={kb1}
          moveBases={[kb1, kb2]}
          browsingMode="v2"
          currentBaseCachedFolders={{
            "": {
              folders: [
                targetFolder,
                makeFolder("kb-1", "dir-arch", "archive"),
              ],
              hasMore: false,
              nextAfterId: null,
            },
          }}
          currentBaseLegacyDocs={[]}
          moving={false}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
        />
      </AntdApp>,
    );

    // Current base reused from cache; kb-2 NOT fetched yet!
    await screen.findByText("archive");
    expect(mocks.listDocuments).not.toHaveBeenCalled();

    // Selecting targetFolder ("docs") itself must NOT enable confirm button
    fireEvent.click(screen.getByText("docs"));
    const confirmBtn = screen
      .getByText("knowledgeBases.moveConfirm")
      .closest("button")!;
    expect(confirmBtn).toBeDisabled();

    // Expand kb-2 lazily via its switcher
    const kb2Node = screen
      .getByText("Target KB")
      .closest(".ant-tree-treenode")!;
    const switcher = kb2Node.querySelector(".ant-tree-switcher")!;
    fireEvent.click(switcher);

    await waitFor(() => {
      expect(mocks.listDocuments).toHaveBeenCalledWith(
        "kb-2",
        "",
        expect.objectContaining({
          limit: 40,
          kind: "folders",
          includeExcerpt: false,
        }),
      );
    });
    await screen.findByText("folder-01");

    // Scroll the virtualized tree to reveal the "Load more" leaf at item #41
    const holder = document.querySelector(
      ".ant-tree-list-holder",
    ) as HTMLElement;
    expect(holder).not.toBeNull();
    holder.scrollTop = 1200;
    fireEvent.scroll(holder);

    // Paginate kb-2 folders via Load more
    const loadMoreBtn = await screen.findByRole("button", {
      name: "knowledgeBases.loadMore",
    });
    fireEvent.click(loadMoreBtn);
    await waitFor(() => {
      expect(mocks.listDocuments).toHaveBeenCalledWith(
        "kb-2",
        "",
        expect.objectContaining({
          limit: 40,
          afterId: "kb2-dir-40",
          kind: "folders",
          includeExcerpt: false,
        }),
      );
    });

    // Scroll back to top and select Target KB root to confirm cross-base move
    holder.scrollTop = 0;
    fireEvent.scroll(holder);
    fireEvent.click(await screen.findByText("Target KB"));
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledWith({ kbId: "kb-2", path: "" });
  });
});
