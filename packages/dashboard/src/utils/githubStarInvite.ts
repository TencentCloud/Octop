const DAY = 86_400_000;
const STORE = "invites";
type Stop = "verified" | "self_reported" | "opted_out";
type Interaction = "later" | "link_clicked" | "write_unknown";
type Action =
  | "init"
  | "turn"
  | Stop
  | Interaction
  | { type: "claim" | "release" | "show" | "verified"; id: string };

export interface InviteRecord {
  firstSeenAt: number;
  completedTurns: number;
  shownCount: number;
  turnsAtLastShow: number;
  nextEligibleAt: number;
  stopReason?: Stop;
  lastInteraction?: Interaction | "shown";
  reservation?: { id: string; expiresAt: number };
}

export function eligible(r: InviteRecord, now: number) {
  return (
    !r.stopReason &&
    r.shownCount < 2 &&
    now - r.firstSeenAt >= DAY &&
    now >= r.nextEligibleAt &&
    r.completedTurns - r.turnsAtLastShow >= (r.shownCount ? 5 : 3)
  );
}

// Called inside a single read/write transaction. A short lease covers the
// optional CLI check without holding the transaction open across the network.
export function transition(
  previous: InviteRecord | undefined,
  action: Action,
  now: number,
): InviteRecord | null {
  const r: InviteRecord = previous
    ? { ...previous }
    : {
        firstSeenAt: now,
        completedTurns: 0,
        shownCount: 0,
        turnsAtLastShow: 0,
        nextEligibleAt: 0,
      };
  if (
    r.stopReason ||
    ![
      r.firstSeenAt,
      r.completedTurns,
      r.shownCount,
      r.turnsAtLastShow,
      r.nextEligibleAt,
    ].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    return null;
  if (typeof action === "object") {
    if (action.type === "claim") {
      if (!eligible(r, now) || (r.reservation && r.reservation.expiresAt > now))
        return null;
      r.reservation = { id: action.id, expiresAt: now + 15_000 };
    } else {
      if (r.reservation?.id !== action.id || r.reservation.expiresAt <= now)
        return null;
      delete r.reservation;
      if (action.type === "verified") r.stopReason = "verified";
      if (action.type === "show") {
        if (!eligible(r, now)) return null;
        r.shownCount++;
        r.turnsAtLastShow = r.completedTurns;
        r.nextEligibleAt = now + 7 * DAY;
        r.lastInteraction = "shown";
      }
    }
  } else if (action === "turn") {
    if (r.shownCount >= 2) return null;
    r.completedTurns++;
  } else if (
    action === "verified" ||
    action === "self_reported" ||
    action === "opted_out"
  ) {
    r.stopReason = action;
    delete r.reservation;
  } else if (action !== "init") r.lastInteraction = action;
  return r;
}

export function inviteKey(userId: number) {
  return `octop:star:v1:${import.meta.env.BASE_URL}:${userId}`;
}

// No conversation, account login, token or message ID is persisted.
// If storage is blocked skip this optional notice instead of prompting repeatedly.
export async function updateInvite(userId: number, action: Action) {
  try {
    const key = inviteKey(userId);
    return await new Promise<InviteRecord | null>((resolve, reject) => {
      const open = indexedDB.open("octop-github-star", 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject();
      open.onblocked = () => {
        open.onsuccess = () => open.result.close();
        reject();
      };
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(STORE, "readwrite");
          const store = tx.objectStore(STORE);
          let next: InviteRecord | null = null;
          const read = store.get(key);
          read.onsuccess = () => {
            next = transition(read.result, action, Date.now());
            if (next && (action !== "init" || read.result === undefined))
              store.put(next, key);
          };
          tx.oncomplete = () => resolve(next);
          tx.onabort = () => reject();
        } catch {
          reject();
        } finally {
          db.close();
        }
      };
    });
  } catch {
    return null;
  }
}
