import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  loadLayoutMode,
  loadMinimalNavPane,
  loadMinimalNewUiPreview,
  saveLayoutMode,
  saveMinimalNavPane,
  saveMinimalNewUiPreview,
  type LayoutMode,
  type MinimalNavPane,
} from "../layouts/layoutModeStorage";

interface LayoutModeContextValue {
  layoutMode: LayoutMode;
  setLayoutMode: (mode: LayoutMode) => void;
  /** Lower pane in minimal layout (settings vs records). Ignored in classic. */
  minimalPane: MinimalNavPane;
  setMinimalPane: (pane: MinimalNavPane) => void;
  /** Preview the project-based workspace UI while in minimal layout. */
  minimalNewUiPreview: boolean;
  setMinimalNewUiPreview: (enabled: boolean) => void;
}

const LayoutModeContext = createContext<LayoutModeContextValue>({
  layoutMode: "classic",
  setLayoutMode: () => {},
  minimalPane: "settings",
  setMinimalPane: () => {},
  minimalNewUiPreview: false,
  setMinimalNewUiPreview: () => {},
});

export function LayoutModeProvider({ children }: { children: ReactNode }) {
  const [layoutMode, setLayoutModeState] = useState<LayoutMode>(() =>
    loadLayoutMode(),
  );
  const [minimalPane, setMinimalPaneState] = useState<MinimalNavPane>(() =>
    loadMinimalNavPane(),
  );
  const [minimalNewUiPreview, setMinimalNewUiPreviewState] = useState<boolean>(
    () => loadMinimalNewUiPreview(),
  );

  const setLayoutMode = useCallback((mode: LayoutMode) => {
    setLayoutModeState(mode);
    saveLayoutMode(mode);
  }, []);

  const setMinimalPane = useCallback((pane: MinimalNavPane) => {
    setMinimalPaneState(pane);
    saveMinimalNavPane(pane);
  }, []);

  const setMinimalNewUiPreview = useCallback((enabled: boolean) => {
    setMinimalNewUiPreviewState(enabled);
    saveMinimalNewUiPreview(enabled);
  }, []);

  const value = useMemo(
    () => ({
      layoutMode,
      setLayoutMode,
      minimalPane,
      setMinimalPane,
      minimalNewUiPreview,
      setMinimalNewUiPreview,
    }),
    [
      layoutMode,
      setLayoutMode,
      minimalPane,
      setMinimalPane,
      minimalNewUiPreview,
      setMinimalNewUiPreview,
    ],
  );

  return (
    <LayoutModeContext.Provider value={value}>
      {children}
    </LayoutModeContext.Provider>
  );
}

export function useLayoutMode(): LayoutModeContextValue {
  return useContext(LayoutModeContext);
}
