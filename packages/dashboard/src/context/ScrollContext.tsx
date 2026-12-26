/**
 * ScrollContext — optional cross-component scroll state sharing backed by a
 * scoped vanilla Zustand store.
 *
 * Usage:
 *   // In a parent component (e.g., ChatPage):
 *   <ScrollProvider>
 *     <MessageList />
 *     <SomeFloatingButton />  // can call resumeAutoScroll() from here
 *   </ScrollProvider>
 *
 *   // In any child:
 *   const { isAtBottom, autoScrollEnabled, resumeAutoScroll } = useScrollContext();
 */

import { createContext, useContext, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  createScrollStore,
  type ScrollContextInternal,
  type ScrollContextValue,
  type ScrollStoreApi,
} from "../stores/scrollStore";

export type { ScrollContextInternal, ScrollContextValue };

const ScrollStoreContext = createContext<ScrollStoreApi | null>(null);

const fallbackStore = createScrollStore();

const selectPublic = (s: ScrollContextInternal): ScrollContextValue => ({
  isAtBottom: s.isAtBottom,
  autoScrollEnabled: s.autoScrollEnabled,
  scrollToBottom: s.scrollToBottom,
  resumeAutoScroll: s.resumeAutoScroll,
});

const selectInternal = (s: ScrollContextInternal): ScrollContextInternal => ({
  isAtBottom: s.isAtBottom,
  autoScrollEnabled: s.autoScrollEnabled,
  scrollToBottom: s.scrollToBottom,
  resumeAutoScroll: s.resumeAutoScroll,
  _register: s._register,
  _update: s._update,
});

interface ScrollProviderProps {
  children: ReactNode;
}

/**
 * ScrollProvider wraps a chat view and makes scroll state available
 * to any descendant without prop drilling.
 */
export function ScrollProvider({ children }: ScrollProviderProps) {
  const [store] = useState(() => createScrollStore());

  return (
    <ScrollStoreContext.Provider value={store}>
      {children}
    </ScrollStoreContext.Provider>
  );
}

/**
 * Access scroll state and actions from any component inside a ScrollProvider.
 *
 * @throws {Error} if used outside of a ScrollProvider.
 */
export function useScrollContext(): ScrollContextValue {
  const store = useContext(ScrollStoreContext);
  if (!store) {
    throw new Error("useScrollContext must be used inside a <ScrollProvider>.");
  }
  return useStore(store, useShallow(selectPublic));
}

/**
 * Safe version that returns null if no ScrollProvider is present.
 * Useful for components that optionally participate in scroll coordination.
 */
export function useScrollContextSafe(): ScrollContextValue | null {
  const store = useContext(ScrollStoreContext);
  const value = useStore(store ?? fallbackStore, useShallow(selectPublic));
  return store ? value : null;
}

/**
 * Access the internal context value with `_register` and `_update`.
 * Only for use by the scroll implementation (e.g., MessageList).
 */
export function useScrollContextInternal(): ScrollContextInternal {
  const store = useContext(ScrollStoreContext);
  if (!store) {
    throw new Error(
      "useScrollContextInternal must be used inside a <ScrollProvider>.",
    );
  }
  return useStore(store, useShallow(selectInternal));
}
