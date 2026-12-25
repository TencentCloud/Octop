/** Visible connector id. Opaque instance ids show a 6-character tail, like experts. */
export function connectorCardId(id: string): string {
  const text = id.trim();
  if (text.length <= 8) return text;
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(text)) return text;
  if (text.length <= 10) return text;
  return text.slice(-6);
}
