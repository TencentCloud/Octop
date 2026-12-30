import { createContext, useContext } from "react";

interface ChatColumnDropContextValue {
  columnDragOver: boolean;
  setColumnDropHandler: (
    handler: ((e: React.DragEvent) => void) | null,
  ) => void;
  setColumnDropDisabled: (disabled: boolean) => void;
}

const ChatColumnDropContext = createContext<ChatColumnDropContextValue | null>(
  null,
);

export const ChatColumnDropProvider = ChatColumnDropContext.Provider;

export function useChatColumnDrop(): ChatColumnDropContextValue | null {
  return useContext(ChatColumnDropContext);
}
