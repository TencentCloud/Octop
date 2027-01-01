import { Collapsible, CollapsibleContent } from "@octop/ui";
import type { ReactNode } from "react";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";

interface ProjectSidebarThreadListProps {
  threads: WorkspaceThreadItem[];
  revealExpanded?: boolean;
  hiddenThreadIds?: Set<string>;
  renderThread: (thread: WorkspaceThreadItem) => ReactNode;
}

interface ThreadSegment {
  hidden: boolean;
  items: WorkspaceThreadItem[];
}

export function ProjectSidebarThreadList({
  threads,
  revealExpanded = false,
  hiddenThreadIds,
  renderThread,
}: ProjectSidebarThreadListProps) {
  if (!hiddenThreadIds || hiddenThreadIds.size === 0) {
    return <>{threads.map(renderThread)}</>;
  }

  const segments: ThreadSegment[] = [];
  for (const thread of threads) {
    const hidden = hiddenThreadIds.has(thread.thread_id);
    const last = segments[segments.length - 1];
    if (last && last.hidden === hidden) {
      last.items.push(thread);
    } else {
      segments.push({ hidden, items: [thread] });
    }
  }

  return (
    <>
      {segments.map((segment) => {
        if (!segment.hidden) {
          return segment.items.map(renderThread);
        }
        return (
          <Collapsible
            key={`reveal-${segment.items[0].thread_id}`}
            open={revealExpanded}
            className="mb-0!"
          >
            <CollapsibleContent>
              <div className="space-y-0.5 pb-0.5">
                {segment.items.map(renderThread)}
              </div>
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </>
  );
}
