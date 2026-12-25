export function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

export function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Accept either a URL string or an OpenAI-style ``{ url: string }`` object. */
export function asImageUrlString(value: unknown): string | undefined {
  const direct = asNonEmptyString(value);
  if (direct) return direct;
  if (isPlainRecord(value)) {
    return asNonEmptyString(value.url);
  }
  return undefined;
}

/** Preserve valid siblings and leave structured tool outputs for extractToolBlocks. */
export function toHistoryContentBlocks(content: unknown): unknown[] {
  if (typeof content === "string") {
    return content.trim() ? [{ type: "text", text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const blocks: unknown[] = [];
  for (const block of content) {
    if (!isPlainRecord(block) || typeof block.type !== "string") continue;
    switch (block.type) {
      case "text":
        if (typeof block.text === "string") blocks.push(block);
        break;
      case "data": {
        const data = block.data;
        if (!isPlainRecord(data)) continue;
        const name = asNonEmptyString(data.name);
        const args =
          typeof data.arguments === "string" ? data.arguments : undefined;
        if ((!name || args === undefined) && data.output === undefined)
          continue;
        blocks.push({
          ...block,
          data: {
            ...data,
            name,
            arguments: args,
            call_id: asNonEmptyString(data.call_id),
          },
        });
        break;
      }
      case "tool_use":
      case "tool_result": {
        const name = asNonEmptyString(block.name);
        const id = asNonEmptyString(block.id);
        if (
          !name &&
          !id &&
          (block.type === "tool_use" || block.output === undefined)
        )
          continue;
        blocks.push({ ...block, name, id });
        break;
      }
      default:
        blocks.push(block);
    }
  }
  return blocks;
}
