/** Visible connector id. Opaque instance ids show a 6-character tail, like experts. */
export function connectorCardId(id: string): string {
  const text = id.trim();
  if (text.length <= 8) return text;
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(text)) return text;
  if (text.length <= 10) return text;
  return text.slice(-6);
}

/** Connectors Octop ships itself: the ID spot names the platform, copy keeps the real id. */
const PLATFORM_KINDS = new Set(["open-computer-use"]);

export function isPlatformConnector(kind: string | undefined): boolean {
  return kind != null && PLATFORM_KINDS.has(kind);
}
