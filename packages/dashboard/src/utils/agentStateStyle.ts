import type { CSSProperties } from "react";

/**
 * Theme-aware agent runtime pill colors (``--fn-agent-state-*`` in
 * ``theme-vars.css``). Avoids light-mode hex chips that wash out or glare
 * in dark mode.
 */
export function agentStateStyle(state: string): CSSProperties {
  const key = state === "error" ? "failed" : state;
  switch (key) {
    case "running":
      return {
        color: "var(--fn-agent-state-running-fg)",
        background: "var(--fn-agent-state-running-bg)",
      };
    case "starting":
    case "stopping":
      return {
        color: "var(--fn-agent-state-transient-fg)",
        background: "var(--fn-agent-state-transient-bg)",
      };
    case "failed":
      return {
        color: "var(--fn-agent-state-failed-fg)",
        background: "var(--fn-agent-state-failed-bg)",
      };
    default:
      return {
        color: "var(--fn-agent-state-stopped-fg)",
        background: "var(--fn-agent-state-stopped-bg)",
      };
  }
}
