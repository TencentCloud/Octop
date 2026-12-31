import { type ReactNode } from "react";

import { ModalProvider } from "./modal";
import { ToastViewport } from "./toast";

export interface AppProps {
  children?: ReactNode;
  message?: Record<string, unknown>;
  notification?: Record<string, unknown>;
  [key: string]: unknown;
}

export function App({ children }: AppProps) {
  return (
    <ModalProvider>
      <ToastViewport />
      {children}
    </ModalProvider>
  );
}
