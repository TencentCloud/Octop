import { ClassicChatPageComposer } from "./ClassicChatPageComposer";
import { ProjectChatPageComposer } from "./ProjectChatPageComposer";
import type { ChatPageViewProps } from "./ChatPageView";

export { ClassicChatPageComposer } from "./ClassicChatPageComposer";
export { ProjectChatPageComposer } from "./ProjectChatPageComposer";

export function ChatPageComposer({ outer }: { outer: ChatPageViewProps }) {
  return outer.isProjectLayout ? (
    <ProjectChatPageComposer outer={outer} />
  ) : (
    <ClassicChatPageComposer outer={outer} />
  );
}
