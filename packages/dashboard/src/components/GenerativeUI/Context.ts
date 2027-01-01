import { createContext } from "react";
export const GenerativeContext = createContext<{
  threadId: string | null;
  agentId: string | null;
  messages?: readonly { id: string; role: string; content: string }[];
  review?: (text: string) => void;
} | null>(null);

export type Draft = {
  kind: "artifact" | "a2ui";
  title: string;
  source: string;
};
export const OpenWorkspace = createContext<((draft: Draft) => void) | null>(
  null,
);
