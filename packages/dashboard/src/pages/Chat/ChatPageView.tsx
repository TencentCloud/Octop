import { useProjectShell } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { ClassicChatPageView } from "./ClassicChatPageView";
import { ProjectChatPageView } from "./ProjectChatPageView";
import type { ChatPageSession } from "./useChatPageSession";
import type { ChatPageComposer as ChatPageComposerState } from "./useChatPageComposer";
import type { ChatPageActions } from "./useChatPageActions";

export type ChatPageViewProps = ChatPageSession &
  ChatPageComposerState &
  ChatPageActions & {
    DOCK_BAR_CLASS: string;
    DOCK_BAR_INNER_CLASS: string;
    MOBILE_MENU_BTN_CLASS: string;
  };

export function ChatPageView(outer: ChatPageViewProps) {
  const projectShell = useProjectShell();
  if (outer.isProjectLayout && projectShell) {
    return <ProjectChatPageView outer={outer} projectShell={projectShell} />;
  }
  return <ClassicChatPageView outer={outer} />;
}
