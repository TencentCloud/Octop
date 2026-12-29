import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { WorkspaceDrawerBody } from "./WorkspaceDrawerView";
import { WorkspaceDrawerTitle } from "./WorkspaceDrawerTitle";
import { useWorkspaceDrawer } from "./useWorkspaceDrawer";
import type { WorkspaceDrawerProps } from "./workspaceDrawerModel";

export type { WorkspaceDrawerProps };

export default function WorkspaceDrawer(props: WorkspaceDrawerProps) {
  const model = useWorkspaceDrawer(props);
  const title = <WorkspaceDrawerTitle model={model} />;
  const body = <WorkspaceDrawerBody model={model} />;
  if (props.embedded) {
    return (
      <div className="@container/workspace-embed box-border flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <div className="shrink-0 overflow-x-auto overflow-y-hidden border-b border-border px-3.5 py-2 scrollbar-thin">
          {title}
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {body}
        </div>
      </div>
    );
  }
  return (
    <Sheet
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{
          width: model.isMobile ? "100%" : "min(1080px, 92vw)",
          maxWidth: "100vw",
        }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {title}
          </SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-0 pr-3 text-sm">
          {body}
        </div>
      </SheetContent>
    </Sheet>
  );
}
