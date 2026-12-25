import type { Dispatch, SetStateAction } from "react";
import { createStore } from "zustand/vanilla";
import type { OctopUser } from "../api/modules/auth";

export interface CurrentUserStoreState {
  user: OctopUser | null;
  setUser: Dispatch<SetStateAction<OctopUser | null>>;
}

export function createCurrentUserStore(
  user: OctopUser | null,
  setUser: Dispatch<SetStateAction<OctopUser | null>>,
) {
  return createStore<CurrentUserStoreState>()(() => ({ user, setUser }));
}

export type CurrentUserStoreApi = ReturnType<typeof createCurrentUserStore>;

export const currentUserStore = createCurrentUserStore(null, () => undefined);
