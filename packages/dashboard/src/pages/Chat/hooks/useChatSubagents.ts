import { useEffect, useState } from "react";
import {
  listAgentSubagents,
  type AgentSubagentSummary,
} from "@/api/modules/subagents";

const EMPTY_SUBAGENTS: AgentSubagentSummary[] = [];

/** Installed workspace subagents for the running chat agent (empty if not ready). */
export function useChatSubagents(
  agentId: string | null,
): AgentSubagentSummary[] {
  const [subagents, setSubagents] = useState<AgentSubagentSummary[]>([]);

  useEffect(() => {
    if (!agentId) {
      setSubagents([]);
      return;
    }
    const controller = new AbortController();
    void listAgentSubagents(agentId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setSubagents(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSubagents([]);
      });
    return () => controller.abort();
  }, [agentId]);

  return agentId ? subagents : EMPTY_SUBAGENTS;
}
