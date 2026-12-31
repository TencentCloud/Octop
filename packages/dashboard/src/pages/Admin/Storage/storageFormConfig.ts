/** Shared JSON / scope helpers for storage backend forms. */

export function cubeSandboxScope(raw: unknown): "agent" | "user" {
  return raw === "user" ? "user" : "agent";
}

export function parseConfigObject(
  raw: string | undefined,
): Record<string, unknown> {
  try {
    const trimmed = raw ? raw.trim() : "";
    const parsed = JSON.parse(trimmed || "{}") as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return { ...(parsed as Record<string, unknown>) };
    }
  } catch {
    return {};
  }
  return {};
}
