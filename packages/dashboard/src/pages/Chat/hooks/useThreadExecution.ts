import { useEffect, useState } from "react";
import { request } from "@/api/request";
import type { HitlActionRequest } from "@/api/types/hitl";
import { EMPTY_CHAT_SESSION_KEY, PENDING_THREAD_ID } from "../constants";

export interface ThreadExecution {
  phase: "idle" | "queued" | "running" | "waiting_approval";
  blocks_input: boolean;
  partial_text: string;
  pending_id?: string;
  action_requests?: HitlActionRequest[];
  run_id?: string;
  cron_id?: string;
}

const IDLE: ThreadExecution = {
  phase: "idle",
  blocks_input: false,
  partial_text: "",
  action_requests: [],
};

export function useThreadExecution(
  agentId: string | null,
  threadId: string | null,
): ThreadExecution {
  const [execution, setExecution] = useState<ThreadExecution>(IDLE);

  useEffect(() => {
    if (
      !agentId ||
      !threadId ||
      threadId === PENDING_THREAD_ID ||
      threadId === EMPTY_CHAT_SESSION_KEY
    ) {
      setExecution(IDLE);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const row = await request<ThreadExecution>(
          `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(
            threadId,
          )}/execution`,
        );
        if (!cancelled) setExecution(row);
      } catch {
        if (!cancelled) setExecution(IDLE);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [agentId, threadId]);

  return execution;
}
