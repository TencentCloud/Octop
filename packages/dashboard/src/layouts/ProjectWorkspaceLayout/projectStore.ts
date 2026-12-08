import { create } from "zustand";

export interface CustomProject {
  id: string;
  name: string;
  description: string;
  /** Linked Octop agent/expert id used when launching tasks in this project. */
  agentId: string;
  workspacePath: string;
  pinned?: boolean;
  createdAt: number;
}

export type ProjectWorkspaceTab = "chat" | "overview" | "board";

const PROJECTS_STORAGE_KEY = "octop:project-workspace-custom-projects-v1";
const ACTIVE_PROJECT_KEY = "octop:project-workspace-active-project-v1";

function loadCustomProjects(): CustomProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomProject =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as CustomProject).id === "string" &&
        typeof (item as CustomProject).name === "string" &&
        typeof (item as CustomProject).agentId === "string",
    );
  } catch {
    return [];
  }
}

function saveCustomProjects(projects: CustomProject[]) {
  try {
    localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(projects));
  } catch {
    /* ignore */
  }
}

function loadActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY) || null;
  } catch {
    return null;
  }
}

function saveActiveProjectId(id: string | null) {
  try {
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {
    /* ignore */
  }
}

interface ProjectWorkspaceStoreState {
  customProjects: CustomProject[];
  activeProjectId: string | null;
  activeTab: ProjectWorkspaceTab;
  expandedIds: string[];
  searchQuery: string;
  sidebarCollapsed: boolean;
  setActiveProjectId: (id: string | null) => void;
  setActiveTab: (tab: ProjectWorkspaceTab) => void;
  toggleExpanded: (id: string) => void;
  ensureExpanded: (id: string) => void;
  setSearchQuery: (q: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  addCustomProject: (
    input: Omit<CustomProject, "id" | "createdAt">,
  ) => CustomProject;
  removeCustomProject: (id: string) => void;
  togglePinCustomProject: (id: string) => void;
}

export const useProjectWorkspaceStore = create<ProjectWorkspaceStoreState>(
  (set) => ({
    customProjects: loadCustomProjects(),
    activeProjectId: loadActiveProjectId(),
    activeTab: "overview",
    expandedIds: [],
    searchQuery: "",
    sidebarCollapsed: false,

    setActiveProjectId: (id) => {
      saveActiveProjectId(id);
      set({ activeProjectId: id });
    },

    setActiveTab: (tab) => set({ activeTab: tab }),

    toggleExpanded: (id) =>
      set((state) => ({
        expandedIds: state.expandedIds.includes(id)
          ? state.expandedIds.filter((item) => item !== id)
          : [...state.expandedIds, id],
      })),

    ensureExpanded: (id) =>
      set((state) =>
        state.expandedIds.includes(id)
          ? state
          : { expandedIds: [...state.expandedIds, id] },
      ),

    setSearchQuery: (searchQuery) => set({ searchQuery }),

    setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),

    addCustomProject: (input) => {
      const created: CustomProject = {
        ...input,
        id: `proj_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        createdAt: Date.now(),
      };
      set((state) => {
        const next = [created, ...state.customProjects];
        saveCustomProjects(next);
        saveActiveProjectId(created.id);
        return {
          customProjects: next,
          activeProjectId: created.id,
          expandedIds: state.expandedIds.includes(created.id)
            ? state.expandedIds
            : [...state.expandedIds, created.id],
        };
      });
      return created;
    },

    removeCustomProject: (id) =>
      set((state) => {
        const next = state.customProjects.filter((p) => p.id !== id);
        saveCustomProjects(next);
        const nextActive =
          state.activeProjectId === id ? null : state.activeProjectId;
        saveActiveProjectId(nextActive);
        return { customProjects: next, activeProjectId: nextActive };
      }),

    togglePinCustomProject: (id) =>
      set((state) => {
        const next = state.customProjects.map((p) =>
          p.id === id ? { ...p, pinned: !p.pinned } : p,
        );
        saveCustomProjects(next);
        return { customProjects: next };
      }),
  }),
);
