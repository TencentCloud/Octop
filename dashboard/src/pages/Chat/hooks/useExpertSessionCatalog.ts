import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import type { OctopAgent } from "../../../context/AgentContext";
import { isAgentChatReady } from "../../../utils/agentError";
import { sortSessions, toSession, type Session } from "./useSessions";

/** How many threads to scan per expert while the nav search box is active. */
const SEARCH_THREAD_LIMIT = 100;

/**
 * Session titles for experts other than the one already loaded in the chat
 * page. Fetches only while search is active.
 */
export function useExpertSessionCatalog(
  agents: readonly OctopAgent[],
  enabled: boolean,
  skipAgentId?: string | null,
) {
  const [byAgent, setByAgent] = useState<Record<string, Session[]>>({});
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(0);
  const agentKey = useMemo(
    () =>
      agents
        .filter(
          (agent) =>
            agent.agent_id !== skipAgentId && isAgentChatReady(agent.state),
        )
        .map((agent) => agent.agent_id)
        .sort()
        .join(","),
    [agents, skipAgentId],
  );

  const reload = useCallback(async () => {
    if (!enabled || !agentKey) {
      setLoading(false);
      return;
    }
    const request = ++requestRef.current;
    setLoading(true);
    const ids = agentKey.split(",").filter(Boolean);
    const entries = await Promise.all(
      ids.map(async (id) => {
        try {
          const rows = await octopThreadsApi.list(id, SEARCH_THREAD_LIMIT);
          return [id, sortSessions(rows.map(toSession))] as const;
        } catch {
          return [id, [] as Session[]] as const;
        }
      }),
    );
    if (requestRef.current !== request) return;
    setByAgent(Object.fromEntries(entries));
    setLoading(false);
  }, [agentKey, enabled]);

  useEffect(() => {
    void reload();
    return () => {
      requestRef.current += 1;
    };
  }, [reload]);

  const patch = useCallback(
    (agentId: string, updater: (prev: Session[]) => Session[]) => {
      setByAgent((prev) => ({
        ...prev,
        [agentId]: sortSessions(updater(prev[agentId] ?? [])),
      }));
    },
    [],
  );

  return { byAgent, loading, patch, reload };
}
