import { createContext, useContext, type ReactNode } from "react";

import type { NodeDetailState } from "./useNodeDetailState";

const Ctx = createContext<NodeDetailState | null>(null);

export function NodeDetailStateProvider({
  value,
  children,
}: {
  value: NodeDetailState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNodeDetailContext(): NodeDetailState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("NodeDetailState is unavailable");
  }
  return value;
}
