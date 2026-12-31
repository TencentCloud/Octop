import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  threadSearchApi,
  type SearchStatusSnapshot,
} from "../api/modules/threadSearch";
import { ApiResponseError } from "../api/responseError";

export const SEARCH_STATUS_POLL_MS = 2000;

export interface GlobalSearchIdentity {
  userId: number | null;
  asUser?: number | null;
  agentId?: string | null;
}

export function searchIdentityKey(identity: GlobalSearchIdentity): string {
  return `${identity.userId ?? ""}:${identity.asUser ?? ""}:${identity.agentId ?? ""}`;
}

export function isDenied(error: unknown): boolean {
  return (
    error instanceof ApiResponseError &&
    (error.status === 403 || error.status === 404)
  );
}

export function useSearchIndex(
  open: boolean,
  { userId, agentId, asUser }: GlobalSearchIdentity,
  onStatus: (next: SearchStatusSnapshot, advanced: boolean) => void,
  onDenied: () => void,
) {
  const [status, setStatus] = useState<SearchStatusSnapshot | null>(null);
  const [warmupError, setWarmupError] = useState<string | null>(null);
  const retry = useRef<() => void>(() => {});
  const notifyStatus = useEffectEvent(onStatus);
  const notifyDenied = useEffectEvent(onDenied);

  useEffect(() => {
    setStatus(null);
    setWarmupError(null);
    if (!open) return;

    let controller: AbortController;
    let timer: number | undefined;
    function start(retryFailed: boolean) {
      controller?.abort();
      window.clearTimeout(timer);
      controller = new AbortController();
      const { signal } = controller;
      const params = { agent_id: agentId, as_user: asUser, signal };
      let ready = 0;

      async function check(warmup: boolean) {
        try {
          let next;
          if (warmup) {
            next = await threadSearchApi.warmup({
              ...params,
              retry_failed: retryFailed,
            });
          } else {
            next = await threadSearchApi.status(params);
          }
          if (signal.aborted) return;
          setStatus(next);
          setWarmupError(null);
          let advanced = false;
          if (!warmup) {
            advanced = next.ready_threads > ready;
          }
          notifyStatus(next, advanced);
          ready = next.ready_threads;
          if (!next.running) return;
        } catch (error) {
          if (signal.aborted) return;
          if (isDenied(error)) notifyDenied();
          if (warmup || isDenied(error)) {
            setWarmupError(
              error instanceof Error ? error.message : "warmup failed",
            );
            return;
          }
        }
        // Slow requests must finish before the next poll is scheduled.
        timer = window.setTimeout(
          () => void check(false),
          SEARCH_STATUS_POLL_MS,
        );
      }
      void check(true);
    }
    start(false);
    retry.current = () => start(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      retry.current = () => {};
    };
  }, [open, userId, agentId, asUser]);

  const progress =
    status &&
    (status.total_threads > 0
      ? Math.min(
          100,
          Math.round((100 * status.ready_threads) / status.total_threads),
        )
      : 0);
  return {
    status,
    warmupError,
    progress,
    retryFailedIndex: () => retry.current(),
  };
}
