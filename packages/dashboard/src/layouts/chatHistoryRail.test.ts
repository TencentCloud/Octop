import { describe, expect, it } from "vitest";
import {
  chatBasePathForLayout,
  isChatPath,
  isClassicChatPath,
  isProjectPath,
  resolveProjectLayoutMode,
} from "./chatHistoryRail";

describe("chatHistoryRail route helpers", () => {
  it("distinguishes /chat and /projects routes", () => {
    expect(isClassicChatPath("/chat")).toBe(true);
    expect(isClassicChatPath("/chat/agent-a/thr-1")).toBe(true);
    expect(isClassicChatPath("/projects")).toBe(false);

    expect(isProjectPath("/projects")).toBe(true);
    expect(isProjectPath("/projects/ws_123/thr-1")).toBe(true);
    expect(isProjectPath("/chat")).toBe(false);
    expect(isProjectPath("/projects-other")).toBe(false);

    expect(isChatPath("/chat")).toBe(true);
    expect(isChatPath("/projects/ws_123")).toBe(true);
    expect(isChatPath("/experts")).toBe(false);
  });

  it("resolves layout mode from route first, falling back to stored preference", () => {
    expect(resolveProjectLayoutMode("/projects", "classic")).toBe(true);
    expect(resolveProjectLayoutMode("/projects/ws_1", "classic")).toBe(true);
    expect(resolveProjectLayoutMode("/chat", "project")).toBe(false);
    expect(resolveProjectLayoutMode("/chat/agent-a", "project")).toBe(false);
    expect(resolveProjectLayoutMode("/experts", "project")).toBe(true);
    expect(resolveProjectLayoutMode("/experts", "classic")).toBe(false);
  });

  it("returns the matching base path for layout mode", () => {
    expect(chatBasePathForLayout(true)).toBe("/projects");
    expect(chatBasePathForLayout(false)).toBe("/chat");
  });
});
