/** Harness tools that write into the agent workspace and open the edit-file card. */
export const FILE_TOOL_NAMES = [
  "write_file",
  "edit_file",
  "send_file",
  "send_file_to_user",
] as const;

function toolNameBase(name: string): string {
  const trimmed = name.trim();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/** Match ``write_file`` / ``edit_file`` / ``send_file`` (and ``ns/…``), not ``write_todos``. */
export function isFileToolName(name: string | undefined): boolean {
  const base = toolNameBase((name ?? "").trim()).toLowerCase();
  return (FILE_TOOL_NAMES as readonly string[]).includes(base);
}
