import { renderHook } from "@testing-library/react";
import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../Agent/Skills/skillDisplayNames", () => ({
  useSkillDisplayName: () => (skill: { slug: string }) => skill.slug,
}));

vi.mock("./useWorkspaceFileMention", () => ({
  useWorkspaceFileMention: () => ({
    files: [],
    loading: false,
    error: null,
    truncated: false,
  }),
}));

import { useSlashMentionInput } from "./useSlashMentionInput";

type KeyOptions = {
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
};

function renderComposer(enterToSend?: boolean, modifierEnterToSend?: boolean) {
  const onSubmit = vi.fn();
  const { result } = renderHook(() =>
    useSlashMentionInput({
      text: "",
      setText: () => undefined,
      textareaRef: { current: null },
      slashCommands: [],
      labelFor: (key: string) => key,
      locale: "en",
      availableSkills: [],
      availableConnectors: [],
      availableExperts: [],
      selectedConnectors: [],
      onSend: () => undefined,
      onNewChat: () => undefined,
      onCancel: () => undefined,
      isStreaming: false,
      onSubmitRef: { current: onSubmit },
      enterToSend,
      modifierEnterToSend,
    }),
  );

  const press = (options: KeyOptions = {}) => {
    const { isComposing = false, ...rest } = options;
    const event = {
      nativeEvent: { isComposing },
      keyCode: 0,
      key: "Enter",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault: vi.fn(),
      ...rest,
    } as unknown as KeyboardEvent<HTMLTextAreaElement>;
    result.current.handleKeyDown(event);
    return event;
  };

  return { onSubmit, press };
}

describe("useSlashMentionInput send shortcut", () => {
  it("sends on Enter in the default mode", () => {
    const { onSubmit, press } = renderComposer();
    const event = press();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps Ctrl/Cmd+Enter sending in the default mode", () => {
    const { onSubmit, press } = renderComposer();
    const withCtrl = press({ ctrlKey: true });
    expect(withCtrl.preventDefault).toHaveBeenCalled();
    const withMeta = press({ metaKey: true });
    expect(withMeta.preventDefault).toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("keeps Enter as a newline in ctrl_enter mode", () => {
    const { onSubmit, press } = renderComposer(false, true);
    const event = press();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends on Ctrl+Enter in ctrl_enter mode", () => {
    const { onSubmit, press } = renderComposer(false, true);
    const withCtrl = press({ ctrlKey: true });
    expect(withCtrl.preventDefault).toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);

    const withMeta = press({ metaKey: true });
    expect(withMeta.preventDefault).toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("ignores the shortcut while an IME is composing", () => {
    const { onSubmit, press } = renderComposer(false, true);
    const event = press({ ctrlKey: true, isComposing: true });
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
