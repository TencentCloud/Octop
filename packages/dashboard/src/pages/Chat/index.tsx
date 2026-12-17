import "./chat.css";
import { useChatPageSession } from "./useChatPageSession";
import { useChatPageComposer } from "./useChatPageComposer";
import { useChatPageActions } from "./useChatPageActions";
import { ChatPageView } from "./ChatPageView";

const FLOAT_BTN_BASE_CLASS =
  "inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background p-0 text-muted-foreground opacity-90 shadow-sm cursor-pointer transition-[opacity,color,background,box-shadow,border-color] duration-150 hover:opacity-100 hover:text-foreground hover:bg-accent hover:border-foreground/20 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 focus-visible:opacity-100";

const FLOAT_WRAP_CLASS = "relative inline-flex items-center leading-none";
const FLOAT_WRAP_NARROW_HIDE_CLASS = `${FLOAT_WRAP_CLASS} chat-float-hide-narrow`;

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
      FLOAT_BTN_BASE_CLASS={FLOAT_BTN_BASE_CLASS}
      FLOAT_WRAP_CLASS={FLOAT_WRAP_CLASS}
      FLOAT_WRAP_NARROW_HIDE_CLASS={FLOAT_WRAP_NARROW_HIDE_CLASS}
      MOBILE_MENU_BTN_CLASS={MOBILE_MENU_BTN_CLASS}
    />
  );
}
