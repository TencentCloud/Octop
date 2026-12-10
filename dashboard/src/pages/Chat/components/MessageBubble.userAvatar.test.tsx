import { withChatHistoryReferences } from "../utils/chatHistoryReference";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MessageBubble from "./MessageBubble";
import type { ChatMessage } from "../hooks/useChat";
import type { OctopUser } from "../../../api/modules/auth";

const currentUser: Partial<OctopUser> = {
  id: 1,
  username: "ada",
  display_name: "Ada",
  avatar_icon: "business",
  avatar_url: null,
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("../../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

vi.mock("../../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => currentUser,
}));

vi.mock("../../../hooks/useAuthImageSrc", () => ({
  useAuthImageSrc: (url: string) => ({
    src: url || "",
    loadState: url ? "ready" : "idle",
  }),
}));

vi.mock("../../../context/VoiceOutputContext", () => ({
  useVoiceOutputContext: () => ({ speakingId: null, speak: vi.fn() }),
}));

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({
    activeAgent: { agent_id: "host", name: "助手", icon_name: "bot" },
    agents: [],
  }),
}));

function userMessage(extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: extra.id ?? "u1",
    role: "user",
    content: extra.content ?? "hello there",
    status: "done",
    timestamp: Date.now(),
    ...extra,
  };
}

describe("MessageBubble user avatar", () => {
  it("shows the account preset icon instead of name initials", () => {
    currentUser.avatar_icon = "doctor";
    currentUser.avatar_url = null;
    render(<MessageBubble message={userMessage()} showAvatar />);

    const sender = screen.getByLabelText("Ada");
    expect(sender.querySelector("img")).toBeTruthy();
    expect(sender.querySelector("svg")).toBeNull();
    expect(sender).not.toHaveTextContent("A");
  });

  it("keeps the Lucide default when no account icon is chosen", () => {
    currentUser.avatar_icon = null;
    currentUser.avatar_url = null;
    render(<MessageBubble message={userMessage()} showAvatar />);

    const sender = screen.getByLabelText("Ada");
    expect(sender.querySelector("svg")).toBeTruthy();
    expect(sender.querySelector("img")).toBeNull();
  });

  it("shows the uploaded account photo when present", () => {
    currentUser.avatar_icon = "user";
    currentUser.avatar_url = "/api/users/7/avatar";
    render(<MessageBubble message={userMessage()} showAvatar />);

    const sender = screen.getByLabelText("Ada");
    expect(sender.querySelector("img")).toHaveAttribute(
      "src",
      "/api/users/7/avatar",
    );
    expect(sender.querySelector("svg")).toBeNull();
  });

  it("uses the other person's portrait and name on a shared conversation", () => {
    currentUser.avatar_icon = "business";
    currentUser.avatar_url = "/api/users/1/avatar";
    render(
      <MessageBubble
        message={userMessage({
          author: {
            userId: 2,
            displayName: "Bob",
            username: "bob",
            avatarUrl: "/api/users/2/avatar",
            avatarIcon: "doctor",
          },
        })}
        showAvatar
      />,
    );

    const sender = screen.getByLabelText("Bob");
    expect(sender.querySelector("img")).toHaveAttribute(
      "src",
      "/api/users/2/avatar",
    );
  });

  it("does not paint the current account photo onto someone without one", () => {
    currentUser.avatar_icon = "doctor";
    currentUser.avatar_url = "/api/users/1/avatar?v=2";
    render(
      <MessageBubble
        message={userMessage({
          author: {
            userId: 2,
            displayName: "Bob",
            username: "bob",
            avatarUrl: null,
            avatarIcon: null,
          },
        })}
        showAvatar
      />,
    );

    const sender = screen.getByLabelText("Bob");
    expect(sender.querySelector("img")).toBeNull();
    expect(sender.querySelector("svg")).toBeTruthy();
  });

  it("uses the live account photo for the current user's own turns", () => {
    currentUser.avatar_icon = "doctor";
    currentUser.avatar_url = "/api/users/1/avatar?v=2";
    render(
      <MessageBubble
        message={userMessage({
          author: {
            userId: 1,
            displayName: "Ada",
            username: "ada",
            avatarUrl: "/api/users/1/avatar?v=1",
            avatarIcon: "business",
          },
        })}
        showAvatar
      />,
    );

    const sender = screen.getByLabelText("Ada");
    expect(sender.querySelector("img")).toHaveAttribute(
      "src",
      "/api/users/1/avatar?v=2",
    );
  });
});

it("renders a history reference as a title tag without exposing the quoted transcript", () => {
  const content = withChatHistoryReferences("简单概述下", [
    {
      id: "past",
      title: "测试12月10日",
      excerpts: [{ role: "assistant", text: "Long quoted history." }],
    },
    {
      id: "second",
      title: "第二条会话",
      excerpts: [{ role: "user", text: "Second quote." }],
    },
  ]);
  render(<MessageBubble message={userMessage({ content })} />);
  expect(screen.getByText("简单概述下")).toBeVisible();
  expect(screen.getByText("测试12月10日")).toBeVisible();
  expect(screen.getByText("第二条会话")).toBeVisible();
  expect(screen.queryByText(/Long quoted history/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Referenced conversation/)).not.toBeInTheDocument();
});

it("renders a sent file and expert mention using inline chips", () => {
  render(
    <MessageBubble
      message={userMessage({
        content: "@generated/note.txt 请找 @发文官-·-内容推送 看一下",
      })}
      composerLookups={{
        agents: [{ agent_id: "editor", name: "发文官 · 内容推送" }],
      }}
    />,
  );
  expect(screen.getByText("note.txt")).toBeVisible();
  expect(screen.getByText("发文官 · 内容推送")).toBeVisible();
  expect(screen.queryByText(/@发文官/)).not.toBeInTheDocument();
  expect(screen.getByTitle("generated/note.txt")).toBeVisible();
  expect(screen.queryByText(/@generated\/note\.txt/)).not.toBeInTheDocument();
});
