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
  WORKSPACE_CHANGED_EVENT,
  WORKSPACE_OPEN_DOCK_EVENT,
  type OpenWorkspaceDockDetail,
  type ProjectUiPrefs,
} from "./types";

const UI_PREFS_STORAGE_KEY = "octop:project-workspace-ui-v1";

const DEFAULT_PREFS: ProjectUiPrefs = {
  expandedIds: [],
  ungroupedExpanded: false,
  sidebarCollapsed: false,
  activeWorkspaceId: null,
  lastAgentByWorkspace: {},
};

function loadUiPrefs(): ProjectUiPrefs {
  try {
    const raw = localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ProjectUiPrefs>;
    return {
      expandedIds: Array.isArray(parsed.expandedIds)
        ? parsed.expandedIds.filter((x): x is string => typeof x === "string")
        : [],
      ungroupedExpanded: Boolean(parsed.ungroupedExpanded),
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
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
  const [ungroupedThreads, setUngroupedThreads] = useState<
    WorkspaceThreadItem[]
  >([]);
  const [ungroupedTotal, setUngroupedTotal] = useState(0);
  const [hasMoreUngrouped, setHasMoreUngrouped] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<ProjectUiPrefs>(() => loadUiPrefs());

  const requestSeqRef = useRef(0);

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
    try {
      const res = await workspacesApi.getTree();
      if (seq !== requestSeqRef.current) return;
      setWorkspaces(res.workspaces);
      setUngroupedThreads(res.ungrouped_threads);
      setUngroupedTotal(res.ungrouped_total);
      setHasMoreUngrouped(res.has_more_ungrouped);
      setError(null);
      setLoading(false);

      // Auto-expand the first workspace if the user has never expanded any yet.
      setPrefs((prev) => {
        if (prev.expandedIds.length > 0 || res.workspaces.length === 0) {
          return prev;
        }
        const firstId = res.workspaces[0].workspace_id;
        const next: ProjectUiPrefs = {
          ...prev,
          expandedIds: [firstId],
          activeWorkspaceId: prev.activeWorkspaceId ?? firstId,
        };
        saveUiPrefs(next);
        return next;
      });
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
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
    ungroupedThreads,
    ungroupedTotal,
    hasMoreUngrouped,
    loading,
    error,
    prefs,
    refresh,
    toggleExpanded,
    expandWorkspace,
    toggleUngroupedExpanded,
    toggleSidebarCollapsed,
    setActiveWorkspaceId,
    recordLastAgent,
    createWorkspace,
    updateWorkspace,
    removeWorkspace,
    togglePinWorkspace,
    moveWorkspaceOrder,
  };
}
