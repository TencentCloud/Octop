import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatFilePreviewProvider } from "../ChatFilePreviewContext";
import { MessageFileCard } from "./MessageFileCard";

const downloadAuthFileMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@/components/AuthFileDownloadLink", () => ({
  downloadAuthFile: (...args: unknown[]) => downloadAuthFileMock(...args),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

describe("MessageFileCard 3D model preview", () => {
  it("shows preview action for .glb artifacts and opens the file preview dock", () => {
    const openFilePreview = vi.fn();
    render(
      <ChatFilePreviewProvider
        openFilePreview={openFilePreview}
        openGitChange={vi.fn()}
        openTurnDiff={vi.fn()}
        openKnowledgeCitation={vi.fn()}
      >
        <MessageFileCard
          url="/api/agents/ag-1/workspace/download?path=generated%2F3d%2Fmesh.glb"
          filename="mesh.glb"
          agentId="ag-1"
        />
      </ChatFilePreviewProvider>,
    );

    const previewBtn = screen.getByRole("button", { name: "common.preview" });
    fireEvent.click(previewBtn);
    expect(openFilePreview).toHaveBeenCalledWith(
      "generated/3d/mesh.glb",
      "ag-1",
    );
  });

  it("keeps unsupported binary archives like .zip download-only", () => {
    render(
      <ChatFilePreviewProvider
        openFilePreview={vi.fn()}
        openGitChange={vi.fn()}
        openTurnDiff={vi.fn()}
        openKnowledgeCitation={vi.fn()}
      >
        <MessageFileCard
          url="/api/agents/ag-1/workspace/download?path=generated%2F3d%2Fmesh.zip"
          filename="mesh.zip"
          agentId="ag-1"
        />
      </ChatFilePreviewProvider>,
    );

    expect(screen.queryByRole("button", { name: "common.preview" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "common.download" }),
    ).toBeTruthy();
  });
});

describe("MessageFileCard embedded workspace agent routing", () => {
  beforeEach(() => {
    downloadAuthFileMock.mockClear();
  });

  it("routes preview and download using the agent id embedded in the file path", async () => {
    const openFilePreview = vi.fn();
    const abs = "file:///root/.octop/agents/MZD26W/generated/plan.md";
    const speakerUrl = `/api/agents/5QRNT9/workspace/download?path=${encodeURIComponent(abs)}`;
    const expectedUrl = `/api/agents/MZD26W/workspace/download?path=${encodeURIComponent(abs)}`;

    render(
      <ChatFilePreviewProvider
        openFilePreview={openFilePreview}
        openGitChange={vi.fn()}
        openTurnDiff={vi.fn()}
        openKnowledgeCitation={vi.fn()}
      >
        <MessageFileCard url={speakerUrl} filename="plan.md" agentId="5QRNT9" />
      </ChatFilePreviewProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "common.preview" }));
    expect(openFilePreview).toHaveBeenCalledWith(
      "/root/.octop/agents/MZD26W/generated/plan.md",
      "MZD26W",
    );

    fireEvent.click(screen.getByRole("button", { name: "common.download" }));
    await waitFor(() => {
      expect(downloadAuthFileMock).toHaveBeenCalledWith(expectedUrl, {
        filename: "plan.md",
      });
    });
  });
});
