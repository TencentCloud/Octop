import { useEffect, useRef, useState, type RefObject } from "react";
import { isGlobalSearchOpen } from "@/components/GlobalSearch/globalSearchSession";
import { FOCUS_CHAT_COMPOSER_EVENT } from "../chatRailEvents";
import type { ChatInputHandle } from "../components/useChatInputLifecycle";

const OPEN_DIALOG_SELECTOR =
  '[role="dialog"]:not([data-closed]):not([data-ending-style]), [role="alertdialog"]:not([data-closed]):not([data-ending-style])';

export function shouldSkipComposerAutoFocus(
  inputEl: HTMLElement | null,
): boolean {
  if (isGlobalSearchOpen()) return true;
  if (document.querySelector(OPEN_DIALOG_SELECTOR)) return true;

  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active !== inputEl &&
    !inputEl?.contains(active) &&
    !active.closest("[data-closed], [data-ending-style]")
  ) {
    const tag = active.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      active.isContentEditable
    ) {
      return true;
    }
  }

  return false;
}

export interface UseComposerAutoFocusOptions {
  chatInputRef: RefObject<ChatInputHandle | null>;
  agentId: string | null | undefined;
  threadId: string | null | undefined;
  disabled: boolean;
  isMobile: boolean;
}

export function useComposerAutoFocus({
  chatInputRef,
  agentId,
  threadId,
  disabled,
  isMobile,
}: UseComposerAutoFocusOptions): void {
  const pendingFocusRef = useRef(false);
  const [focusTick, setFocusTick] = useState(0);

  const conversationKey = `${agentId ?? ""}:${threadId ?? ""}`;
  const hasConversation = Boolean(agentId || threadId);

  useEffect(() => {
    pendingFocusRef.current = !isMobile && hasConversation;
  }, [conversationKey, hasConversation, isMobile]);

  useEffect(() => {
    if (isMobile) return;
    const onFocusRequest = () => {
      pendingFocusRef.current = true;
      setFocusTick((n) => n + 1);
    };
    window.addEventListener(FOCUS_CHAT_COMPOSER_EVENT, onFocusRequest);
    return () => {
      window.removeEventListener(FOCUS_CHAT_COMPOSER_EVENT, onFocusRequest);
    };
  }, [isMobile]);

  useEffect(() => {
    if (isMobile || disabled || !hasConversation || !pendingFocusRef.current) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      if (!pendingFocusRef.current) return;
      const handle = chatInputRef.current;
      if (!handle) return;
      const inputEl = handle.getInputElement?.() ?? null;
      if (shouldSkipComposerAutoFocus(inputEl)) {
        pendingFocusRef.current = false;
        return;
      }
      pendingFocusRef.current = false;
      if (
        inputEl &&
        (document.activeElement === inputEl ||
          inputEl.contains(document.activeElement))
      ) {
        return;
      }
      handle.focusComposer();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    chatInputRef,
    conversationKey,
    disabled,
    focusTick,
    hasConversation,
    isMobile,
  ]);
}
