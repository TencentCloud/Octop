import { describe, expect, it } from "vitest";
import {
  CHATS_BASE_PATH,
  chatBasePathForLayout,
  chatThreadPath,
  expertChatPath,
  isChatPath,
  isChatsPath,
  isExpertChatPath,
  isProjectRoutePath,
  projectKeyFromWorkspaceId,
  projectPath,
  resolveProjectLayoutMode,
  workspaceIdFromProjectKey,
} from "./chatHistoryRail";

describe("chatHistoryRail route helpers", () => {
  it("classifies flat chat, project, and expert chat paths", () => {
    expect(isChatsPath("/chat")).toBe(true);
    expect(isChatsPath("/chat/thr-1")).toBe(true);
    expect(isChatsPath("/chats")).toBe(false);
    expect(isChatsPath("/projects/abc")).toBe(false);

    expect(isProjectRoutePath("/projects/abc123")).toBe(true);
    expect(isProjectRoutePath("/projects")).toBe(false);
    expect(isProjectRoutePath("/projects-other")).toBe(false);

    expect(isExpertChatPath("/experts/agent-a")).toBe(true);
    expect(isExpertChatPath("/experts")).toBe(false);

    expect(isChatPath("/chat")).toBe(true);
    expect(isChatPath("/chat/thr-1")).toBe(true);
    expect(isChatPath("/projects/abc123")).toBe(true);
    expect(isChatPath("/experts/agent-a")).toBe(true);
    expect(isChatPath("/experts")).toBe(false);
    expect(isChatPath("/chats")).toBe(false);
  });

  it("strips and restores the internal ws_ prefix for project URLs", () => {
    expect(projectKeyFromWorkspaceId("ws_abc123")).toBe("abc123");
    expect(projectKeyFromWorkspaceId("abc123")).toBe("abc123");
    expect(workspaceIdFromProjectKey("abc123")).toBe("ws_abc123");
    expect(workspaceIdFromProjectKey("ws_abc123")).toBe("ws_abc123");
    expect(projectPath("ws_abc123")).toBe("/projects/abc123");
    expect(chatThreadPath("thr_01ABC")).toBe("/chat/thr_01ABC");
    expect(expertChatPath("coder")).toBe("/experts/coder");
  });

  it("resolves layout mode purely from persisted layoutMode", () => {
    expect(resolveProjectLayoutMode("/chat", "project")).toBe(true);
    expect(resolveProjectLayoutMode("/chat/thr-1", "classic")).toBe(false);
    expect(resolveProjectLayoutMode("/projects/abc123", "classic")).toBe(false);
    expect(resolveProjectLayoutMode("/experts/agent-a", "project")).toBe(true);
    expect(resolveProjectLayoutMode("/experts", "project")).toBe(true);
    expect(resolveProjectLayoutMode("/experts", "classic")).toBe(false);
  });

  it("uses /chat as base path for both layout modes", () => {
    expect(chatBasePathForLayout(true)).toBe(CHATS_BASE_PATH);
    expect(chatBasePathForLayout(false)).toBe(CHATS_BASE_PATH);
  });
});
