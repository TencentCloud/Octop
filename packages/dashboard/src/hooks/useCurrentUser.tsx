import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useStore } from "zustand";
import type { OctopUser } from "../api/modules/auth";
import {
  createCurrentUserStore,
  currentUserStore,
  type CurrentUserStoreApi,
} from "../stores/currentUserStore";

const CurrentUserStoreContext = createContext<CurrentUserStoreApi | null>(null);

export function CurrentUserProvider({
  user,
  setUser,
  children,
}: {
  user: OctopUser | null;
  setUser: Dispatch<SetStateAction<OctopUser | null>>;
  children: ReactNode;
}) {
  const [store] = useState(() => createCurrentUserStore(user, setUser));

  useLayoutEffect(() => {
    store.setState({ user, setUser });
    currentUserStore.setState({ user, setUser });
  }, [store, user, setUser]);

  useLayoutEffect(
    () => () => {
      currentUserStore.setState({ user: null, setUser: () => undefined });
    },
    [],
  );

  return (
    <CurrentUserStoreContext.Provider value={store}>
      {children}
    </CurrentUserStoreContext.Provider>
  );
}

export function useCurrentUserStore(): CurrentUserStoreApi {
  return useContext(CurrentUserStoreContext) ?? currentUserStore;
}

/**
 * Current authenticated user from AuthGuard's ``/auth/me`` result.
 * ``null`` while loading or when the provider is not mounted.
 */
export function useCurrentUser(): OctopUser | null {
  const store = useCurrentUserStore();
  return useStore(store, (s) => s.user);
}

export function useSetCurrentUser(): Dispatch<
  SetStateAction<OctopUser | null>
> {
  const store = useCurrentUserStore();
  return useStore(store, (s) => s.setUser);
}
