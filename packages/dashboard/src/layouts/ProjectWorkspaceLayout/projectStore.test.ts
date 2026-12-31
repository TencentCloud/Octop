import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceTreeItem } from "../../api/modules/workspaces";

const getTreeMock = vi.fn();

vi.mock("../../api/modules/workspaces", () => ({
  workspacesApi: {
    getTree: () => getTreeMock(),
  },
  isAgentCompatibleWithWorkspace: () => ({ compatible: true }),
}));

vi.mock("../../pages/Chat/hooks/chatStore", () => ({
  onSessionEvent: () => () => {},
}));

import { useProjectWorkspaceStore } from "./projectStore";

function makeWorkspace(id: string): WorkspaceTreeItem {
  return {
    workspace_id: id,
    path: `/repo/${id}`,
    title: id,
    description: "",
    default_agent_id: null,
    pinned: false,
    position: 0,
    path_status: "ok",
    is_git_repo: false,
    created_at: 1000,
    updated_at: 1000,
    threads: [],
  };
}

describe("useProjectWorkspaceStore default expansion", () => {
  beforeEach(() => {
    localStorage.clear();
    getTreeMock.mockReset();
  });

  it("expands Bots section (not individual bots), Projects section, and all workspaces on first load", async () => {
    getTreeMock.mockResolvedValue({
      workspaces: [makeWorkspace("ws-a"), makeWorkspace("ws-b")],
      agent_threads: {},
      ungrouped_threads: [],
      ungrouped_total: 0,
      has_more_ungrouped: false,
    });

    const { result } = renderHook(() => useProjectWorkspaceStore());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.prefs.botsSectionExpanded).toBe(true);
    expect(result.current.prefs.expandedBotIds).toEqual([]);
    expect(result.current.prefs.projectsSectionExpanded).toBe(true);
    expect(result.current.prefs.expandedIds).toEqual(["ws-a", "ws-b"]);
    expect(result.current.prefs.activeWorkspaceId).toBe("ws-a");

    // Collapsing all stays collapsed after a subsequent refresh.
    act(() => {
      result.current.collapseAllWorkspaces();
    });
    expect(result.current.prefs.expandedIds).toEqual([]);

    await act(async () => {
      await result.current.refresh({ silent: true });
    });
    expect(result.current.prefs.expandedIds).toEqual([]);
  });

  it("respects explicitly saved botsSectionExpanded=false in localStorage", async () => {
    localStorage.setItem(
      "octop:project-workspace-ui-v1",
      JSON.stringify({
        botsSectionExpanded: false,
        expandedIds: ["ws-a"],
      }),
    );
    getTreeMock.mockResolvedValue({
      workspaces: [makeWorkspace("ws-a"), makeWorkspace("ws-b")],
      agent_threads: {},
      ungrouped_threads: [],
      ungrouped_total: 0,
      has_more_ungrouped: false,
    });

    const { result } = renderHook(() => useProjectWorkspaceStore());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.prefs.botsSectionExpanded).toBe(false);
    expect(result.current.prefs.expandedIds).toEqual(["ws-a"]);
  });
});
