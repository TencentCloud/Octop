import { createContext } from "react";
import type { TFunction } from "i18next";

export const ManagedMemoryContext = createContext(false);

export function managedMemoryDescription(t: TFunction) {
  return t(
    "memory.managed.description",
    "托管专家不会自动收集、提炼或召回对话记忆。开启记忆工具后，支持 MCP 的运行器可按需搜索、读取和保存记忆。",
  );
}
