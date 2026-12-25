/**
 * Expert label helpers for Token Usage Studio.
 *
 * Expert names are not unique across accounts, so labels append the expert ID
 * (and, when available, the creator's display name / username).
 */

export interface ExpertOwnerInfo {
  user_id?: number | null;
  username?: string | null;
  display_name?: string | null;
}

/** "Name@ID" so same-named experts stay distinguishable; falls back to whichever part exists. */
export function formatExpertLabel(
  name: string | null | undefined,
  id: string | null | undefined,
): string {
  const cleanName = (name ?? "").trim();
  const cleanId = (id ?? "").trim();
  if (!cleanName) return cleanId;
  if (!cleanId || cleanName === cleanId) return cleanName;
  return `${cleanName}@${cleanId}`;
}

/** Creator handle like "昵称@username" (or just the username when they match). */
export function formatExpertOwner(owner?: ExpertOwnerInfo | null): string {
  if (!owner) return "";
  const username = (owner.username ?? "").trim();
  const display = (owner.display_name ?? "").trim();
  if (display && username && display !== username) {
    return `${display}@${username}`;
  }
  if (username) return username;
  if (display) return display;
  return owner.user_id != null ? String(owner.user_id) : "";
}
