import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MessageBubble from "./MessageBubble";
import type { ChatMessage } from "../hooks/useChat";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, vars?: { seconds?: string }) =>
      vars?.seconds != null ? `${vars.seconds} ${key}` : key,
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("../../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

vi.mock("../../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ username: "ada", display_name: "Ada" }),
}));

vi.mock("../../../context/VoiceOutputContext", () => ({
  useVoiceOutputContext: () => ({ speakingId: null, speak: vi.fn() }),
}));

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({
    activeAgent: { agent_id: "a1", name: "Helper", icon_name: "bot" },
    agents: [{ agent_id: "a1", name: "Helper", icon_name: "bot" }],
  }),
}));

function reply(): ChatMessage {
  return {
    id: "m1",
    role: "assistant",
    content: "A plain answer.",
    status: "done",
    timestamp: Date.now(),
    durationMs: 58_000,
    usage: {
      input_tokens: 55661,
      uncached_input_tokens: 55661,
      cache_read_tokens: 49024,
      output_tokens: 3255,
      total_tokens: 58916,
      model: "switch/deepseek-v4.1-flash",
    },
  };
}

describe("MessageBubble turn usage", () => {
  it("keeps the turn totals inside an info card", async () => {
    render(<MessageBubble message={reply()} agentId="a1" readAloud={false} />);

    expect(screen.queryByText("58,916 chatUsage.tokenUnit")).toBeNull();
    expect(screen.queryByText(/55661/)).toBeNull();

    const info = screen.getByRole("button", { name: /chatUsage.turnDetails/ });
    fireEvent.mouseEnter(info.parentElement ?? info);
    expect(screen.queryByText("chatUsage.turnDetails")).toBeNull();
    fireEvent.click(info);

    await waitFor(() => {
      expect(screen.getByText("chatUsage.turnDetails")).toBeTruthy();
    });
    expect(
      screen.getAllByText("58,916 chatUsage.tokenUnit").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("chatUsage.providerModel")).toBeTruthy();
    expect(screen.getByText("switch/deepseek-v4.1-flash")).toBeTruthy();
    expect(screen.getByText("88.1%")).toBeTruthy();
    expect(screen.getByText("6,637 chatUsage.tokenUnit")).toBeTruthy();
    expect(screen.getByText("49,024 chatUsage.tokenUnit")).toBeTruthy();
    expect(screen.getByText("3,255 chatUsage.tokenUnit")).toBeTruthy();
    expect(screen.getByText("chatUsage.duration")).toBeTruthy();
    expect(screen.getByText("58 chatUsage.elapsed")).toBeTruthy();
  });
});
