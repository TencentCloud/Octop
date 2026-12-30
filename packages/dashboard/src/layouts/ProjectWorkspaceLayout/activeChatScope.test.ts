import { describe, expect, it } from "vitest";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import {
  pickFallbackUngroupedAgentId,
  resolveActiveChatScope,
} from "./activeChatScope";

function makeAgent(
  agent_id: string,
  state: OctopAgent["state"] = "running",
): OctopAgent {
  return {
    id: 1,
    agent_id,
    name: agent_id,
    description: null,
    persona_mbti: null,
    default_model: null,
    system_prompt: null,
    template_name: null,
    state,
    last_error: null,
    icon: null,
    icon_name: null,
    icon_url: null,
    color: null,
    config: {},
  };
}

function makeThread(
  partial: Partial<WorkspaceThreadItem> &
    Pick<WorkspaceThreadItem, "thread_id" | "agent_id">,
): WorkspaceThreadItem {
  return {
    title: partial.thread_id,
    channel_type: "dashboard",
    session_key: `sk-${partial.thread_id}`,
    last_active: 1000,
    created_at: 1000,
    workspace_id: null,
    ...partial,
  };
}

function makeWorkspace(
  workspace_id: string,
  threads: WorkspaceThreadItem[] = [],
): WorkspaceTreeItem {
  return {
    workspace_id,
    path: `/repo/${workspace_id}`,
    title: workspace_id,
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 0,
    path_status: "ok",
    is_git_repo: false,
    created_at: 1000,
    updated_at: 1000,
    threads,
  };
}

describe("resolveActiveChatScope", () => {
  const botCoder = makeAgent("coder", "running");
  const botWriter = makeAgent("writer", "stopped");
  const ws1 = makeWorkspace("ws_1", [
    makeThread({
      thread_id: "thr-p1",
      agent_id: "ws_1",
      workspace_id: "ws_1",
    }),
    makeThread({
      thread_id: "thr-legacy",
      agent_id: "coder",
      workspace_id: "ws_1",
    }),
  ]);
  const ws2 = makeWorkspace("ws_2");
  const agentThreads = {
    coder: [makeThread({ thread_id: "thr-bot-1", agent_id: "coder" })],
  };
  const ungroupedThreads = [
    makeThread({ thread_id: "thr-u1", agent_id: "ws_deleted" }),
    makeThread({ thread_id: "thr-u2", agent_id: "coder" }),
  ];

  const baseInput = {
    queryWorkspaceId: null,
    routeScopeId: null,
    activeThreadId: null,
    workspaces: [ws1, ws2],
    agentThreads,
    ungroupedThreads,
    agents: [botCoder, botWriter],
    preferredWorkspaceId: "ws_1",
  };

  it("resolves opened bot thread to bot even with stale preferredWorkspaceId", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "coder",
        activeThreadId: "thr-bot-1",
      }),
    ).toEqual({ kind: "bot", agentId: "coder", agent: botCoder });
  });

  it("resolves bot new-chat route to bot even with stale preferredWorkspaceId", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "coder",
      }),
    ).toEqual({ kind: "bot", agentId: "coder", agent: botCoder });
  });

  it("resolves opened project thread to workspace", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "ws_1",
        activeThreadId: "thr-p1",
        preferredWorkspaceId: null,
      }),
    ).toEqual({ kind: "workspace", workspace: ws1 });
  });

  it("resolves legacy expert thread inside workspace.threads to workspace instead of bot", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "coder",
        activeThreadId: "thr-legacy",
        preferredWorkspaceId: null,
      }),
    ).toEqual({ kind: "workspace", workspace: ws1 });
  });

  it("resolves ungrouped threads to ungrouped regardless of agent_id or preferredWorkspaceId", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "ws_deleted",
        activeThreadId: "thr-u1",
      }),
    ).toEqual({ kind: "ungrouped" });

    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "coder",
        activeThreadId: "thr-u2",
      }),
    ).toEqual({ kind: "ungrouped" });
  });

  it("resolves orphaned project runtime route to ungrouped", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        routeScopeId: "ws_deleted",
        activeThreadId: "thr-old",
      }),
    ).toEqual({ kind: "ungrouped" });
  });

  it("gives explicit ?workspace= query precedence over route and prefs", () => {
    expect(
      resolveActiveChatScope({
        ...baseInput,
        queryWorkspaceId: "ws_2",
        routeScopeId: "coder",
        activeThreadId: "thr-bot-1",
      }),
    ).toEqual({ kind: "workspace", workspace: ws2 });
  });

  it("falls back to preferredWorkspaceId on bare /projects and none when null", () => {
    expect(resolveActiveChatScope(baseInput)).toEqual({
      kind: "workspace",
      workspace: ws1,
    });
    expect(
      resolveActiveChatScope({ ...baseInput, preferredWorkspaceId: null }),
    ).toEqual({ kind: "none" });
  });
});

describe("pickFallbackUngroupedAgentId", () => {
  it("ignores project runtime activeAgentId and prefers a running bot", () => {
    const agents = [
      makeAgent("ws_1", "running"),
      makeAgent("writer", "stopped"),
      makeAgent("coder", "running"),
    ];
    expect(pickFallbackUngroupedAgentId("ws_1", agents)).toBe("coder");
  });

  it("keeps a valid non-project activeAgentId", () => {
    const agents = [
      makeAgent("writer", "stopped"),
      makeAgent("coder", "running"),
    ];
    expect(pickFallbackUngroupedAgentId("writer", agents)).toBe("writer");
  });

  it("falls back to first bot when none are running", () => {
    const agents = [makeAgent("writer", "stopped")];
    expect(pickFallbackUngroupedAgentId("ws_deleted", agents)).toBe("writer");
  });

  it("returns null when only project runtime agents exist", () => {
    expect(
      pickFallbackUngroupedAgentId("ws_1", [makeAgent("ws_1")]),
    ).toBeNull();
  });
});
