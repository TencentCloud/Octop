import { createContext, useContext, type ReactNode } from "react";

import type { DesktopPanelState } from "./useDesktopPanelState";

const Ctx = createContext<DesktopPanelState | null>(null);

export function DesktopPanelStateProvider({
  value,
  children,
}: {
  value: DesktopPanelState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDesktopPanelContext(): DesktopPanelState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("DesktopPanelState is unavailable");
  }
  return value;
}
