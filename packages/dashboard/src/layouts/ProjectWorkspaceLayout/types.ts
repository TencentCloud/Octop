import type { OctopAgent } from "../../context/AgentContext";
import type { OctopThread } from "../../api/modules/octopThreads";

export interface WorkspaceProject {
  id: string;
  kind: "custom" | "expert";
  name: string;
  description: string;
  agentId: string;
  agent: OctopAgent | null;
  workspacePath: string;
  pinned?: boolean;
  running: boolean;
  unreadCount: number;
  threads: OctopThread[];
}
