import { useEffect, useReducer, useState } from "react";
import { memoryDashboardApi as api } from "../../../api/modules/memoryDashboard";
import type { AtlasRecord } from "./memoryAtlasLayout";

type Pending = { controller: AbortController; promise: Promise<void> };

// Cache the individual cards for the lifetime of this expert's atlas revision.
export function useAtlasDetails(agentId: string, wanted: string[]) {
  const [cache] = useState(() => new Map<string, AtlasRecord | null>());
  const [pending] = useState(() => new Map<string, Pending>());
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [attempt, setAttempt] = useState(0);
  const signature = JSON.stringify(wanted);
  useEffect(
    () => () => {
      for (const job of pending.values()) job.controller.abort();
      pending.clear();
    },
    [pending],
  );
  useEffect(() => {
    const keys: string[] = JSON.parse(signature);
    const desired = new Set(keys);
    for (const [key, job] of pending)
      if (!desired.has(key)) {
        job.controller.abort();
        pending.delete(key);
      }
    let active = true;
    function pump() {
      if (!active) return;
      for (const key of keys) {
        if (pending.size >= 4) break;
        if (cache.has(key) || pending.has(key)) continue;
        const controller = new AbortController();
        const separator = key.indexOf(":");
        const id = key.slice(separator + 1);
        const fetch = key.startsWith("atom:") ? api.getAtom : api.getCandidate;
        const promise = fetch(agentId, id, controller.signal)
          .then(
            (record) => {
              if (!controller.signal.aborted) {
                cache.set(key, record);
                redraw();
              }
            },
            () => {
              if (!controller.signal.aborted) {
                cache.set(key, null);
                redraw();
              }
            },
          )
          .finally(() => {
            if (pending.get(key)?.controller === controller)
              pending.delete(key);
            pump();
          });
        pending.set(key, { controller, promise });
      }
    }
    // Allow a camera flight to settle before spending requests on passing cards.
    const timer = window.setTimeout(() => {
      void Promise.all(Array.from(pending.values(), (p) => p.promise)).then(
        pump,
      );
      pump();
    }, 100);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [agentId, cache, pending, signature, attempt]);
  return {
    details: cache,
    retry: (key: string) => {
      cache.delete(key);
      setAttempt((n) => n + 1);
    },
  };
}
