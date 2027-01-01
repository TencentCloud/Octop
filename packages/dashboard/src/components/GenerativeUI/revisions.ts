import { splitViews } from "./blocks";
import { cleanJSON, decodeSurface, maxSource, type Surface } from "./surface";
import type { Message } from "./Workspace";

function operation(raw: string) {
  if (raw.length > maxSource) return;
  try {
    let op;
    const json = cleanJSON(raw.trim());
    try {
      op = JSON.parse(json);
    } catch {
      op = JSON.parse(json.split("\n", 1)[0]);
    }
    if (Array.isArray(op)) op = op[0];
    const body =
      op.createSurface ??
      op.updateComponents ??
      op.updateDataModel ??
      op.deleteSurface;
    if (typeof body?.surfaceId === "string")
      return { id: body.surfaceId as string, create: !!op.createSurface };
  } catch {
    /* Incomplete or invalid blocks are handled by the normal renderer. */
  }
}

// Reconstruct only this thread's assistant surfaces. User code examples and
// other conversations must never become part of an expert's view.
export function resolveRevision(
  raw: unknown,
  partial: boolean,
  messages?: readonly Message[],
  messageId?: string,
) {
  const index = messageId
    ? (messages?.findIndex((m) => m.id === messageId) ?? -1)
    : -1;
  const target =
    typeof raw === "string" && !partial && index >= 0
      ? operation(raw)
      : undefined;
  if (!target || !messages)
    return { surface: decodeSurface(raw, partial, true), patch: false };
  let surface: Surface | null = null;
  let patches = 0;
  const first = target.create ? index : Math.max(0, index - 24);
  for (let i = first; i < Math.min(index + 25, messages.length); i++) {
    if (i === index) {
      if (!target.create && !surface) throw Error("missing surface");
      surface = decodeSurface(raw, false, true, surface ?? undefined);
      if (!surface) break;
      continue;
    }
    const message = messages[i];
    if (
      message.role !== "assistant" ||
      !message.content.toLowerCase().includes("a2ui")
    )
      continue;
    for (const block of splitViews(message.content, false)) {
      if (block.kind !== "a2ui") continue;
      const op = operation(block.source);
      if (!op || op.id !== target.id) continue;
      if (op.create && i > index)
        return { surface, patch: !target.create, patches };
      if (!op.create && !surface) continue;
      try {
        surface = decodeSurface(
          block.source,
          false,
          true,
          op.create ? undefined : (surface ?? undefined),
        );
        if (i > index) patches++;
        if (!surface && i > index)
          return { surface: null, patch: !target.create, patches };
      } catch {
        if (op.create) surface = null;
      }
    }
  }
  return { surface, patch: !target.create, patches };
}
