import { uniq } from "es-toolkit";
import { ASK_USER_TOOL_NAME } from "@/api/types/hitl";
import type { ComputerUseStatus } from "@/api/modules/computerUse";
import type { ConnectorInstance } from "@/api/modules/connectors";
import type { OctopAgent } from "@/context/AgentContext";
import type { ChatMessage, ToolCallData } from "@/pages/Chat/hooks/sseHelpers";
import { isRemoteShadowAgent } from "@/utils/remoteExpert";
import { ownedSoloExperts } from "@/utils/sharedExpert";

export const COMPUTER_USE_KIND = "open-computer-use";

/** The first thing the user has to fix before the expert can operate. */
export type LiveSetupNeed =
  | "runtime"
  | "macPermissions"
  | "desktop"
  | "atspi"
  | "connector";

export type LivePhase =
  | "loading"
  | "setup"
  | "idle"
  | "listening"
  | "working"
  | "waiting"
  | "done"
  | "stopped"
  | "error";

export interface LiveStep {
  id: string;
  tool: ToolCallData;
  /** App the step operated, when the tool call names one. */
  app: string | null;
  running: boolean;
  failed: boolean;
}

export interface LiveTurn {
  /** Latest thing the user said, corrections included. */
  instruction: string;
  steps: LiveStep[];
  reply: string;
  error: string;
  /** The last thing in the turn is a reply, so it was not cut off mid-step. */
  answered: boolean;
}

/**
 * Experts that can operate a desktop: a team host has no tools and a managed
 * expert runs its own. A cloud expert operates the desktop of the Octop it
 * lives on, so only a host that shows that desktop asks for them.
 */
export function liveControlExperts(
  agents: OctopAgent[],
  cloud: boolean,
): OctopAgent[] {
  return ownedSoloExperts(agents).filter(
    (agent) =>
      agent.kind !== "managed" && (cloud || !isRemoteShadowAgent(agent)),
  );
}

export function pickExpert(
  experts: OctopAgent[],
  ...preferred: Array<string | null>
): string | null {
  for (const id of preferred) {
    if (id && experts.some((agent) => agent.agent_id === id)) return id;
  }
  return experts[0]?.agent_id ?? null;
}

export function computerUseInstance(
  instances: ConnectorInstance[],
): ConnectorInstance | null {
  return (
    instances.find(
      (item) =>
        item.kind === COMPUTER_USE_KIND &&
        item.status === "active" &&
        item.usable !== false,
    ) ?? null
  );
}

/** Connectors for one turn: computer use, plus what chat turns on by default. */
export function turnConnectors(instances: ConnectorInstance[]): string[] {
  const computerUse = computerUseInstance(instances);
  const names = instances
    .filter(
      (item) =>
        item === computerUse ||
        (item.default_open === true &&
          item.status === "active" &&
          item.usable !== false),
    )
    .map((item) => item.mcp_server_name);
  return uniq(names);
}

export function setupNeed(
  status: ComputerUseStatus,
  instances: ConnectorInstance[],
): LiveSetupNeed | null {
  if (!status.installed) return "runtime";
  if (status.missing_permissions.length > 0) return "macPermissions";
  const missing = status.missing_components ?? [];
  if (missing.includes("desktop")) return "desktop";
  if (missing.includes("at-spi2-core")) return "atspi";
  return computerUseInstance(instances) ? null : "connector";
}

function stepApp(raw: string | undefined): string | null {
  try {
    const args = JSON.parse(raw ?? "") as { app?: unknown };
    return typeof args.app === "string" && args.app.trim()
      ? args.app.trim()
      : null;
  } catch {
    // Arguments still streaming in.
    return null;
  }
}

/** What happened since the user's last request. Corrections stay in the turn. */
export function liveTurn(
  messages: ChatMessage[],
  isStreaming: boolean,
): LiveTurn {
  const turn: LiveTurn = {
    instruction: "",
    steps: [],
    reply: "",
    error: "",
    answered: false,
  };
  let start = 0;
  messages.forEach((message, index) => {
    if (message.role === "user" && !message.steer && !message.steerPending) {
      start = index;
    }
  });
  for (const message of messages.slice(start)) {
    if (message.role === "user") {
      turn.instruction = message.content;
      turn.answered = false;
      continue;
    }
    if (message.hitlData) continue;
    // A failed tool call carries errorInfo too: that is a failed step the expert
    // can recover from, not a failed turn.
    if (message.errorInfo && !message.toolData) {
      turn.error = message.content || message.errorInfo.message || "";
      continue;
    }
    const tool = message.toolData;
    if (tool) {
      if (tool.name === ASK_USER_TOOL_NAME) continue;
      turn.error = "";
      turn.answered = false;
      turn.steps.push({
        id: message.id,
        tool,
        app: stepApp(tool.arguments),
        running: isStreaming && tool.output === undefined,
        failed:
          Boolean(message.errorInfo) ||
          Boolean(tool.errorCode) ||
          (tool.returnCode != null && tool.returnCode !== 0),
      });
      continue;
    }
    if (message.role === "assistant" && message.content.trim()) {
      turn.reply = message.content.trim();
      turn.answered = true;
      turn.error = "";
    }
  }
  return turn;
}

/**
 * Realtime speech recognition reports the whole session each time. Returns
 * what comes after the part already sent, even when its wording was revised.
 */
export function transcriptDelta(sent: string, next: string): string {
  return next
    .slice(sent.length)
    .replace(/^[\s,，。.;；!！?？、]+/, "")
    .trim();
}

const CODE_KEYS: Record<string, string> = {
  Space: "Space",
  Enter: "Return",
  Tab: "Tab",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

/**
 * Electron accelerator for a key press, or null while only modifiers are down
 * or when the combination would swallow ordinary typing.
 */
export function acceleratorFromKey(
  event: Pick<
    KeyboardEvent,
    "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
  >,
): string | null {
  const key =
    CODE_KEYS[event.code] ??
    /^Key([A-Z])$/.exec(event.code)?.[1] ??
    /^Digit([0-9])$/.exec(event.code)?.[1] ??
    /^(F(?:[1-9]|1[0-9]|2[0-4]))$/.exec(event.code)?.[1];
  if (!key) return null;
  const strong = event.ctrlKey || event.metaKey || event.altKey;
  if (!strong && !/^F\d/.test(key)) return null;
  return [
    event.ctrlKey && "Control",
    event.metaKey && "Super",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    key,
  ]
    .filter(Boolean)
    .join("+");
}

/** ``CommandOrControl+Shift+Space`` as the user reads it on their keyboard. */
export function acceleratorLabel(accelerator: string, mac: boolean): string {
  if (!accelerator) return "";
  const names: Record<string, string> = mac
    ? {
        CommandOrControl: "⌘",
        Super: "⌘",
        Control: "⌃",
        Alt: "⌥",
        Shift: "⇧",
      }
    : { CommandOrControl: "Ctrl", Super: "Win", Control: "Ctrl" };
  return accelerator
    .split("+")
    .map((part) => names[part] ?? part)
    .join(mac ? " " : " + ");
}
