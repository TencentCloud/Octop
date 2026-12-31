import { deferredCallTargetName } from "@/hooks/useToolDisplayNames";

const SHELL_TOOLS = new Set(["execute", "bash", "run_terminal_cmd"]);
const DEFERRED_TOOLS = new Set(["call_deferred_tool", "DeferExecuteTool"]);
const MAX_SUMMARY_LENGTH = 120;

export interface ExecuteCommandSummary {
  summary: string;
  fullCommand: string;
}

function toolBaseName(name: string): string {
  const slash = name.lastIndexOf("/");
  return (slash >= 0 ? name.slice(slash + 1) : name).trim();
}

function unwrapDeferredToolId(name: string): string {
  const base = toolBaseName(name);
  if (!base.startsWith("mcp__")) return base;
  const parts = base.split("__").filter(Boolean);
  return parts.length >= 3 ? parts[parts.length - 1] : base;
}

function unescapeJsonFragment(raw: string): string {
  return raw.replace(/\\(u[0-9a-fA-F]{4}|["\\/bfnrt])/g, (_, esc: string) => {
    switch (esc[0]) {
      case '"':
        return '"';
      case "\\":
        return "\\";
      case "/":
        return "/";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "u":
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      default:
        return esc;
    }
  });
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function extractPartialStringField(raw: string, keys: string[]): string {
  for (const key of keys) {
    const closed = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`).exec(
      raw,
    );
    if (closed?.[1] !== undefined) {
      return unescapeJsonFragment(closed[1]);
    }
    const open = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)$`).exec(
      raw,
    );
    if (open?.[1] !== undefined) {
      return unescapeJsonFragment(open[1]);
    }
  }
  return "";
}

function extractFields(args: unknown): {
  command: string;
  description: string;
} {
  const obj = parseJsonObject(args);
  if (obj) {
    const rawCmd = obj.command ?? obj.cmd;
    const rawDesc = obj.description;
    return {
      command: typeof rawCmd === "string" ? rawCmd : "",
      description: typeof rawDesc === "string" ? rawDesc : "",
    };
  }
  if (typeof args === "string") {
    return {
      command: extractPartialStringField(args, ["command", "cmd"]),
      description: extractPartialStringField(args, ["description"]),
    };
  }
  return { command: "", description: "" };
}

function summarizeFirstLine(text: string): string {
  const lines = text.split(/\r?\n/);
  const first = lines.map((line) => line.trim()).find(Boolean) ?? "";
  if (!first) return "";
  const collapsed = first.replace(/[ \t]+/g, " ");
  if (collapsed.length <= MAX_SUMMARY_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_SUMMARY_LENGTH - 1)}…`;
}

/**
 * Extract a single-line summary and hover command text for shell tool cards.
 * Returns null for non-shell tools or when no command/description is present yet.
 */
export function extractExecuteCommandSummary(
  toolName: string | undefined,
  args: unknown,
): ExecuteCommandSummary | null {
  if (!toolName) return null;
  let effectiveTool = toolBaseName(toolName);
  let effectiveArgs: unknown = args;

  if (DEFERRED_TOOLS.has(effectiveTool)) {
    const target = deferredCallTargetName(args);
    if (!target) return null;
    effectiveTool = unwrapDeferredToolId(target);
    const wrapperObj = parseJsonObject(args);
    if (wrapperObj) {
      effectiveArgs = wrapperObj.arguments ?? wrapperObj.args;
    } else if (typeof args === "string") {
      effectiveArgs = args;
    } else {
      return null;
    }
  }

  if (!SHELL_TOOLS.has(effectiveTool)) return null;

  const { command, description } = extractFields(effectiveArgs);
  const fullCommand = command.trim() || description.trim();
  const summary =
    summarizeFirstLine(description) || summarizeFirstLine(command);
  if (!summary) return null;

  return { summary, fullCommand };
}
