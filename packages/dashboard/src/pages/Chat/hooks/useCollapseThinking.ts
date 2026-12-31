import { useCallback, useEffect, useState } from "react";

/** Solo / 1:1 chat preference (default: expand while streaming). */
export const COLLAPSE_THINKING_SOLO_KEY = "octop:collapse-thinking";
/** Team room preference (default: collapse while streaming). */
export const COLLAPSE_THINKING_TEAM_KEY = "octop:collapse-thinking:team";

const SYNC_EVENT = "octop:collapse-thinking-change";

export function collapseThinkingStorageKey(isTeam: boolean): string {
  return isTeam ? COLLAPSE_THINKING_TEAM_KEY : COLLAPSE_THINKING_SOLO_KEY;
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "boolean" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

type SetStateArg = boolean | ((prev: boolean) => boolean) | undefined;

/**
 * Browser display preference for folding thinking/tool panels while streaming.
 * Team and solo chats use separate keys so toggling one does not affect the other.
 */
export function useCollapseThinking(
  isTeam = false,
): readonly [boolean, (next?: SetStateArg) => void] {
  const key = collapseThinkingStorageKey(isTeam);
  const [value, setValueState] = useState<boolean>(() =>
    readStoredBoolean(key, isTeam),
  );

  useEffect(() => {
    setValueState(readStoredBoolean(key, isTeam));
  }, [key, isTeam]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === key) {
        setValueState(readStoredBoolean(key, isTeam));
      }
    };
    const onSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string }>).detail;
      if (detail?.key === key) {
        setValueState(readStoredBoolean(key, isTeam));
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SYNC_EVENT, onSync);
    };
  }, [key, isTeam]);

  const setValue = useCallback(
    (next?: SetStateArg) => {
      setValueState((prev) => {
        const resolved =
          typeof next === "function" ? next(prev) : (next ?? isTeam);
        try {
          if (next === undefined) {
            window.localStorage.removeItem(key);
          } else {
            window.localStorage.setItem(key, JSON.stringify(resolved));
          }
          window.dispatchEvent(
            new CustomEvent(SYNC_EVENT, { detail: { key } }),
          );
        } catch {
          // Ignore quota / private-mode storage failures.
        }
        return resolved;
      });
    },
    [key, isTeam],
  );

  return [value, setValue] as const;
}
