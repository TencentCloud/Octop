import { useChatPageSession } from "./useChatPageSession";
import { useChatPageComposer } from "./useChatPageComposer";
import { useChatPageActions } from "./useChatPageActions";
import { ChatPageView } from "./ChatPageView";

const MOBILE_MENU_BTN_CLASS =
  "inline-flex size-8.5 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground transition-[background,color] duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";

const DOCK_BAR_CLASS =
  "box-border shrink-0 overflow-visible bg-background px-(--chat-column-pad-x,24px) pt-0 pb-2 max-md:px-(--chat-column-pad-x-narrow,12px) max-md:pb-1.5";
const DOCK_BAR_INNER_CLASS =
  "mx-auto box-border w-full max-w-(--chat-column-max,960px)";

export default function ChatPage() {
  return <ChatPageInner />;
}

function ChatPageInner() {
  const session = useChatPageSession();

  const composer = useChatPageComposer(session);

  const actions = useChatPageActions({
    ...session,
    ...composer,
  });

  return (
    <ChatPageView
      {...session}
      {...composer}
      {...actions}
      DOCK_BAR_CLASS={DOCK_BAR_CLASS}
      DOCK_BAR_INNER_CLASS={DOCK_BAR_INNER_CLASS}
      MOBILE_MENU_BTN_CLASS={MOBILE_MENU_BTN_CLASS}
    />
  );
}
