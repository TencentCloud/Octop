import { createContext, useContext, type ReactNode } from "react";

import type { RemoteBrowserState } from "./useRemoteBrowserState";

const Ctx = createContext<RemoteBrowserState | null>(null);

export function RemoteBrowserStateProvider({
  value,
  children,
}: {
  value: RemoteBrowserState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRemoteBrowserContext(): RemoteBrowserState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("RemoteBrowserState is unavailable");
  }
  return value;
}
