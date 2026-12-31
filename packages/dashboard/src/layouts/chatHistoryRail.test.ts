import { describe, expect, it } from "vitest";
import {
  CLASSIC_CHAT_BASE_PATH,
  SESSION_BASE_PATH,
  chatBasePathForLayout,
  expertChatPath,
  isChatPath,
  isClassicChatPath,
  isExpertChatPath,
  isMinimalChatPath,
  isProjectRoutePath,
  isSessionPath,
  projectKeyFromWorkspaceId,
  projectPath,
  resolveProjectLayoutMode,
  sessionPath,
  workspaceIdFromProjectKey,
} from "./chatHistoryRail";

describe("chatHistoryRail route helpers", () => {
  it("classifies classic /chat and minimal /session, /projects, /experts paths", () => {
    expect(isClassicChatPath("/chat")).toBe(true);
    expect(isClassicChatPath("/chat/agent-a/thr-1")).toBe(true);
    expect(isClassicChatPath("/session")).toBe(false);

    expect(isSessionPath("/session")).toBe(true);
    expect(isSessionPath("/session/thr_1")).toBe(true);
    expect(isSessionPath("/chat")).toBe(false);

    expect(isProjectRoutePath("/projects/abc123")).toBe(true);
    expect(isProjectRoutePath("/projects")).toBe(false);
    expect(isProjectRoutePath("/projects-other")).toBe(false);

    expect(isExpertChatPath("/experts/agent-a")).toBe(true);
    expect(isExpertChatPath("/experts")).toBe(false);

    expect(isMinimalChatPath("/session")).toBe(true);
    expect(isMinimalChatPath("/session/thr_1")).toBe(true);
    expect(isMinimalChatPath("/projects/abc123")).toBe(true);
    expect(isMinimalChatPath("/experts/agent-a")).toBe(true);
    expect(isMinimalChatPath("/experts")).toBe(false);
    expect(isMinimalChatPath("/chat")).toBe(false);

    expect(isChatPath("/chat")).toBe(true);
    expect(isChatPath("/session/thr_1")).toBe(true);
    expect(isChatPath("/projects/abc123")).toBe(true);
    expect(isChatPath("/experts/agent-a")).toBe(true);
    expect(isChatPath("/experts")).toBe(false);
  });

  it("strips and restores the internal ws_ prefix for project URLs", () => {
    expect(projectKeyFromWorkspaceId("ws_abc123")).toBe("abc123");
    expect(projectKeyFromWorkspaceId("abc123")).toBe("abc123");
    expect(workspaceIdFromProjectKey("abc123")).toBe("ws_abc123");
    expect(workspaceIdFromProjectKey("ws_abc123")).toBe("ws_abc123");
    expect(projectPath("ws_abc123")).toBe("/projects/abc123");
    expect(sessionPath("thr_01ABC")).toBe("/session/thr_01ABC");
    expect(expertChatPath("coder")).toBe("/experts/coder");
  });

  it("resolves layout mode from route family first, then stored preference", () => {
    expect(resolveProjectLayoutMode("/session", "classic")).toBe(true);
    expect(resolveProjectLayoutMode("/session/thr_1", "classic")).toBe(true);
    expect(resolveProjectLayoutMode("/projects/abc123", "classic")).toBe(true);
    expect(resolveProjectLayoutMode("/experts/agent-a", "classic")).toBe(true);
    expect(resolveProjectLayoutMode("/chat", "project")).toBe(false);
    expect(resolveProjectLayoutMode("/chat/agent-a", "project")).toBe(false);
    expect(resolveProjectLayoutMode("/experts", "project")).toBe(true);
    expect(resolveProjectLayoutMode("/experts", "classic")).toBe(false);
  });

  it("maps layout mode to the matching chat base path", () => {
    expect(chatBasePathForLayout(true)).toBe(SESSION_BASE_PATH);
    expect(chatBasePathForLayout(false)).toBe(CLASSIC_CHAT_BASE_PATH);
  });
});
