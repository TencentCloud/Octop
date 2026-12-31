import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import {
  applyDesktopChrome,
  resolveDesktopChromeStyle,
  type DesktopChromeStyle,
} from "../utils/desktopChrome";
import { getDesktopBridge, isDesktopShell } from "../utils/desktopBridge";
import {
  createDesktopChromeStore,
  desktopChromeStore,
  type DesktopChromeStoreApi,
} from "../stores/desktopChromeStore";

const DesktopChromeStoreContext = createContext<DesktopChromeStoreApi | null>(
  null,
);

/**
 * Activate desktop window chrome when the Electron preload bridge is present.
 * macOS traffic lights and the Windows/Linux caption overlay sit on the page,
 * so this publishes how much space they need. Dragging stays pure CSS
 * (`app-region`), no JS listeners needed.
 */
export function useDesktopChrome(): DesktopChromeStyle | null {
  useEffect(() => {
    if (!isDesktopShell()) return;
    const next = resolveDesktopChromeStyle();
    let fullscreen = false;
    const publish = () =>
      applyDesktopChrome(next, document.documentElement, fullscreen);
    publish();
    desktopChromeStore.setState({ style: next });
    // Fullscreen removes the native buttons. Drop the inset so the menu row
    // and the page stop reserving their strip.
    const unsubscribe = getDesktopBridge()?.onWindowFullscreenChange?.(
      (value) => {
        fullscreen = value;
        publish();
      },
    );
    return () => {
      unsubscribe?.();
      desktopChromeStore.setState({ style: null });
    };
  }, []);

  return useStore(desktopChromeStore, (s) => s.style);
}

export function DesktopChromeProvider({
  value,
  children,
}: {
  value: DesktopChromeStyle | null;
  children: ReactNode;
}) {
  const [store] = useState(() => createDesktopChromeStore(value));

  useLayoutEffect(() => {
    store.setState({ style: value });
  }, [store, value]);

  return createElement(
    DesktopChromeStoreContext.Provider,
    { value: store },
    children,
  );
}

export function useDesktopChromeStyle(): DesktopChromeStyle | null {
  const store = useContext(DesktopChromeStoreContext) ?? desktopChromeStore;
  return useStore(store, (s) => s.style);
}
