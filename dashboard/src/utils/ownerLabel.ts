/** Creator label for admin all-users lists: display name plus username. */
export function expertOwnerLabel(owner: {
  owner_username?: string | null;
  owner_display_name?: string | null;
  user_id?: number | null;
}): string {
  const username = (owner.owner_username ?? "").trim();
  const displayName = (owner.owner_display_name ?? "").trim();
  if (displayName && username && displayName !== username) {
    return `${displayName} (@${username})`;
  }
  if (username) return username;
  if (displayName) return displayName;
  if (owner.user_id != null) return `#${owner.user_id}`;
  return "";
}
