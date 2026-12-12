import { useEffect, useState } from "react";

import { preferencesApi, type SendKeyMode } from "../api/modules/preferences";

const SEND_KEY_EVENT = "octop:send-key-mode";
export const DEFAULT_SEND_KEY_MODE: SendKeyMode = "enter";

export function isSendKeyMode(value: unknown): value is SendKeyMode {
  return value === "enter" || value === "ctrl_enter";
}

/**
 * Composer send shortcut for this user.
 *
 * Every composer reads the same stored preference and follows changes made in
 * the account settings drawer while it is open.
 */
export function useSendKeyMode(): SendKeyMode {
  const [mode, setMode] = useState<SendKeyMode>(DEFAULT_SEND_KEY_MODE);

  useEffect(() => {
    let cancelled = false;
    preferencesApi
      .get()
      .then((prefs) => {
        if (!cancelled && isSendKeyMode(prefs.send_key))
          setMode(prefs.send_key);
      })
      .catch(() => undefined);
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (isSendKeyMode(next)) setMode(next);
    };
    window.addEventListener(SEND_KEY_EVENT, onChange);
    return () => {
      cancelled = true;
      window.removeEventListener(SEND_KEY_EVENT, onChange);
    };
  }, []);

  return mode;
}

/** Persist the shortcut and notify open composers. */
export async function saveSendKeyMode(mode: SendKeyMode): Promise<SendKeyMode> {
  const prefs = await preferencesApi.patch({ send_key: mode });
  const saved = isSendKeyMode(prefs.send_key) ? prefs.send_key : mode;
  window.dispatchEvent(new CustomEvent(SEND_KEY_EVENT, { detail: saved }));
  return saved;
}
