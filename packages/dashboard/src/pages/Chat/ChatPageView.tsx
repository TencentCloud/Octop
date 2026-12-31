import { useCallback } from "react";
import {
  ImagePreviewProvider,
  type PreviewImage,
} from "@/components/ImagePreview/ImagePreviewContext";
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
  const { chatInputRef } = outer;
  const addImage = useCallback(
    (image: PreviewImage) => {
      chatInputRef.current?.addImage?.(image);
    },
    [chatInputRef],
  );
  if (outer.isProjectLayout && projectShell) {
    return (
      <ImagePreviewProvider
        scope={JSON.stringify([
          outer.resolvedAgentId,
          outer.activeThreadId,
          outer.effectiveWorkspaceId,
        ])}
        addToComposer={addImage}
      >
        <ProjectChatPageView outer={outer} projectShell={projectShell} />
      </ImagePreviewProvider>
    );
  }
  return <ClassicChatPageView outer={outer} />;
}
