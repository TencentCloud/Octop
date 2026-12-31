import { useInterval } from "ahooks";
import { useEffect, useState } from "react";

/** Elapsed whole seconds since ``startedAt`` (unix ms). */
export function useElapsedSince(startedAt: number): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
  }, [startedAt]);

  useInterval(() => {
    setNow(Date.now());
  }, 1000);

  return Math.max(0, Math.floor((now - startedAt) / 1000));
}
