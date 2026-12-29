import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MessageBubble from "./MessageBubble";
import type { ChatMessage } from "../hooks/useChat";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: string | Record<string, unknown>) => {
      if (typeof opts === "string") return opts;
      if (opts && typeof opts.defaultValue === "string") {
        return opts.defaultValue.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
          String(opts[name] ?? ""),
        );
      }
      return key;
    },
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@/hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ username: "ada", display_name: "Ada" }),
}));

vi.mock("@/context/VoiceOutputContext", () => ({
  useVoiceOutputContext: () => ({ speakingId: null, speak: vi.fn() }),
}));

vi.mock("@/context/AgentContext", () => ({
  useAgent: () => ({
    activeAgent: { agent_id: "a1", name: "Helper", icon_name: "bot" },
    agents: [{ agent_id: "a1", name: "Helper", icon_name: "bot" }],
  }),
}));

describe("MessageBubble compacted notice", () => {
  it("renders a status pill showing the summarized message count", () => {
    const message: ChatMessage = {
      id: "cmp-1",
      role: "system",
      type: "compacted",
      content: "",
      status: "done",
      timestamp: Date.now(),
      compaction: { summarizedCount: 12 },
    };
    render(<MessageBubble message={message} agentId="a1" />);
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(
      "Context compacted (12 earlier messages summarized)",
    );
  });

  it("renders the generic notice when count is zero", () => {
    const message: ChatMessage = {
      id: "cmp-2",
      role: "system",
      type: "compacted",
      content: "",
      status: "done",
      timestamp: Date.now(),
      compaction: { summarizedCount: 0 },
    };
    render(<MessageBubble message={message} agentId="a1" />);
    expect(screen.getByRole("status")).toHaveTextContent("Context compacted");
  });
});
