import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { builtinPluginHost } from "../host";
import { DefaultToolRenderer } from "./DefaultToolRenderer";

const mockRequestBlob = vi.hoisted(() => vi.fn());

vi.mock("@/api/request", () => ({
  requestBlob: mockRequestBlob,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { exists: () => false },
  }),
}));

const base = {
  pluginId: "builtin",
  toolName: "read_file",
  displayName: "读取文件",
  status: "running" as const,
  isStreaming: true,
  host: builtinPluginHost,
};

describe("DefaultToolRenderer streaming chrome", () => {
  it("places the breathing dots to the right of the tool name and keeps status on the right", () => {
    render(<DefaultToolRenderer {...base} />);

    const name = screen.getByText("读取文件");
    const status = screen.getByText("Running");
    const dots = name.nextElementSibling;

    expect(dots).toHaveAttribute("data-slot", "ai-tool-live-dots");
    expect(dots?.querySelectorAll("span")).toHaveLength(3);
    expect(dots?.contains(status)).toBe(false);
    expect(status).toHaveAttribute("data-slot", "ai-tool-status");
    expect(status).toHaveClass("ml-auto");
    expect(
      name.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      dots &&
        dots.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows the tool being called instead of the deferred wrapper name", () => {
    render(
      <DefaultToolRenderer
        {...base}
        toolName="call_deferred_tool"
        displayName="按需调用"
        status="done"
        isStreaming={false}
        args={{ name: "read_file", arguments: { file_path: "notes.txt" } }}
        output="ok"
      />,
    );

    expect(screen.getByText("read_file")).toBeInTheDocument();
    expect(screen.queryByText("按需调用")).not.toBeInTheDocument();
  });

  it("keeps the wrapper label until the deferred target name arrives", () => {
    render(
      <DefaultToolRenderer
        {...base}
        toolName="call_deferred_tool"
        displayName="按需调用"
        args={{}}
      />,
    );

    expect(screen.getByText("按需调用")).toBeInTheDocument();
  });

  it("shows a stopped tool as stopped, without the running dots", () => {
    render(
      <DefaultToolRenderer {...base} status="cancelled" isStreaming={false} />,
    );

    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.queryByText("Running")).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="ai-tool-live-dots"]'),
    ).not.toBeInTheDocument();
  });

  it("keeps a completed status without the breathing dots", () => {
    render(
      <DefaultToolRenderer
        {...base}
        status="done"
        isStreaming={false}
        output="ok"
      />,
    );

    const name = screen.getByText("读取文件");
    const status = screen.getByText("Done");
    expect(name.nextElementSibling).toBe(status);
    expect(status).toHaveAttribute("data-slot", "ai-tool-status");
    expect(status).toHaveClass("ml-auto");
    expect(
      name.parentElement?.querySelector('[data-slot="ai-tool-live-dots"]'),
    ).toBeNull();
  });

  it("renders a muted single-line description from args and formatted duration when done", () => {
    render(
      <DefaultToolRenderer
        {...base}
        toolName="run_command"
        displayName="运行了"
        status="done"
        isStreaming={false}
        durationMs={51}
        args={{ command: "pwd &&\n git status --short" }}
        output="ok"
      />,
    );

    const desc = document.querySelector('[data-slot="ai-tool-desc"]');
    expect(desc).toHaveTextContent("pwd && git status --short");
    expect(desc).toHaveClass("truncate", "text-muted-foreground/75");
    expect(screen.getByText("51ms")).toHaveAttribute(
      "data-slot",
      "ai-tool-status",
    );
  });

  it("formats second-scale durations without trailing .0 and sticks header when expanded", () => {
    render(
      <DefaultToolRenderer
        {...base}
        toolName="read_file"
        displayName="读取了"
        status="done"
        isStreaming={false}
        durationMs={4000}
        args={{ file_path: "AGENTS.md" }}
        output="contents"
      />,
    );

    expect(screen.getByText("4s")).toHaveAttribute(
      "data-slot",
      "ai-tool-status",
    );
    const header = document.querySelector(
      '[data-slot="ai-tool-header"]',
    ) as HTMLElement;
    expect(header.className).not.toContain("sticky");

    fireEvent.click(header);

    expect(header.className).toContain("sticky");
    expect(
      document.querySelector('[data-slot="ai-tool-content"]'),
    ).toBeInTheDocument();
  });

  it("loads authenticated preview images via requestBlob instead of raw /api src", async () => {
    const blob = new Blob(["png"], { type: "image/png" });
    mockRequestBlob.mockResolvedValueOnce(blob);
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:http://localhost/auth-img");
    URL.revokeObjectURL = vi.fn();

    try {
      const previewUrl =
        "/api/agents/ETYE0Z/media/preview?source=outbound%2Fshot.png&mime=image%2Fpng";
      render(
        <DefaultToolRenderer
          {...base}
          toolName="open-computer-use__get_app_state"
          displayName="查看应用界面"
          status="done"
          isStreaming={false}
          agentId="ETYE0Z"
          output={JSON.stringify([
            {
              type: "image",
              preview_url: previewUrl,
              filename: "shot.png",
            },
          ])}
        />,
      );

      await waitFor(() => {
        const img = document.querySelector("img");
        expect(img).not.toBeNull();
        expect(img?.getAttribute("src")).toBe("blob:http://localhost/auth-img");
      });
      expect(mockRequestBlob).toHaveBeenCalledWith(
        "/agents/ETYE0Z/workspace/download?path=outbound%2Fshot.png",
        expect.objectContaining({ cache: "no-store" }),
      );
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
