import { App } from "antd";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { knowledgeBasesApi } from "../../api/modules/knowledgeBases";
import KnowledgeGraphModal from "./KnowledgeGraphModal";

vi.mock("../../api/modules/knowledgeBases", () => ({
  knowledgeBasesApi: {
    getGraph: vi.fn(),
    getGraphEntity: vi.fn(),
    buildGraph: vi.fn(),
  },
}));

const api = vi.mocked(knowledgeBasesApi);

const graphWith = (passagesExtracted: number) => ({
  stats: {
    built: true,
    entities: 0,
    relations: 0,
    documents_total: 2,
    documents_ready: 1,
    documents_partial: 0,
    documents_pending: 0,
    documents_failed: 1,
    passages_total: 10,
    passages_extracted: passagesExtracted,
  },
  nodes: [],
  edges: [],
});

const renderModal = () =>
  render(
    <App>
      <KnowledgeGraphModal
        open
        kbId="kb1"
        kbName="Notes"
        canWrite
        canBuild
        onClose={() => {}}
      />
    </App>,
  );

describe("KnowledgeGraphModal build", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.buildGraph.mockResolvedValue({ enqueued: 1 });
  });

  it("asks before sending the passages that are left to the model", async () => {
    api.getGraph.mockResolvedValue(graphWith(4));
    renderModal();

    expect(
      await screen.findByText("knowledgeBases.graphPassagesExtracted"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /knowledgeBases.graphRebuild/ }),
    );
    expect(api.buildGraph).not.toHaveBeenCalled();
    expect(
      await screen.findByText("knowledgeBases.graphBuildConfirm"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "common.confirm" }));
    await waitFor(() => expect(api.buildGraph).toHaveBeenCalledWith("kb1"));
  });

  it("shows how many passages could not be extracted", async () => {
    api.getGraph.mockResolvedValue({
      ...graphWith(4),
      stats: { ...graphWith(4).stats, passages_failed: 6 },
    });
    renderModal();

    expect(
      await screen.findByText("knowledgeBases.graphPassagesFailed"),
    ).toBeInTheDocument();
  });

  it("builds without asking when every passage is already extracted", async () => {
    api.getGraph.mockResolvedValue(graphWith(10));
    api.buildGraph.mockResolvedValue({ enqueued: 0 });
    renderModal();

    fireEvent.click(
      await screen.findByRole("button", {
        name: /knowledgeBases.graphRebuild/,
      }),
    );

    await waitFor(() => expect(api.buildGraph).toHaveBeenCalledWith("kb1"));
    expect(
      await screen.findByText("knowledgeBases.graphUpToDate"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("knowledgeBases.graphBuildConfirm"),
    ).not.toBeInTheDocument();
  });
});
