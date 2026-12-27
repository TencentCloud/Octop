import { useState, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FilePanelContent from "./FilePanelContent";

const requestMock = vi.fn();
const requestBlobMock = vi.fn();

vi.mock("@/api/request", () => ({
  request: (...args: unknown[]) => requestMock(...args),
  requestBlob: (...args: unknown[]) => requestBlobMock(...args),
  probeAuthResource: vi.fn(),
}));

vi.mock("@/utils/saveBlobAsFile", () => ({
  saveBlobAsFile: vi.fn().mockResolvedValue(undefined),
}));

const tMock = (key: string, fallback?: string) => fallback ?? key;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: tMock,
  }),
}));

vi.mock("@/utils/message", () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("../../Agent/Workspace/components/FileViewer", () => ({
  default: ({
    editMode,
    value,
    onChange,
  }: {
    editMode: boolean;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <div data-testid="file-viewer" data-edit-mode={String(editMode)}>
      {editMode ? (
        <textarea
          aria-label="editor"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <pre>{value}</pre>
      )}
    </div>
  ),
}));

function Harness({ agentId, filePath }: { agentId: string; filePath: string }) {
  const [actions, setActions] = useState<ReactNode>(null);
  return (
    <div>
      <div data-testid="toolbar">{actions}</div>
      <FilePanelContent
        agentId={agentId}
        filePath={filePath}
        onActionsChange={setActions}
      />
    </div>
  );
}

describe("FilePanelContent", () => {
  beforeEach(() => {
    requestMock.mockReset();
    requestBlobMock.mockReset();
  });

  it("switches between edit and preview modes and saves host workspace paths as relative paths", async () => {
    requestMock
      .mockResolvedValueOnce({ content: "# Hello" })
      .mockResolvedValueOnce({ path: "notes/hello.md", size: 12 });

    render(
      <Harness
        agentId="ag-1"
        filePath="/home/wally/.octop/agents/ag-1/notes/hello.md"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("# Hello")).toBeTruthy();
    });

    // Enter edit mode
    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    expect(
      screen.getByTestId("file-viewer").getAttribute("data-edit-mode"),
    ).toBe("true");

    // Can switch back to preview mode while editing
    fireEvent.click(screen.getByRole("button", { name: "common.preview" }));
    expect(
      screen.getByTestId("file-viewer").getAttribute("data-edit-mode"),
    ).toBe("false");

    // Re-enter edit mode, modify, and save
    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    fireEvent.change(screen.getByLabelText("editor"), {
      target: { value: "# Updated" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith(
        "/agents/ag-1/workspace/file?path=notes%2Fhello.md&from_workspace=true",
        { method: "PUT", body: JSON.stringify({ content: "# Updated" }) },
      );
    });
  });

  it("does not save a host path outside the agent workspace", async () => {
    requestMock.mockResolvedValueOnce({ content: "outside" });

    render(<Harness agentId="ag-1" filePath="/tmp/outside.md" />);

    await waitFor(() => {
      expect(screen.getByText("outside")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    expect(screen.getByRole("button", { name: "common.save" })).toBeDisabled();
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("uses the embedded workspace agent id instead of speaker id for reads and downloads", async () => {
    const abs =
      "file:///root/.octop/agents/MZD26W/generated/rectify-plan-final.md";
    requestMock.mockResolvedValueOnce({ content: "# Plan" });
    requestBlobMock.mockResolvedValueOnce(new Blob(["# Plan"]));

    render(<Harness agentId="5QRNT9" filePath={abs} />);

    await waitFor(() => {
      expect(screen.getByText("# Plan")).toBeTruthy();
    });

    expect(requestMock).toHaveBeenCalledWith(
      `/agents/MZD26W/workspace/file?path=${encodeURIComponent(abs)}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "common.download" }));

    await waitFor(() => {
      expect(requestBlobMock).toHaveBeenCalledWith(
        `/agents/MZD26W/workspace/download?path=${encodeURIComponent(abs)}`,
      );
    });
  });
});
