import type { ReactNode } from "react";
import { App } from "@octop/ui";

/** Hosts the toast stack and imperative dialog root for the whole app. */
export function UiAppProvider({ children }: { children: ReactNode }) {
  return <App>{children}</App>;
}
