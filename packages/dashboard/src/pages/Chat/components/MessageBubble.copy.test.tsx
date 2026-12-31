import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { copyText } from "@/utils/copyText";
import MessageBubble from "./MessageBubble";
import type { ChatMessage } from "../hooks/useChat";

vi.mock("@/utils/copyText", () => ({
  copyText: vi.fn().mockResolvedValue(true),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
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

function reply(content: string): ChatMessage {
  return {
    id: "m1",
    role: "assistant",
    content,
    status: "done",
    timestamp: Date.now(),
  };
}

it("copies the form receipt and reserves raw data for explicit editing", async () => {
  const message = { ...reply('{"version":"1.0"}'), role: "user" as const };
  const text = "Volunteer signup\nRole: Photographer";
  render(
    <MessageBubble
      message={message}
      receipt={{ card: <div>{text}</div>, text }}
      onEditUserMessage={vi.fn()}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "common.copy" }));
  });
  expect(copyText).toHaveBeenCalledWith(text);
  fireEvent.click(screen.getByRole("button", { name: "genui.editRaw" }));
  expect(screen.getByRole("textbox")).toHaveValue(message.content);
});

describe("MessageBubble copy action on assistant replies", () => {
  it("offers Copy on a reply that has nothing to read aloud", () => {
    render(
      <MessageBubble message={reply("```sh\nls -la\n```")} agentId="a1" />,
    );
    expect(screen.getByRole("button", { name: "common.copy" })).toBeTruthy();
    expect(screen.queryByTitle("voice.readAloud")).toBeNull();
  });

  it("offers Copy when read-aloud is turned off", () => {
    render(
      <MessageBubble
        message={reply("A plain answer.")}
        agentId="a1"
        readAloud={false}
      />,
    );
    expect(screen.getByRole("button", { name: "common.copy" })).toBeTruthy();
    expect(screen.queryByTitle("voice.readAloud")).toBeNull();
  });

  it("keeps Copy next to read-aloud on a normal reply", () => {
    render(<MessageBubble message={reply("A plain answer.")} agentId="a1" />);
    expect(screen.getByRole("button", { name: "common.copy" })).toBeTruthy();
    expect(screen.getByTitle("voice.readAloud")).toBeTruthy();
  });
});
