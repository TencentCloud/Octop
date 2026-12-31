import { createContext, useContext, type ReactNode } from "react";

import type { CloudHostsState } from "./useCloudHostsState";

const Ctx = createContext<CloudHostsState | null>(null);

export function CloudHostsStateProvider({
  value,
  children,
}: {
  value: CloudHostsState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCloudHostsContext(): CloudHostsState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("CloudHostsState is unavailable");
  }
  return value;
}
