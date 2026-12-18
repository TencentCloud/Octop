import { createContext, useContext, type ReactNode } from "react";

import type { RolesState } from "./useRolesState";

const Ctx = createContext<RolesState | null>(null);

export function RolesStateProvider({
  value,
  children,
}: {
  value: RolesState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRolesContext(): RolesState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("RolesState is unavailable");
  }
  return value;
}
