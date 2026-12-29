import { type ReactNode } from "react";

import { Modal, ModalProvider } from "./modal";
import { ToastViewport, message, notification } from "./toast";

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

App.useApp = function useApp() {
  return { message, modal: Modal, notification };
};
