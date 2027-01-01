import { fireEvent, render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectComposerAttachmentRail } from "./ProjectComposerAttachmentRail";
import type { ChatAttachment } from "../hooks/sseHelpers";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown, opts?: Record<string, unknown>) => {
      let str = typeof fallback === "string" ? fallback : key;
      if (opts) {
        for (const [k, v] of Object.entries(opts)) {
          str = str.replace(`{{${k}}}`, String(v));
        }
      }
      return str;
    },
  }),
}));

vi.mock("@/hooks/useAuthImageSrc", () => ({
  useAuthImageSrc: (url: string) => ({
    src: url ? `blob:${url}` : "",
    loadState: url ? "loaded" : "idle",
  }),
}));

describe("ProjectComposerAttachmentRail", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders file, folder, pasted text, warning, and error cards cleanly", async () => {
    const user = userEvent.setup();
    const onPasteAsText = vi.fn();
    const onRemove = vi.fn();

    const attachments: ChatAttachment[] = [
      {
        id: "img1",
        url: "/img.png",
        filename: "shot.png",
        mediaType: "image/png",
        kind: "image",
        status: "ready",
        deliveryMode: "image_fallback_file",
        warningMessage: "TextModel 不接受图片，会收到文件链接",
      },
      {
        id: "file1",
        url: "/ci.log",
        filename: "ci-failure-pipeline-report-1042.log",
        kind: "file",
        size: 2048,
        status: "ready",
        deliveryMode: "inline_text",
      },
      {
        id: "dir1",
        url: "",
        filename: "src",
        kind: "folder",
        fileCount: 12,
        status: "ready",
        deliveryMode: "folder_link",
      },
      {
        id: "paste1",
        url: "",
        filename: "粘贴的文本 1",
        kind: "pasted_text",
        pastedText: "line1\nline2\nline3\nline4",
        lineCount: 4,
        size: 24,
        status: "ready",
        deliveryMode: "appended_text",
      },
      {
        id: "err1",
        url: "",
        filename: "lost.png",
        kind: "file",
        status: "error",
        unavailable: true,
      },
    ];

    render(
      <ProjectComposerAttachmentRail
        attachments={attachments}
        uploading={false}
        selectedConnectors={[]}
        selectedKnowledgeBaseIds={[]}
        onRemoveAttachment={onRemove}
        onPasteAsText={onPasteAsText}
      />,
    );

    expect(screen.getByTestId("attachment-warning-badge")).toBeInTheDocument();
    expect(screen.getByTestId("attachment-file-card")).toHaveClass("h-10");
    expect(screen.getByTestId("attachment-folder-card")).toHaveTextContent(
      "文件夹 · 12 项",
    );
    expect(screen.getByText("已不可用")).toBeInTheDocument();

    // Clicking pasted_text card opens preview modal with 作为文本粘贴
    await user.click(screen.getByTestId("attachment-pasted-text-card"));
    const pasteBtn = await screen.findByTestId("paste-as-text-btn");
    await user.click(pasteBtn);
    expect(onPasteAsText).toHaveBeenCalledWith(attachments[3]);
  });

  it("delays image loading overlay by 200ms to prevent flicker", () => {
    vi.useFakeTimers();
    const attachments: ChatAttachment[] = [
      {
        id: "loading-img",
        url: "",
        localPreviewUrl: "blob:local",
        filename: "fast.png",
        mediaType: "image/png",
        kind: "image",
        status: "loading",
      },
    ];

    render(
      <ProjectComposerAttachmentRail
        attachments={attachments}
        uploading
        selectedConnectors={[]}
        selectedKnowledgeBaseIds={[]}
        onRemoveAttachment={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("attachment-image-loading-overlay")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(
      screen.getByTestId("attachment-image-loading-overlay"),
    ).toBeInTheDocument();
  });

  it("supports roving tabindex keyboard navigation and Backspace removal", () => {
    const onRemove = vi.fn();
    const onSelect = vi.fn();
    const attachments: ChatAttachment[] = [
      { id: "a", url: "/a", filename: "a.txt", kind: "file", status: "ready" },
      { id: "b", url: "/b", filename: "b.txt", kind: "file", status: "ready" },
    ];
    render(
      <ProjectComposerAttachmentRail
        attachments={attachments}
        uploading={false}
        selectedConnectors={[]}
        selectedKnowledgeBaseIds={[]}
        onSelectAttachment={onSelect}
        onRemoveAttachment={onRemove}
      />,
    );

    const cards = screen.getAllByTestId("attachment-file-card");
    cards[0]?.focus();
    fireEvent.keyDown(cards[0]!, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenCalledWith("b");
    fireEvent.keyDown(cards[1]!, { key: "Backspace" });
    expect(onRemove).toHaveBeenCalledWith("b");
  });
});
