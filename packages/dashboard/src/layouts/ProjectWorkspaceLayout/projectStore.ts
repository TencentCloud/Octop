import { useCallback, useEffect, useRef, useState } from "react";
import {
  isAgentCompatibleWithWorkspace,
  workspacesApi,
  type WorkspaceCreateBody,
  type WorkspacePatchBody,
  type WorkspaceThreadItem,
  type WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import { onSessionEvent } from "../../pages/Chat/hooks/chatStore";
import {
  PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  PROJECT_BOTTOM_TERMINAL_MAX_HEIGHT,
  PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT,
  PROJECT_CHAT_COLUMN_DEFAULT_WIDTH,
  PROJECT_CHAT_COLUMN_MAX_WIDTH,
  PROJECT_CHAT_COLUMN_MIN_WIDTH,
  PROJECT_SIDEBAR_DEFAULT_WIDTH,
  PROJECT_SIDEBAR_MAX_WIDTH,
  PROJECT_SIDEBAR_MIN_WIDTH,
  WORKSPACE_CHANGED_EVENT,
  WORKSPACE_OPEN_DOCK_EVENT,
  type OpenWorkspaceDockDetail,
  type ProjectSidebarView,
  type ProjectThreadSort,
  type ProjectUiPrefs,
} from "./types";

const UI_PREFS_STORAGE_KEY = "octop:project-workspace-ui-v1";

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

const DEFAULT_PREFS: ProjectUiPrefs = {
  expandedIds: [],
  expandedBotIds: [],
  botsSectionExpanded: true,
  ungroupedExpanded: false,
  projectsSectionExpanded: true,
  sidebarCollapsed: false,
  sidebarWidth: PROJECT_SIDEBAR_DEFAULT_WIDTH,
  sidebarView: "projects",
  overviewOpen: false,
  chatColumnMaxWidth: PROJECT_CHAT_COLUMN_DEFAULT_WIDTH,
  bottomTerminalOpen: false,
  bottomTerminalHeight: PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  threadSort: "recent",
  onlyActiveThreads: false,
  activeWorkspaceId: null,
  lastAgentByWorkspace: {},
};

function loadUiPrefs(): ProjectUiPrefs {
  try {
    const raw = localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ProjectUiPrefs>;
    const threadSort: ProjectThreadSort =
      parsed.threadSort === "title" ? "title" : "recent";
    const sidebarView: ProjectSidebarView =
      parsed.sidebarView === "activity" ? "activity" : "projects";
    return {
      expandedIds: Array.isArray(parsed.expandedIds)
        ? parsed.expandedIds.filter((x): x is string => typeof x === "string")
        : [],
      expandedBotIds: Array.isArray(parsed.expandedBotIds)
        ? parsed.expandedBotIds.filter(
            (x): x is string => typeof x === "string",
          )
        : [],
      botsSectionExpanded:
        typeof parsed.botsSectionExpanded === "boolean"
          ? parsed.botsSectionExpanded
          : true,
      ungroupedExpanded: Boolean(parsed.ungroupedExpanded),
      projectsSectionExpanded:
        typeof parsed.projectsSectionExpanded === "boolean"
          ? parsed.projectsSectionExpanded
          : true,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      sidebarWidth: clampNumber(
        parsed.sidebarWidth,
        PROJECT_SIDEBAR_MIN_WIDTH,
        PROJECT_SIDEBAR_MAX_WIDTH,
        PROJECT_SIDEBAR_DEFAULT_WIDTH,
      ),
      sidebarView,
      overviewOpen: Boolean(parsed.overviewOpen),
      chatColumnMaxWidth: clampNumber(
        parsed.chatColumnMaxWidth,
        PROJECT_CHAT_COLUMN_MIN_WIDTH,
        PROJECT_CHAT_COLUMN_MAX_WIDTH,
        PROJECT_CHAT_COLUMN_DEFAULT_WIDTH,
      ),
      bottomTerminalOpen: Boolean(parsed.bottomTerminalOpen),
      bottomTerminalHeight: clampNumber(
        parsed.bottomTerminalHeight,
        PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT,
        PROJECT_BOTTOM_TERMINAL_MAX_HEIGHT,
        PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT,
      ),
      threadSort,
      onlyActiveThreads: Boolean(parsed.onlyActiveThreads),
      activeWorkspaceId:
        typeof parsed.activeWorkspaceId === "string"
          ? parsed.activeWorkspaceId
          : null,
      lastAgentByWorkspace:
        parsed.lastAgentByWorkspace &&
        typeof parsed.lastAgentByWorkspace === "object"
          ? (parsed.lastAgentByWorkspace as Record<string, string>)
          : {},
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function saveUiPrefs(prefs: ProjectUiPrefs): void {
  try {
    localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export function notifyWorkspacesChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(WORKSPACE_CHANGED_EVENT));
}

export function dispatchOpenWorkspaceDock(
  tab: OpenWorkspaceDockDetail["tab"],
  workspaceId: string,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenWorkspaceDockDetail>(WORKSPACE_OPEN_DOCK_EVENT, {
      detail: { tab, workspaceId },
    }),
  );
}

export function pickExpertForWorkspace(
  workspace: Pick<
    WorkspaceTreeItem,
    "workspace_id" | "path" | "default_agent_id"
  > | null,
  agents: OctopAgent[],
  lastAgentByWorkspace: Record<string, string>,
  fallbackAgentId?: string | null,
): string | null {
  const readyLocal = agents.filter((a) => {
    if (a.state !== "running") return false;
    return isAgentCompatibleWithWorkspace(a, workspace?.path ?? null)
      .compatible;
  });

  if (workspace) {
    const preferred = workspace.default_agent_id;
    if (preferred && readyLocal.some((a) => a.agent_id === preferred)) {
      return preferred;
    }
    const lastUsed = lastAgentByWorkspace[workspace.workspace_id];
    if (lastUsed && readyLocal.some((a) => a.agent_id === lastUsed)) {
      return lastUsed;
    }
  }

  if (
    fallbackAgentId &&
    readyLocal.some((a) => a.agent_id === fallbackAgentId)
  ) {
    return fallbackAgentId;
  }

  const general = readyLocal.find(
    (a) =>
      a.agent_id === "general-assistant" ||
      a.template_name === "general-assistant",
  );
  if (general) return general.agent_id;
  if (readyLocal.length > 0) return readyLocal[0].agent_id;

  // Last resort: any running expert if no local expert is running.
  const anyRunning = agents.find((a) => a.state === "running");
  return anyRunning?.agent_id ?? agents[0]?.agent_id ?? null;
}

export function useProjectWorkspaceStore() {
  const [workspaces, setWorkspaces] = useState<WorkspaceTreeItem[]>([]);
  const [agentThreads, setAgentThreads] = useState<
    Record<string, WorkspaceThreadItem[]>
  >({});
  const [ungroupedThreads, setUngroupedThreads] = useState<
    WorkspaceThreadItem[]
  >([]);
  const [ungroupedTotal, setUngroupedTotal] = useState(0);
  const [hasMoreUngrouped, setHasMoreUngrouped] = useState(false);
  const [archivedTotal, setArchivedTotal] = useState(0);
  const [agentArchivedCounts, setAgentArchivedCounts] = useState<
    Record<string, number>
  >({});
  const [ungroupedArchivedTotal, setUngroupedArchivedTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<ProjectUiPrefs>(() => loadUiPrefs());

  const requestSeqRef = useRef(0);
  const didAutoExpandRef = useRef(false);

  const updatePrefs = useCallback(
    (updater: (prev: ProjectUiPrefs) => ProjectUiPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        saveUiPrefs(next);
        return next;
      });
    },
    [],
  );

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading((prev) => prev);
    }
    let res: Awaited<ReturnType<typeof workspacesApi.getTree>>;
    try {
      res = await workspacesApi.getTree();
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
      setLoading(false);
      return;
    }
    if (seq !== requestSeqRef.current) return;
    setWorkspaces(res.workspaces);
    let nextAgentThreads: Record<string, WorkspaceThreadItem[]> = {};
    if (res.agent_threads) {
      nextAgentThreads = res.agent_threads;
    }
    setAgentThreads(nextAgentThreads);
    setUngroupedThreads(res.ungrouped_threads);
    setUngroupedTotal(res.ungrouped_total);
    setHasMoreUngrouped(res.has_more_ungrouped);
    setArchivedTotal(res.archived_total ?? 0);
    setAgentArchivedCounts(res.agent_archived_counts ?? {});
    setUngroupedArchivedTotal(res.ungrouped_archived_total ?? 0);
    setError(null);
    setLoading(false);

    // Auto-expand all project workspaces on first load when none are saved yet
    // (each workspace shows its first 5 threads via groupRowLimit).
    setPrefs((prev) => {
      if (didAutoExpandRef.current || res.workspaces.length === 0) {
        return prev;
      }
      didAutoExpandRef.current = true;
      if (prev.expandedIds.length > 0) {
        return prev;
      }
      const allIds = res.workspaces.map((w) => w.workspace_id);
      const next: ProjectUiPrefs = {
        ...prev,
        expandedIds: allIds,
        activeWorkspaceId: prev.activeWorkspaceId ?? allIds[0],
      };
      saveUiPrefs(next);
      return next;
    });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onChanged = () => {
      void refresh({ silent: true });
    };
    window.addEventListener(WORKSPACE_CHANGED_EVENT, onChanged);
    const unsubSession = onSessionEvent(() => {
      void refresh({ silent: true });
    });
    return () => {
      window.removeEventListener(WORKSPACE_CHANGED_EVENT, onChanged);
      unsubSession();
    };
  }, [refresh]);

  const toggleExpanded = useCallback(
    (workspaceId: string) => {
      updatePrefs((prev) => {
        const exists = prev.expandedIds.includes(workspaceId);
        return {
          ...prev,
          expandedIds: exists
            ? prev.expandedIds.filter((id) => id !== workspaceId)
            : [...prev.expandedIds, workspaceId],
        };
      });
    },
    [updatePrefs],
  );

  const expandWorkspace = useCallback(
    (workspaceId: string) => {
      updatePrefs((prev) =>
        prev.expandedIds.includes(workspaceId)
          ? prev
          : { ...prev, expandedIds: [...prev.expandedIds, workspaceId] },
      );
    },
    [updatePrefs],
  );

  const toggleBotExpanded = useCallback(
    (agentId: string) => {
      updatePrefs((prev) => {
        const exists = prev.expandedBotIds.includes(agentId);
        return {
          ...prev,
          expandedBotIds: exists
            ? prev.expandedBotIds.filter((id) => id !== agentId)
            : [...prev.expandedBotIds, agentId],
        };
      });
    },
    [updatePrefs],
  );

  const expandBot = useCallback(
    (agentId: string) => {
      updatePrefs((prev) =>
        prev.expandedBotIds.includes(agentId)
          ? prev
          : { ...prev, expandedBotIds: [...prev.expandedBotIds, agentId] },
      );
    },
    [updatePrefs],
  );

  const toggleBotsSectionExpanded = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      botsSectionExpanded: !prev.botsSectionExpanded,
    }));
  }, [updatePrefs]);

  const toggleUngroupedExpanded = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      ungroupedExpanded: !prev.ungroupedExpanded,
    }));
  }, [updatePrefs]);

  const toggleSidebarCollapsed = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      sidebarCollapsed: !prev.sidebarCollapsed,
    }));
  }, [updatePrefs]);

  const setSidebarWidth = useCallback(
    (width: number) => {
      const clamped = clampNumber(
        width,
        PROJECT_SIDEBAR_MIN_WIDTH,
        PROJECT_SIDEBAR_MAX_WIDTH,
        PROJECT_SIDEBAR_DEFAULT_WIDTH,
      );
      updatePrefs((prev) =>
        prev.sidebarWidth === clamped
          ? prev
          : { ...prev, sidebarWidth: clamped },
      );
    },
    [updatePrefs],
  );

  const setSidebarView = useCallback(
    (view: ProjectSidebarView) => {
      updatePrefs((prev) =>
        prev.sidebarView === view ? prev : { ...prev, sidebarView: view },
      );
    },
    [updatePrefs],
  );

  const toggleSidebarView = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      sidebarView: prev.sidebarView === "activity" ? "projects" : "activity",
    }));
  }, [updatePrefs]);

  const setOverviewOpen = useCallback(
    (open: boolean) => {
      updatePrefs((prev) =>
        prev.overviewOpen === open ? prev : { ...prev, overviewOpen: open },
      );
    },
    [updatePrefs],
  );

  const toggleOverviewOpen = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      overviewOpen: !prev.overviewOpen,
    }));
  }, [updatePrefs]);

  const setChatColumnMaxWidth = useCallback(
    (width: number) => {
      const clamped = clampNumber(
        width,
        PROJECT_CHAT_COLUMN_MIN_WIDTH,
        PROJECT_CHAT_COLUMN_MAX_WIDTH,
        PROJECT_CHAT_COLUMN_DEFAULT_WIDTH,
      );
      updatePrefs((prev) =>
        prev.chatColumnMaxWidth === clamped
          ? prev
          : { ...prev, chatColumnMaxWidth: clamped },
      );
    },
    [updatePrefs],
  );

  const toggleProjectsSectionExpanded = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      projectsSectionExpanded: !prev.projectsSectionExpanded,
    }));
  }, [updatePrefs]);

  const expandAllWorkspaces = useCallback(() => {
    const allIds = workspaces.map((w) => w.workspace_id);
    updatePrefs((prev) => ({
      ...prev,
      projectsSectionExpanded: true,
      expandedIds: allIds,
      ungroupedExpanded: true,
    }));
  }, [updatePrefs, workspaces]);

  const collapseAllWorkspaces = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      expandedIds: [],
      ungroupedExpanded: false,
    }));
  }, [updatePrefs]);

  const setBottomTerminalOpen = useCallback(
    (open: boolean) => {
      updatePrefs((prev) =>
        prev.bottomTerminalOpen === open
          ? prev
          : { ...prev, bottomTerminalOpen: open },
      );
    },
    [updatePrefs],
  );

  const toggleBottomTerminal = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      bottomTerminalOpen: !prev.bottomTerminalOpen,
    }));
  }, [updatePrefs]);

  const setBottomTerminalHeight = useCallback(
    (height: number) => {
      const clamped = clampNumber(
        height,
        PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT,
        PROJECT_BOTTOM_TERMINAL_MAX_HEIGHT,
        PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT,
      );
      updatePrefs((prev) =>
        prev.bottomTerminalHeight === clamped
          ? prev
          : { ...prev, bottomTerminalHeight: clamped },
      );
    },
    [updatePrefs],
  );

  const setThreadSort = useCallback(
    (sort: ProjectThreadSort) => {
      updatePrefs((prev) =>
        prev.threadSort === sort ? prev : { ...prev, threadSort: sort },
      );
    },
    [updatePrefs],
  );

  const toggleOnlyActiveThreads = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      onlyActiveThreads: !prev.onlyActiveThreads,
    }));
  }, [updatePrefs]);

  const setActiveWorkspaceId = useCallback(
    (workspaceId: string | null) => {
      updatePrefs((prev) =>
        prev.activeWorkspaceId === workspaceId
          ? prev
          : { ...prev, activeWorkspaceId: workspaceId },
      );
    },
    [updatePrefs],
  );

  const recordLastAgent = useCallback(
    (workspaceId: string, agentId: string) => {
      updatePrefs((prev) => {
        if (prev.lastAgentByWorkspace[workspaceId] === agentId) return prev;
        return {
          ...prev,
          lastAgentByWorkspace: {
            ...prev.lastAgentByWorkspace,
            [workspaceId]: agentId,
          },
        };
      });
    },
    [updatePrefs],
  );

  const createWorkspace = useCallback(
    async (body: WorkspaceCreateBody) => {
      const res = await workspacesApi.create(body);
      expandWorkspace(res.workspace.workspace_id);
      setActiveWorkspaceId(res.workspace.workspace_id);
      await refresh({ silent: true });
      notifyWorkspacesChanged();
      return res;
    },
    [expandWorkspace, refresh, setActiveWorkspaceId],
  );

  const updateWorkspace = useCallback(
    async (workspaceId: string, body: WorkspacePatchBody) => {
      const res = await workspacesApi.patch(workspaceId, body);
      await refresh({ silent: true });
      notifyWorkspacesChanged();
      return res.workspace;
    },
    [refresh],
  );

  const removeWorkspace = useCallback(
    async (workspaceId: string) => {
      await workspacesApi.remove(workspaceId);
      updatePrefs((prev) => ({
        ...prev,
        expandedIds: prev.expandedIds.filter((id) => id !== workspaceId),
        activeWorkspaceId:
          prev.activeWorkspaceId === workspaceId
            ? null
            : prev.activeWorkspaceId,
      }));
      await refresh({ silent: true });
      notifyWorkspacesChanged();
    },
    [refresh, updatePrefs],
  );

  const togglePinWorkspace = useCallback(
    async (workspace: WorkspaceTreeItem) => {
      await updateWorkspace(workspace.workspace_id, {
        pinned: !workspace.pinned,
      });
    },
    [updateWorkspace],
  );

  const moveWorkspaceOrder = useCallback(
    async (workspaceId: string, direction: "up" | "down") => {
      const idx = workspaces.findIndex((w) => w.workspace_id === workspaceId);
      if (idx < 0) return;
      const targetIdx = direction === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= workspaces.length) return;
      // Only reorder within same pinned bucket so server ordering remains intuitive.
      if (workspaces[idx].pinned !== workspaces[targetIdx].pinned) return;
      const ids = workspaces.map((w) => w.workspace_id);
      const [moved] = ids.splice(idx, 1);
      ids.splice(targetIdx, 0, moved);
      await workspacesApi.reorder(ids);
      await refresh({ silent: true });
    },
    [refresh, workspaces],
  );

  return {
    workspaces,
    agentThreads,
    ungroupedThreads,
    ungroupedTotal,
    hasMoreUngrouped,
    archivedTotal,
    agentArchivedCounts,
    ungroupedArchivedTotal,
    loading,
    error,
    prefs,
    refresh,
    toggleExpanded,
    expandWorkspace,
    toggleBotExpanded,
    expandBot,
    toggleBotsSectionExpanded,
    toggleUngroupedExpanded,
    toggleProjectsSectionExpanded,
    expandAllWorkspaces,
    collapseAllWorkspaces,
    toggleSidebarCollapsed,
    setSidebarWidth,
    setSidebarView,
    toggleSidebarView,
    setOverviewOpen,
    toggleOverviewOpen,
    setChatColumnMaxWidth,
    setBottomTerminalOpen,
    toggleBottomTerminal,
    setBottomTerminalHeight,
    setThreadSort,
    toggleOnlyActiveThreads,
    setActiveWorkspaceId,
    recordLastAgent,
    createWorkspace,
    updateWorkspace,
    removeWorkspace,
    togglePinWorkspace,
    moveWorkspaceOrder,
  };
}
