import { createContext, useContext, type ReactNode } from "react";

import type { UsersListState } from "./useUsersListState";

const UsersListStateContext = createContext<UsersListState | null>(null);

export function UsersListStateProvider({
  value,
  children,
}: {
  value: UsersListState;
  children: ReactNode;
}) {
  return (
    <UsersListStateContext.Provider value={value}>
      {children}
    </UsersListStateContext.Provider>
  );
}

export function useUsersListContext(): UsersListState {
  const value = useContext(UsersListStateContext);
  if (!value) {
    throw new Error("Users list state is unavailable");
  }
  return value;
}
