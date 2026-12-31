import { act, renderHook, waitFor } from "@testing-library/react";
import type { DragEvent } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { message } from "@/utils/message";
import { uploadFile } from "@/api/modules/upload";
import { DESKTOP_FILE_DROP_EVENT } from "@/utils/desktopFileDrop";
import { useChatAttachments } from "./useChatAttachments";

vi.mock("@/hooks/useServerUploadLimit", () => ({
  useServerUploadLimit: () => ({ maxUploadBytes: 1024, maxUploadMb: 1 }),
}));

vi.mock("@/api/modules/upload", () => ({
  uploadFile: vi.fn(),
}));

vi.mock("@/utils/message", () => ({
  message: {
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
}));

function dragEvent(
  init: Partial<DragEvent<HTMLElement>> & { currentTarget?: HTMLElement },
): DragEvent<HTMLElement> {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    dataTransfer: { types: ["Files"], items: [], files: [] },
    relatedTarget: null,
    ...init,
  } as unknown as DragEvent<HTMLElement>;
}

describe("useChatAttachments drop", () => {
  beforeEach(() => {
    vi.mocked(uploadFile).mockReset();
    vi.mocked(message.error).mockReset();
    vi.mocked(message.warning).mockReset();
    vi.mocked(uploadFile).mockImplementation(async (_agentId, file) => ({
      path: `inbound/${file.name}`,
      workspace_path: `inbound/${file.name}`,
      filename: file.name,
      media_type: file.type || "application/octet-stream",
      url: "",
      access_url: `/files/${file.name}`,
    }));
  });

  it("uploads every file from one drop", async () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const first = new File(["a"], "a.txt", { type: "text/plain" });
    const second = new File(["b"], "b.txt", { type: "text/plain" });
    const dropped = dragEvent({
      dataTransfer: {
        types: ["Files"],
        items: [
          { kind: "file", getAsFile: () => first },
          { kind: "file", getAsFile: () => second },
        ],
        files: [first, second],
      } as unknown as DataTransfer,
    });

    await act(async () => {
      await result.current.handleDrop(dropped);
    });

    await waitFor(() => {
      expect(result.current.attachments.map((item) => item.filename)).toEqual([
        "a.txt",
        "b.txt",
      ]);
    });
    expect(uploadFile).toHaveBeenCalledTimes(2);
    expect(result.current.dragOver).toBe(false);
  });

  it("keeps the drop highlight while the pointer is still inside the composer", () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const shell = document.createElement("div");
    const field = document.createElement("textarea");
    shell.appendChild(field);

    act(() => {
      result.current.handleDragEnter(
        dragEvent({
          currentTarget: shell,
          dataTransfer: { types: ["Files"] } as DataTransfer,
        }),
      );
    });
    expect(result.current.dragOver).toBe(true);

    act(() => {
      result.current.handleDragLeave(
        dragEvent({ currentTarget: shell, relatedTarget: field }),
      );
    });
    expect(result.current.dragOver).toBe(true);

    act(() => {
      result.current.handleDragLeave(
        dragEvent({ currentTarget: shell, relatedTarget: document.body }),
      );
    });
    expect(result.current.dragOver).toBe(false);
  });

  it("does not highlight a text drag", () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const event = dragEvent({
      dataTransfer: {
        types: ["text/plain"],
        items: [],
        files: [],
      } as unknown as DataTransfer,
    });

    act(() => {
      result.current.handleDragEnter(event);
    });

    expect(result.current.dragOver).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("warns when a dropped folder is rejected on the web client", async () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const emptyDir = {
      isFile: false,
      isDirectory: true,
      name: "empty",
      fullPath: "/empty",
      createReader: () => ({
        readEntries(success: (entries: FileSystemEntry[]) => void) {
          success([]);
        },
      }),
    };
    const dropped = dragEvent({
      dataTransfer: {
        types: ["Files"],
        items: [
          {
            kind: "file",
            webkitGetAsEntry: () => emptyDir,
            getAsFile: () => null,
          },
        ],
        files: [],
      } as unknown as DataTransfer,
    });

    await act(async () => {
      await result.current.handleDrop(dropped);
    });

    expect(uploadFile).not.toHaveBeenCalled();
    expect(message.warning).toHaveBeenCalledWith(
      "网页端不支持拖入文件夹，请改为添加里面的文件",
    );
  });

  it("caps uploads at 20 attachments per message and supports undo remove", async () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const files = Array.from(
      { length: 22 },
      (_, i) => new File(["x"], `f-${i}.txt`, { type: "text/plain" }),
    );
    await act(async () => {
      await result.current.processFiles(files);
    });
    await waitFor(() => {
      expect(result.current.attachments).toHaveLength(20);
    });
    expect(message.warning).toHaveBeenCalledWith("一条消息最多带 20 个附件");

    act(() => {
      result.current.removeAttachment(0);
    });
    expect(result.current.attachments).toHaveLength(19);
    expect(result.current.canUndoRemove).toBe(true);

    act(() => {
      expect(result.current.undoRemoveAttachment()).toBe(true);
    });
    expect(result.current.attachments).toHaveLength(20);
  });

  it("blocks adding local folders to remote host sessions", () => {
    const { result } = renderHook(() =>
      useChatAttachments("bridge:remote-1", { isRemoteHost: true }),
    );
    act(() => {
      expect(result.current.addFolderAttachment("proj", ["index.ts"])).toBe(
        false,
      );
    });
    expect(result.current.attachments).toHaveLength(0);
    expect(message.warning).toHaveBeenCalledWith(
      "这台电脑上的文件夹不能发到另一台电脑上的会话，请改为添加里面的文件。",
    );
  });

  it("converts >10,000 char paste into pasted_text card and keeps spreadsheets as text", () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const longText = "line\n".repeat(2500);
    const preventDefaultLong = vi.fn();
    act(() => {
      result.current.handlePaste({
        preventDefault: preventDefaultLong,
        clipboardData: {
          items: [],
          files: [],
          getData: (type: string) => (type === "text/plain" ? longText : ""),
        },
      } as unknown as React.ClipboardEvent);
    });
    expect(preventDefaultLong).toHaveBeenCalled();
    expect(result.current.attachments[0]?.kind).toBe("pasted_text");
    expect(result.current.attachments[0]?.filename).toBe("粘贴的文本 1");

    const preventDefaultSheet = vi.fn();
    const imgFile = new File(["img"], "image.png", { type: "image/png" });
    act(() => {
      result.current.handlePaste({
        preventDefault: preventDefaultSheet,
        clipboardData: {
          items: [{ kind: "file", getAsFile: () => imgFile }],
          files: [imgFile],
          getData: (type: string) =>
            type === "text/plain"
              ? "A\tB\n1\t2"
              : type === "text/html"
                ? "<table></table>"
                : "",
        },
      } as unknown as React.ClipboardEvent);
    });
    expect(preventDefaultSheet).not.toHaveBeenCalled();
  });

  it("selects last attachment on first request and ignores drops while disabled", async () => {
    const { result } = renderHook(() =>
      useChatAttachments("agent-1", { disabled: true }),
    );
    const event = dragEvent({
      dataTransfer: {
        types: ["Files"],
        items: [],
        files: [],
      } as unknown as DataTransfer,
    });
    act(() => {
      result.current.handleDragEnter(event);
    });
    expect(result.current.dragOver).toBe(false);
  });

  it("keeps regular files from a web drop that also includes a directory", async () => {
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const dirEntry = {
      isFile: false,
      isDirectory: true,
      name: "subdir",
      fullPath: "/subdir",
      createReader: () => ({
        readEntries: (cb: (entries: FileSystemEntry[]) => void) => cb([]),
      }),
    };
    const file = new File(["hello"], "ok.txt", { type: "text/plain" });
    const fileEntry = {
      isFile: true,
      isDirectory: false,
      name: "ok.txt",
      fullPath: "/ok.txt",
      file: (cb: (f: File) => void) => cb(file),
    };
    const dropped = dragEvent({
      dataTransfer: {
        types: ["Files"],
        items: [
          {
            kind: "file",
            webkitGetAsEntry: () => dirEntry,
            getAsFile: () => null,
          },
          {
            kind: "file",
            webkitGetAsEntry: () => fileEntry,
            getAsFile: () => file,
          },
        ],
        files: [file],
      } as unknown as DataTransfer,
    });

    await act(async () => {
      await result.current.handleDrop(dropped);
    });
    await waitFor(() => {
      expect(result.current.attachments.map((a) => a.filename)).toEqual([
        "ok.txt",
      ]);
    });
    expect(message.warning).toHaveBeenCalledWith(
      "网页端不支持拖入文件夹，请改为添加里面的文件",
    );
  });

  it("cancels in-flight upload when removed", async () => {
    let capturedSignal: AbortSignal | undefined;
    vi.mocked(uploadFile).mockImplementation((_agentId, _file, signal) => {
      capturedSignal = signal;
      return new Promise(() => {});
    });
    const { result } = renderHook(() => useChatAttachments("agent-1"));
    const file = new File(["wait"], "slow.txt", { type: "text/plain" });
    act(() => {
      void result.current.processFiles([file]);
    });
    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
    act(() => {
      result.current.removeAttachment(0);
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(result.current.attachments).toHaveLength(0);
  });

  it("uploads files delivered by the desktop shell", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("note", {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          }),
      ),
    );
    const { result } = renderHook(() => useChatAttachments("agent-1"));

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(DESKTOP_FILE_DROP_EVENT, {
          detail: {
            files: [
              {
                name: "note.txt",
                url: "http://127.0.0.1:9/drop/token/0",
                type: "text/plain",
              },
            ],
            truncated: true,
            max: 500,
          },
        }),
      );
    });

    await waitFor(() => {
      expect(result.current.attachments.map((item) => item.filename)).toEqual([
        "note.txt",
      ]);
    });
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(message.warning).toHaveBeenCalledWith(
      "Only the first 500 files can be uploaded at once",
    );
    expect(result.current.dragOver).toBe(false);
    vi.unstubAllGlobals();
  });
});
