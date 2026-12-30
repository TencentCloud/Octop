import { EMPTY_CHAT_SESSION_KEY, PENDING_THREAD_ID } from "./constants";

function key(agent: string, thread?: string | null) {
  const draft =
    !thread ||
    thread === EMPTY_CHAT_SESSION_KEY ||
    thread === PENDING_THREAD_ID;
  return JSON.stringify(["octop.execution", agent, draft ? null : thread]);
}

// Selection belongs to one chat in this browser tab. Never retarget other tabs.
const fallback = new Map<string, string>();
export function selectedDevice(agent: string, thread?: string | null) {
  if (agent.startsWith("bridge:") || agent.startsWith("ws_")) return "";
  const id = key(agent, thread);
  if (fallback.has(id)) return fallback.get(id)!;
  try {
    return sessionStorage.getItem(id) ?? "";
  } catch {
    return "";
  }
}
export function selectDevice(
  agent: string,
  thread: string | null | undefined,
  device: string,
) {
  const id = key(agent, thread);
  try {
    if (device) sessionStorage.setItem(id, device);
    else sessionStorage.removeItem(id);
    fallback.delete(id);
  } catch {
    fallback.set(id, device);
  }
}
export function pinDevice(agent: string, thread: string) {
  const device = selectedDevice(agent, null);
  if (device) {
    selectDevice(agent, thread, device);
    selectDevice(agent, null, "");
  }
}
