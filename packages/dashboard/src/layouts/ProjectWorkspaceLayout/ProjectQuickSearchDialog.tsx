import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogTitle, Input, cn } from "@octop/ui";
import { ArrowUpRight, Folder, MessageSquare, Search } from "lucide-react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { navItemLabel, type NavSection } from "../sidebarNav";

interface SearchResultEntry {
  id: string;
  group: "workspaces" | "threads" | "pages";
  label: string;
  subtitle?: string;
  disabled?: boolean;
  onSelect: () => void;
}

interface ProjectQuickSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: WorkspaceTreeItem[];
  agentThreads?: Record<string, WorkspaceThreadItem[]>;
  agentNameById?: Map<string, string>;
  ungroupedThreads: WorkspaceThreadItem[];
  navSections: NavSection[];
  onSelectWorkspace: (workspace: WorkspaceTreeItem) => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onNavigate: (path: string) => void;
}

export function ProjectQuickSearchDialog({
  open,
  onOpenChange,
  workspaces,
  agentThreads = {},
  agentNameById,
  ungroupedThreads,
  navSections,
  onSelectWorkspace,
  onSelectThread,
  onNavigate,
}: ProjectQuickSearchDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const suppressFinalFocusRef = useRef(false);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      suppressFinalFocusRef.current = false;
    } else {
      setQuery("");
      setActiveIndex(0);
    }
    onOpenChange(nextOpen);
  };

  const results = useMemo<SearchResultEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const out: SearchResultEntry[] = [];

    for (const ws of workspaces) {
      const match =
        !q ||
        ws.title.toLowerCase().includes(q) ||
        ws.path.toLowerCase().includes(q);
      if (match) {
        out.push({
          id: `ws:${ws.workspace_id}`,
          group: "workspaces",
          label: ws.title,
          subtitle: ws.path,
          disabled: ws.path_status === "missing_dir",
          onSelect: () => onSelectWorkspace(ws),
        });
      }
    }

    for (const ws of workspaces) {
      for (const thread of ws.threads) {
        const title =
          formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
        if (
          !q ||
          title.toLowerCase().includes(q) ||
          ws.title.toLowerCase().includes(q)
        ) {
          out.push({
            id: `th:${thread.thread_id}`,
            group: "threads",
            label: title,
            subtitle: ws.title,
            onSelect: () => onSelectThread(thread),
          });
        }
      }
    }

    for (const [agentId, threads] of Object.entries(agentThreads)) {
      const botName = agentNameById?.get(agentId) || agentId;
      for (const thread of threads) {
        const title =
          formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
        if (
          !q ||
          title.toLowerCase().includes(q) ||
          botName.toLowerCase().includes(q)
        ) {
          out.push({
            id: `th:${thread.thread_id}`,
            group: "threads",
            label: title,
            subtitle: botName,
            onSelect: () => onSelectThread(thread),
          });
        }
      }
    }

    for (const thread of ungroupedThreads) {
      const title =
        formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
      if (!q || title.toLowerCase().includes(q)) {
        out.push({
          id: `th:${thread.thread_id}`,
          group: "threads",
          label: title,
          subtitle: t("project.sidebar.ungroupedTitle", "无项目"),
          onSelect: () => onSelectThread(thread),
        });
      }
    }

    for (const section of navSections) {
      for (const item of section.items) {
        const label = navItemLabel(item, t);
        if (!q || label.toLowerCase().includes(q)) {
          out.push({
            id: `nav:${item.key}`,
            group: "pages",
            label,
            subtitle: item.path,
            onSelect: () => onNavigate(item.path),
          });
        }
      }
    }

    return out.slice(0, 40);
  }, [
    agentNameById,
    agentThreads,
    navSections,
    onNavigate,
    onSelectThread,
    onSelectWorkspace,
    query,
    t,
    ungroupedThreads,
    workspaces,
  ]);

  const safeIndex =
    results.length === 0 ? -1 : Math.min(activeIndex, results.length - 1);

  const grouped = useMemo(() => {
    const groups: Array<{
      key: SearchResultEntry["group"];
      title: string;
      items: Array<{ entry: SearchResultEntry; flatIndex: number }>;
    }> = [];
    const order: Array<{
      key: SearchResultEntry["group"];
      title: string;
    }> = [
      {
        key: "workspaces",
        title: t("project.search.workspaces", "项目"),
      },
      { key: "threads", title: t("project.search.threads", "对话") },
      { key: "pages", title: t("project.search.pages", "页面") },
    ];
    for (const g of order) {
      const items: Array<{ entry: SearchResultEntry; flatIndex: number }> = [];
      results.forEach((entry, flatIndex) => {
        if (entry.group === g.key) {
          items.push({ entry, flatIndex });
        }
      });
      if (items.length > 0) {
        groups.push({ key: g.key, title: g.title, items });
      }
    }
    return groups;
  }, [results, t]);

  const activateEntry = (entry: SearchResultEntry) => {
    if (entry.disabled) return;
    suppressFinalFocusRef.current = true;
    handleOpenChange(false);
    entry.onSelect();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((i) => (i + 1) % results.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((i) => (i - 1 + results.length) % results.length);
      }
    } else if (e.key === "Enter" && safeIndex >= 0) {
      e.preventDefault();
      activateEntry(results[safeIndex]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showClose={false}
        className="gap-0 overflow-hidden p-0 sm:max-w-135"
        finalFocus={() => {
          if (suppressFinalFocusRef.current) {
            suppressFinalFocusRef.current = false;
            return false;
          }
          return true;
        }}
      >
        <DialogTitle className="sr-only">
          {t("project.search.title", "快速搜索")}
        </DialogTitle>
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t(
              "project.search.placeholder",
              "搜索项目、对话或页面…",
            )}
            className="h-8 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
          />
          <kbd className="hidden shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground sm:inline">
            Esc
          </kbd>
        </div>

        <div className="scroll-fade-y max-h-[min(60vh,380px)] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {t("project.search.empty", "无匹配结果")}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.key} className="mb-2 last:mb-0">
                <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  {group.title}
                </div>
                <div className="space-y-0.5">
                  {group.items.map(({ entry, flatIndex }) => {
                    const active = flatIndex === safeIndex;
                    const Icon =
                      entry.group === "workspaces"
                        ? Folder
                        : entry.group === "threads"
                          ? MessageSquare
                          : ArrowUpRight;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        disabled={entry.disabled}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={() => activateEntry(entry)}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                          active
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-accent/60",
                        )}
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate text-[13px]">
                          {entry.label}
                        </span>
                        {entry.subtitle && (
                          <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">
                            {entry.subtitle}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
