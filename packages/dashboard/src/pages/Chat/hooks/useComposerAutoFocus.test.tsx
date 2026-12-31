import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeGlobalSearch,
  openGlobalSearch,
} from "@/components/GlobalSearch/globalSearchSession";
import { dispatchFocusChatComposer } from "../chatRailEvents";
import ChatInput from "../components/ChatInput";
import { ProjectChatComposer } from "../components/ProjectChatComposer";
import type { ChatInputHandle } from "../components/useChatInputLifecycle";
import { useComposerAutoFocus } from "./useComposerAutoFocus";

const mockDrafts = vi.hoisted(() => new Map<string, string>());

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { language: "zh-CN" },
  }),
}));

vi.mock("@/hooks/useIsMobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("@/hooks/useSlashCommands", () => ({
  useSlashCommands: () => ({
    commands: [],
    labelFor: (cmd: { name: string }) => cmd.name,
  }),
}));

vi.mock("@/hooks/useVoiceInput", () => ({
  useVoiceInput: () => ({
    recording: false,
    transcribing: false,
    realtime: false,
    start: vi.fn(),
    stop: vi.fn(),
    toggle: vi.fn(),
  }),
}));

vi.mock("@/hooks/useKeepInVisualViewport", () => ({
  useKeepInVisualViewport: () => undefined,
}));

vi.mock("@/hooks/viewport", () => ({
  isPwaDisplay: () => false,
  needsComposerVisualViewportFix: () => false,
}));

vi.mock("../../Agent/Skills/skillDisplayNames", () => ({
  useSkillDisplayName: () => (skill: { name?: string; slug: string }) =>
    skill.name ?? skill.slug,
}));

vi.mock("./useChatAttachments", () => ({
  useChatAttachments: () => ({
    attachments: [],
    uploading: false,
    dragOver: false,
    imageInputRef: { current: null },
    fileInputRef: { current: null },
    folderInputRef: { current: null },
    handleImageSelect: vi.fn(),
    handleFileSelect: vi.fn(),
    handleFolderSelect: vi.fn(),
    handleFileChange: vi.fn(),
    removeAttachment: vi.fn(),
    clearAttachments: vi.fn(),
    restoreAttachments: vi.fn(),
    handlePaste: vi.fn(),
    handleDragEnter: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDragOver: vi.fn(),
    handleDrop: vi.fn(),
  }),
}));

vi.mock("./chatStore", () => ({
  consumePendingPrefillAttachments: () => [],
  onSteerRestore: () => () => undefined,
  readInputDraft: (agentId?: string | null, threadId?: string | null) =>
    mockDrafts.get(`${agentId ?? ""}:${threadId ?? ""}`) ?? "",
  readInputDraftAttachments: () => [],
  writeInputDraft: vi.fn(),
  writeInputDraftAttachments: vi.fn(),
}));

vi.mock("../components/ChatInputPreviewBar", () => ({
  default: () => null,
}));

vi.mock("../components/ChatInputActionsRow", () => ({
  default: () => null,
}));

vi.mock("../components/ChatQueuedMessages", () => ({
  default: () => null,
}));

vi.mock("../components/SlashCommandMenu", () => ({
  default: () => null,
}));

vi.mock("../components/MentionPickerMenu", () => ({
  default: () => null,
  buildMentionItems: () => [],
}));

vi.mock("./useSlashMentionInput", () => ({
  useSlashMentionInput: () => ({
    slashMenuOpen: false,
    slashMenuIndex: 0,
    setSlashMenuIndex: vi.fn(),
    mentionMenuOpen: false,
    mentionMenuIndex: 0,
    setMentionMenuIndex: vi.fn(),
    mentionQuery: "",
    mentionAgents: [],
    slashMenuFlat: [],
    slashMenuGroups: [],
    slashPickerGroups: [],
    slashMenuItems: [],
    mentionItems: [],
    filesLoading: false,
    filesError: null,
    filesTruncated: false,
    runSlashCommand: vi.fn(),
    matchSlashCommand: () => null,
    handleMentionSelect: vi.fn(),
    handleSlashSelect: vi.fn(),
    handleTextChange: vi.fn(),
    handleTextChangeWithCursor: vi.fn(),
    handleKeyDown: vi.fn(),
  }),
}));

interface HarnessProps {
  mode: "classic" | "project";
  agentId?: string | null;
  threadId?: string | null;
  disabled?: boolean;
  isMobile?: boolean;
}

function Harness({
  mode,
  agentId = "agent-1",
  threadId = "thread-1",
  disabled = false,
  isMobile = false,
}: HarnessProps) {
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  useComposerAutoFocus({
    chatInputRef,
    agentId,
    threadId,
    disabled,
    isMobile,
  });

  const shared = {
    ref: chatInputRef,
    onSend: vi.fn(),
    onCancel: vi.fn(),
    onNewChat: vi.fn(),
    isStreaming: false,
    disabled,
    agentId,
    threadId,
  };

  return (
    <MemoryRouter>
      {mode === "classic" ? (
        <ChatInput {...shared} />
      ) : (
        <ProjectChatComposer {...shared} />
      )}
    </MemoryRouter>
  );
}

function flushRaf() {
  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function getContentEditableCaretOffset(el: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return -1;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.endContainer)) return -1;
  const pre = range.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

describe.each(["classic", "project"] as const)(
  "useComposerAutoFocus (%s mode)",
  (mode) => {
    beforeEach(() => {
      mockDrafts.clear();
      closeGlobalSearch();
    });

    afterEach(() => {
      closeGlobalSearch();
      document.body.innerHTML = "";
    });

    it("auto-focuses on mount and on thread switch, placing cursor at end of restored draft", async () => {
      mockDrafts.set("agent-1:thread-1", "hello");
      mockDrafts.set("agent-1:thread-2", "second draft");

      const { rerender } = render(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" />,
      );
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      expect(document.activeElement).toBe(input);
      if (mode === "classic") {
        const ta = input as HTMLTextAreaElement;
        expect(ta.value).toBe("hello");
        expect(ta.selectionStart).toBe(5);
        expect(ta.selectionEnd).toBe(5);
      } else {
        expect(input.textContent).toBe("hello");
        expect(getContentEditableCaretOffset(input)).toBe(5);
      }

      input.blur();
      expect(document.activeElement).not.toBe(input);

      rerender(<Harness mode={mode} agentId="agent-1" threadId="thread-2" />);
      await act(async () => {
        await flushRaf();
      });

      expect(document.activeElement).toBe(input);
      if (mode === "classic") {
        const ta = input as HTMLTextAreaElement;
        expect(ta.value).toBe("second draft");
        expect(ta.selectionStart).toBe("second draft".length);
        expect(ta.selectionEnd).toBe("second draft".length);
      } else {
        expect(input.textContent).toBe("second draft");
        expect(getContentEditableCaretOffset(input)).toBe(
          "second draft".length,
        );
      }
    });

    it("defers focus while disabled and consumes pending focus once enabled", async () => {
      const { rerender } = render(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" disabled />,
      );
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      expect(document.activeElement).not.toBe(input);

      rerender(
        <Harness
          mode={mode}
          agentId="agent-1"
          threadId="thread-1"
          disabled={false}
        />,
      );
      await act(async () => {
        await flushRaf();
      });
      expect(document.activeElement).toBe(input);

      // Subsequent disabled toggles on the same thread must not steal focus back.
      input.blur();
      rerender(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" disabled />,
      );
      await act(async () => {
        await flushRaf();
      });
      rerender(
        <Harness
          mode={mode}
          agentId="agent-1"
          threadId="thread-1"
          disabled={false}
        />,
      );
      await act(async () => {
        await flushRaf();
      });
      expect(document.activeElement).not.toBe(input);
    });

    it("re-focuses on dispatchFocusChatComposer for the active session", async () => {
      render(<Harness mode={mode} agentId="agent-1" threadId="thread-1" />);
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      input.blur();
      expect(document.activeElement).not.toBe(input);

      act(() => {
        dispatchFocusChatComposer();
      });
      await act(async () => {
        await flushRaf();
      });

      expect(document.activeElement).toBe(input);
    });

    it("skips auto-focus on mobile", async () => {
      render(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" isMobile />,
      );
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      expect(document.activeElement).not.toBe(input);
    });

    it("skips auto-focus when an open dialog is present", async () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);

      render(<Harness mode={mode} agentId="agent-1" threadId="thread-1" />);
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      expect(document.activeElement).not.toBe(input);
    });

    it("skips auto-focus when GlobalSearch is open", async () => {
      openGlobalSearch();

      render(<Harness mode={mode} agentId="agent-1" threadId="thread-1" />);
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      expect(document.activeElement).not.toBe(input);
    });

    it("skips auto-focus when another editable input is focused", async () => {
      const otherInput = document.createElement("input");
      document.body.appendChild(otherInput);
      otherInput.focus();

      const { container } = render(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" />,
      );
      await act(async () => {
        await flushRaf();
      });

      const input = container.querySelector('[role="textbox"], textarea');
      expect(input).not.toBeNull();
      expect(document.activeElement).toBe(otherInput);
      expect(document.activeElement).not.toBe(input);
    });

    it("still focuses when a dialog is closing even if focus was inside it", async () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("data-closed", "");
      const insideInput = document.createElement("input");
      dialog.appendChild(insideInput);
      document.body.appendChild(dialog);
      insideInput.focus();

      const { container } = render(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" />,
      );
      await act(async () => {
        await flushRaf();
      });

      const input = container.querySelector('[role="textbox"], textarea');
      expect(input).not.toBeNull();
      expect(document.activeElement).toBe(input);
    });

    it("does not clobber selection if the composer input is already focused", async () => {
      mockDrafts.set("agent-1:thread-1", "hello world");

      const { rerender } = render(
        <Harness mode={mode} agentId="agent-1" threadId="thread-1" />,
      );
      await act(async () => {
        await flushRaf();
      });

      const input = screen.getByRole("textbox");
      expect(document.activeElement).toBe(input);

      if (mode === "classic") {
        const ta = input as HTMLTextAreaElement;
        ta.setSelectionRange(2, 5);
      } else {
        const range = document.createRange();
        const textNode = input.firstChild;
        if (!textNode) throw new Error("Expected text node");
        range.setStart(textNode, 2);
        range.setEnd(textNode, 5);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }

      act(() => {
        dispatchFocusChatComposer();
      });
      await act(async () => {
        await flushRaf();
      });

      if (mode === "classic") {
        const ta = input as HTMLTextAreaElement;
        expect(ta.selectionStart).toBe(2);
        expect(ta.selectionEnd).toBe(5);
      } else {
        const sel = window.getSelection();
        expect(sel?.toString()).toBe("llo");
      }

      // Ensure rerender with same props does not crash or change selection.
      rerender(<Harness mode={mode} agentId="agent-1" threadId="thread-1" />);
      await act(async () => {
        await flushRaf();
      });
      expect(document.activeElement).toBe(input);
    });
  },
);
