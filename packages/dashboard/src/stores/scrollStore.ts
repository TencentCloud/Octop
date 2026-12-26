import { createStore } from "zustand/vanilla";

export interface ScrollActions {
  scrollToBottom: (instant?: boolean) => void;
  resumeAutoScroll: () => void;
}

export interface ScrollState {
  isAtBottom: boolean;
  autoScrollEnabled: boolean;
}

export interface ScrollContextValue {
  /** Whether the message list is currently at the bottom. */
  isAtBottom: boolean;

  /** Whether programmatic auto-scroll is enabled. */
  autoScrollEnabled: boolean;

  /** Scroll to the bottom immediately. Pass `instant=true` to skip animation. */
  scrollToBottom: (instant?: boolean) => void;

  /** Re-enable auto-scroll and scroll to the bottom. */
  resumeAutoScroll: () => void;
}

export interface ScrollContextInternal extends ScrollContextValue {
  _register: (actions: ScrollActions) => void;
  _update: (state: ScrollState) => void;
}

export function createScrollStore() {
  let actions: ScrollActions = {
    scrollToBottom: () => {},
    resumeAutoScroll: () => {},
  };

  return createStore<ScrollContextInternal>()((set) => ({
    isAtBottom: true,
    autoScrollEnabled: true,
    _register: (nextActions) => {
      actions = nextActions;
    },
    _update: (nextState) => {
      set({
        isAtBottom: nextState.isAtBottom,
        autoScrollEnabled: nextState.autoScrollEnabled,
      });
    },
    scrollToBottom: (instant) => {
      actions.scrollToBottom(instant);
    },
    resumeAutoScroll: () => {
      actions.resumeAutoScroll();
    },
  }));
}

export type ScrollStoreApi = ReturnType<typeof createScrollStore>;
