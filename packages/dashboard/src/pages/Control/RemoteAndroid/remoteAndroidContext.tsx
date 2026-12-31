import { createContext, useContext, type ReactNode } from "react";

import type { RemoteAndroidState } from "./useRemoteAndroidSession";

const Ctx = createContext<RemoteAndroidState | null>(null);

export function RemoteAndroidStateProvider({
  value,
  children,
}: {
  value: RemoteAndroidState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRemoteAndroidContext(): RemoteAndroidState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("RemoteAndroidState is unavailable");
  }
  return value;
}
